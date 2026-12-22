import * as net from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkRouterHealth,
  createRouterHealthMonitor,
  DEFAULT_ROUTER_GATEWAY_URL,
  DIRECT_ANTHROPIC_BASE_URL,
  readDirectAnthropicBaseUrl,
  routerBaseUrl,
  routerGatewayHostPort
} from './router-health'

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
      resolve((server.address() as net.AddressInfo).port)
    })
  })
}

function close(server: net.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
}

/** A port that had a listener and now has none, so a connect attempt is refused. */
async function refusedPort(): Promise<number> {
  const server = net.createServer()
  const port = await listen(server)
  await close(server)
  return port
}

const servers: net.Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => close(server).catch(() => undefined)))
})

describe('routerBaseUrl：模型路由决策', () => {
  it('路由台在线时注入路由地址', () => {
    expect(
      routerBaseUrl({
        gatewayUrl: 'http://127.0.0.1:19974',
        online: true,
        fallbackDirectUrl: 'https://api.anthropic.com'
      })
    ).toBe('http://127.0.0.1:19974')
  })

  it('路由台离线时注入直连上游地址', () => {
    expect(
      routerBaseUrl({
        gatewayUrl: 'http://127.0.0.1:19974',
        online: false,
        fallbackDirectUrl: 'https://gw.example.invalid'
      })
    ).toBe('https://gw.example.invalid')
  })

  it('空串或 null 的网关地址不注入（直连与在线状态都无效）', () => {
    expect(
      routerBaseUrl({
        gatewayUrl: '',
        online: true,
        fallbackDirectUrl: 'https://api.anthropic.com'
      })
    ).toBeNull()
    expect(
      routerBaseUrl({
        gatewayUrl: null,
        online: false,
        fallbackDirectUrl: 'https://api.anthropic.com'
      })
    ).toBeNull()
  })

  it('未配置（undefined）读默认路由台地址', () => {
    expect(
      routerBaseUrl({
        gatewayUrl: undefined,
        online: true,
        fallbackDirectUrl: 'https://api.anthropic.com'
      })
    ).toBe(DEFAULT_ROUTER_GATEWAY_URL)
  })
})

describe('routerGatewayHostPort：地址解析', () => {
  it('解析 http 与 https 的 host:port', () => {
    expect(routerGatewayHostPort('http://127.0.0.1:19974')).toEqual({
      host: '127.0.0.1',
      port: 19974
    })
    expect(routerGatewayHostPort('https://router.example/base')).toEqual({
      host: 'router.example',
      port: 443
    })
    expect(routerGatewayHostPort('http://localhost')).toEqual({ host: 'localhost', port: 80 })
  })

  it('非法地址返回 null', () => {
    expect(routerGatewayHostPort('not a url')).toBeNull()
    expect(routerGatewayHostPort('ftp://127.0.0.1:19974')).toBeNull()
  })
})

describe('checkRouterHealth：TCP 探活', () => {
  it('端口有监听时判定在线', async () => {
    const server = net.createServer()
    servers.push(server)
    const port = await listen(server)
    await expect(checkRouterHealth(`http://127.0.0.1:${port}`, 2_000)).resolves.toBe(true)
  })

  it('端口无监听时判定离线', async () => {
    const port = await refusedPort()
    await expect(checkRouterHealth(`http://127.0.0.1:${port}`, 500)).resolves.toBe(false)
  })

  it('非法地址判定离线', async () => {
    await expect(checkRouterHealth('not a url', 500)).resolves.toBe(false)
  })
})

describe('readDirectAnthropicBaseUrl：直连上游读取', () => {
  it('读 home 下 .claude/settings.json 的 env.ANTHROPIC_BASE_URL', async () => {
    const home = await mkdtemp(join(tmpdir(), 'router-direct-'))
    try {
      await mkdir(join(home, '.claude'), { recursive: true })
      await writeFile(
        join(home, '.claude', 'settings.json'),
        JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gw.example.invalid' } }),
        'utf8'
      )
      await expect(readDirectAnthropicBaseUrl(home)).resolves.toBe('https://gw.example.invalid')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('读不到时回退 Anthropic 官方地址', async () => {
    const home = await mkdtemp(join(tmpdir(), 'router-direct-'))
    try {
      await expect(readDirectAnthropicBaseUrl(home)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
      await mkdir(join(home, '.claude'), { recursive: true })
      await writeFile(join(home, '.claude', 'settings.json'), '{ not json', 'utf8')
      await expect(readDirectAnthropicBaseUrl(home)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('createRouterHealthMonitor：定期探活', () => {
  it('start 后按间隔探活并更新快照，stop 后不再探', async () => {
    vi.useFakeTimers()
    try {
      let online = true
      const probes: string[] = []
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => 'http://127.0.0.1:19974',
        probe: async (url) => {
          probes.push(url)
          return online
        },
        intervalMs: 5_000,
        now: () => 1_000
      })
      expect(monitor.snapshot()).toBeNull()
      monitor.start()
      // start probes once immediately so the first reader has an answer.
      expect(probes).toEqual(['http://127.0.0.1:19974'])
      await vi.advanceTimersByTimeAsync(5_000)
      expect(probes).toHaveLength(2)
      expect(monitor.snapshot()).toEqual({
        url: 'http://127.0.0.1:19974',
        online: true,
        checkedAt: 1_000
      })
      online = false
      await vi.advanceTimersByTimeAsync(5_000)
      expect(monitor.snapshot()).toMatchObject({ online: false, checkedAt: 1_000 })
      monitor.stop()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(probes).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('未配置网关（空串/null）不探活，快照为 null', async () => {
    vi.useFakeTimers()
    try {
      const probe = vi.fn(async () => true)
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => '',
        probe,
        intervalMs: 5_000
      })
      monitor.start()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(probe).not.toHaveBeenCalled()
      expect(monitor.snapshot()).toBeNull()
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('探活失败按离线处理，不抛出', async () => {
    vi.useFakeTimers()
    try {
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => 'http://127.0.0.1:19974',
        probe: async () => {
          throw new Error('probe crashed')
        },
        intervalMs: 5_000,
        now: () => 1_000
      })
      monitor.start()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(monitor.snapshot()).toMatchObject({ online: false })
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
