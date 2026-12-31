import * as net from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkRouterHealth,
  createDirectAnthropicBaseUrlReader,
  createRouterHealthMonitor,
  DEFAULT_ROUTER_GATEWAY_URL,
  DIRECT_ANTHROPIC_BASE_URL,
  DIRECT_ANTHROPIC_URL_CACHE_TTL_MS,
  isRouterHealthSnapshotFresh,
  ROUTER_FRESH_PROBE_TIMEOUT_MS,
  routerBaseUrl,
  routerGatewayHostPort,
  sanitizeDirectAnthropicBaseUrl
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

type DeferredProbeCall = {
  url: string
  timeoutMs: number
  resolve: (online: boolean) => void
}

function deferredProbe(): {
  calls: DeferredProbeCall[]
  probe: (url: string, timeoutMs: number) => Promise<boolean>
} {
  const calls: DeferredProbeCall[] = []
  return {
    calls,
    probe: (url, timeoutMs) =>
      new Promise<boolean>((resolve) => {
        calls.push({ url, timeoutMs, resolve })
      })
  }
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

  it('显式关闭路由开关时不注入', () => {
    expect(
      routerBaseUrl({
        gatewayUrl: 'http://127.0.0.1:19974',
        online: true,
        fallbackDirectUrl: 'https://api.anthropic.com',
        enabled: false
      })
    ).toBeNull()
  })
})

describe('isRouterHealthSnapshotFresh：快照绑定 URL 与新鲜度', () => {
  const snapshot = { url: 'http://127.0.0.1:19974', online: true, checkedAt: 1_000 }

  it('同 URL 且在 2×interval 内可复用', () => {
    expect(
      isRouterHealthSnapshotFresh({
        snapshot,
        gatewayUrl: 'http://127.0.0.1:19974',
        now: 11_000,
        maxAgeMs: 10_000
      })
    ).toBe(true)
    expect(
      isRouterHealthSnapshotFresh({
        snapshot,
        gatewayUrl: 'http://127.0.0.1:19974',
        now: 11_001,
        maxAgeMs: 10_000
      })
    ).toBe(false)
  })

  it('URL 不匹配或没有快照时不可复用', () => {
    expect(
      isRouterHealthSnapshotFresh({
        snapshot,
        gatewayUrl: 'http://127.0.0.1:15572',
        now: 1_001,
        maxAgeMs: 10_000
      })
    ).toBe(false)
    expect(
      isRouterHealthSnapshotFresh({
        snapshot: null,
        gatewayUrl: 'http://127.0.0.1:19974',
        now: 1_001,
        maxAgeMs: 10_000
      })
    ).toBe(false)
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

describe('createDirectAnthropicBaseUrlReader：真实文件读取', () => {
  it('读 home 下 .claude/settings.json 的 env.ANTHROPIC_BASE_URL', async () => {
    const home = await mkdtemp(join(tmpdir(), 'router-direct-'))
    try {
      await mkdir(join(home, '.claude'), { recursive: true })
      await writeFile(
        join(home, '.claude', 'settings.json'),
        JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gw.example.invalid' } }),
        'utf8'
      )
      const reader = createDirectAnthropicBaseUrlReader({ homeDir: home })
      await expect(reader.read(null)).resolves.toBe('https://gw.example.invalid')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('读不到或坏 JSON 时回退 Anthropic 官方地址', async () => {
    const home = await mkdtemp(join(tmpdir(), 'router-direct-'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const reader = createDirectAnthropicBaseUrlReader({ homeDir: home })
      await expect(reader.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
      await mkdir(join(home, '.claude'), { recursive: true })
      await writeFile(join(home, '.claude', 'settings.json'), '{ not json', 'utf8')
      await expect(reader.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
    } finally {
      warn.mockRestore()
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('createDirectAnthropicBaseUrlReader：直连上游缓存与回环校验', () => {
  const missing = (): NodeJS.ErrnoException =>
    Object.assign(new Error('missing settings'), { code: 'ENOENT' })

  it('按文件 mtime 与短 TTL 失效缓存', async () => {
    let mtimeMs = 100
    let candidate = 'http://127.0.0.1:15721'
    let clock = 1_000
    let reads = 0
    const reader = createDirectAnthropicBaseUrlReader({
      homeDir: join(tmpdir(), 'router-direct-cache'),
      now: () => clock,
      ttlMs: DIRECT_ANTHROPIC_URL_CACHE_TTL_MS,
      stat: async () => ({ mtimeMs }),
      readFile: async () => {
        reads += 1
        return JSON.stringify({ env: { ANTHROPIC_BASE_URL: candidate } })
      }
    })

    await expect(reader.read('http://127.0.0.1:19974')).resolves.toBe('http://127.0.0.1:15721')
    clock += 1_000
    await expect(reader.read('http://127.0.0.1:19974')).resolves.toBe('http://127.0.0.1:15721')
    expect(reads).toBe(1)

    candidate = 'http://127.0.0.1:15722'
    mtimeMs = 200
    await expect(reader.read('http://127.0.0.1:19974')).resolves.toBe('http://127.0.0.1:15722')
    expect(reads).toBe(2)

    candidate = 'http://127.0.0.1:15723'
    clock += DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
    await expect(reader.read('http://127.0.0.1:19974')).resolves.toBe('http://127.0.0.1:15723')
    expect(reads).toBe(3)
  })

  it('设置文件缺失或损坏时回退官方地址', async () => {
    const absent = createDirectAnthropicBaseUrlReader({
      homeDir: join(tmpdir(), 'router-direct-absent'),
      stat: async () => {
        throw missing()
      },
      readFile: async () => {
        throw missing()
      }
    })
    await expect(absent.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)

    const corrupt = createDirectAnthropicBaseUrlReader({
      homeDir: join(tmpdir(), 'router-direct-corrupt'),
      stat: async () => ({ mtimeMs: 1 }),
      readFile: async () => '{ not json'
    })
    await expect(corrupt.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
  })

  it('直连地址等于网关端点（含 localhost 别名）时回退官方地址', async () => {
    for (const candidate of [
      'http://localhost:19974',
      'http://localhost.:19974',
      'http://127.0.0.2:19974',
      'http://0.0.0.0:19974',
      'http://[::ffff:127.0.0.1]:19974'
    ]) {
      const reader = createDirectAnthropicBaseUrlReader({
        homeDir: join(tmpdir(), 'router-direct-loop'),
        now: () => 1_000,
        stat: async () => ({ mtimeMs: 1 }),
        readFile: async () => JSON.stringify({ env: { ANTHROPIC_BASE_URL: candidate } })
      })
      await expect(reader.read('http://127.0.0.1:19974'), candidate).resolves.toBe(
        DIRECT_ANTHROPIC_BASE_URL
      )
    }

    const reader = createDirectAnthropicBaseUrlReader({
      homeDir: join(tmpdir(), 'router-direct-loop'),
      now: () => 1_000,
      stat: async () => ({ mtimeMs: 1 }),
      readFile: async () =>
        JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://localhost:19974' } })
    })
    await expect(reader.read('http://127.0.0.1:19975')).resolves.toBe('http://localhost:19974')
  })

  it('坏 JSON / 读取失败只告警一次，恢复后再坏才重新告警', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      let clock = 0
      let bad = true
      let reads = 0
      const reader = createDirectAnthropicBaseUrlReader({
        homeDir: join(tmpdir(), 'router-direct-warn'),
        now: () => clock,
        ttlMs: DIRECT_ANTHROPIC_URL_CACHE_TTL_MS,
        stat: async () => ({ mtimeMs: 1 }),
        readFile: async () => {
          reads += 1
          return bad
            ? '{ not json'
            : JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721' } })
        }
      })

      await expect(reader.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
      clock += DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
      await expect(reader.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
      expect(reads).toBe(2)
      expect(warn).toHaveBeenCalledTimes(1)

      bad = false
      clock += DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
      await expect(reader.read(null)).resolves.toBe('http://127.0.0.1:15721')
      bad = true
      clock += DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
      await expect(reader.read(null)).resolves.toBe(DIRECT_ANTHROPIC_BASE_URL)
      expect(warn).toHaveBeenCalledTimes(2)
    } finally {
      warn.mockRestore()
    }
  })

  it('无效直连地址回退官方地址，合法直连地址保留', () => {
    expect(sanitizeDirectAnthropicBaseUrl('not a url', 'http://127.0.0.1:19974')).toBe(
      DIRECT_ANTHROPIC_BASE_URL
    )
    expect(sanitizeDirectAnthropicBaseUrl('ftp://127.0.0.1:15721', null)).toBe(
      DIRECT_ANTHROPIC_BASE_URL
    )
    expect(sanitizeDirectAnthropicBaseUrl('http://127.0.0.1:15721', 'http://127.0.0.1:19974')).toBe(
      'http://127.0.0.1:15721'
    )
  })
})

describe('sanitizeDirectAnthropicBaseUrl：回环端点归一化', () => {
  const gateway = 'http://127.0.0.1:19974'
  const loopbacks = [
    'http://localhost:19974',
    'http://LOCALHOST.:19974',
    'http://localhost..:19974',
    'http://foo.localhost.:19974',
    'http://127.0.0.1:19974',
    'http://127.0.0.2:19974',
    'http://127.255.255.255:19974',
    'http://0.0.0.0:19974',
    'http://[::1]:19974',
    'http://[::]:19974',
    'http://[::ffff:127.0.0.1]:19974',
    'http://[::ffff:127.0.0.2]:19974',
    'http://[::ffff:0.0.0.0]:19974',
    'http://[::7f00:1]:19974'
  ]

  it('拒绝与网关同端口的 IPv4/IPv6 loopback 等价格式', () => {
    for (const direct of loopbacks) {
      expect(sanitizeDirectAnthropicBaseUrl(direct, gateway), direct).toBe(
        DIRECT_ANTHROPIC_BASE_URL
      )
    }
  })

  it('网关写成其他 loopback/别名时也匹配', () => {
    expect(
      sanitizeDirectAnthropicBaseUrl('http://127.0.0.2:19974', 'http://localhost.:19974')
    ).toBe(DIRECT_ANTHROPIC_BASE_URL)
    expect(sanitizeDirectAnthropicBaseUrl('http://[::1]:19974', 'http://0.0.0.0:19974')).toBe(
      DIRECT_ANTHROPIC_BASE_URL
    )
    expect(
      sanitizeDirectAnthropicBaseUrl(
        'http://[::ffff:127.0.0.1]:19974',
        'http://127.255.255.255:19974'
      )
    ).toBe(DIRECT_ANTHROPIC_BASE_URL)
  })

  it('不同端口或不同主机仍保留直连地址', () => {
    expect(sanitizeDirectAnthropicBaseUrl('http://127.0.0.2:15721', 'http://127.0.0.1:19974')).toBe(
      'http://127.0.0.2:15721'
    )
    expect(sanitizeDirectAnthropicBaseUrl('http://0.0.0.0:15721', 'http://127.0.0.1:19974')).toBe(
      'http://0.0.0.0:15721'
    )
    expect(sanitizeDirectAnthropicBaseUrl('http://10.0.0.2:19974', 'http://10.0.0.1:19974')).toBe(
      'http://10.0.0.2:19974'
    )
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

  it('refreshFor 短探活使用传入超时并在超时后按离线处理', async () => {
    vi.useFakeTimers()
    try {
      const timeouts: number[] = []
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => 'http://127.0.0.1:19974',
        probe: (_url, timeoutMs) => {
          timeouts.push(timeoutMs)
          return new Promise<boolean>(() => {})
        },
        now: () => 1_000
      })
      const pending = monitor.refreshFor('http://127.0.0.1:19974', ROUTER_FRESH_PROBE_TIMEOUT_MS)
      await vi.advanceTimersByTimeAsync(ROUTER_FRESH_PROBE_TIMEOUT_MS)
      await expect(pending).resolves.toEqual({
        url: 'http://127.0.0.1:19974',
        online: false,
        checkedAt: 1_000
      })
      expect(timeouts).toEqual([ROUTER_FRESH_PROBE_TIMEOUT_MS])
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('每次 tick 通过 getGatewayUrl 读取当前 URL', async () => {
    vi.useFakeTimers()
    try {
      let url = 'http://127.0.0.1:19974'
      const probes: string[] = []
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => url,
        probe: async (candidate) => {
          probes.push(candidate)
          return true
        },
        intervalMs: 5_000,
        now: () => 2_000
      })
      monitor.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(probes).toEqual(['http://127.0.0.1:19974'])

      url = 'http://127.0.0.1:15572'
      await vi.advanceTimersByTimeAsync(5_000)
      expect(probes).toEqual(['http://127.0.0.1:19974', 'http://127.0.0.1:15572'])
      expect(monitor.snapshot()).toEqual({
        url: 'http://127.0.0.1:15572',
        online: true,
        checkedAt: 2_000
      })
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('同 URL 旧探活晚到不覆盖新探活结果', async () => {
    vi.useFakeTimers()
    try {
      const deferred = deferredProbe()
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => 'http://127.0.0.1:19974',
        probe: deferred.probe,
        intervalMs: 60_000,
        timeoutMs: 60_000,
        now: () => 1_000
      })
      monitor.start()
      expect(deferred.calls).toHaveLength(1)
      const refreshed = monitor.refreshFor('http://127.0.0.1:19974', 60_000)
      expect(deferred.calls).toHaveLength(2)

      deferred.calls[1].resolve(false)
      await expect(refreshed).resolves.toEqual({
        url: 'http://127.0.0.1:19974',
        online: false,
        checkedAt: 1_000
      })
      deferred.calls[0].resolve(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(monitor.snapshot()).toEqual({
        url: 'http://127.0.0.1:19974',
        online: false,
        checkedAt: 1_000
      })
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('探活期间 URL 改变时不落旧 URL 快照', async () => {
    vi.useFakeTimers()
    try {
      let url = 'http://127.0.0.1:19974'
      const deferred = deferredProbe()
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => url,
        probe: deferred.probe,
        intervalMs: 60_000,
        timeoutMs: 60_000,
        now: () => 1_000
      })
      const pending = monitor.refreshFor('http://127.0.0.1:19974', 60_000)
      expect(deferred.calls).toHaveLength(1)

      url = 'http://127.0.0.1:15572'
      deferred.calls[0].resolve(true)
      await expect(pending).resolves.toEqual({
        url: 'http://127.0.0.1:19974',
        online: true,
        checkedAt: 1_000
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(monitor.snapshot()).toBeNull()
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('跨 URL 旧探活晚到不覆盖新 URL 结果', async () => {
    vi.useFakeTimers()
    try {
      let url = 'http://127.0.0.1:19974'
      const deferred = deferredProbe()
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => url,
        probe: deferred.probe,
        intervalMs: 60_000,
        timeoutMs: 60_000,
        now: () => 1_000
      })
      monitor.start()
      expect(deferred.calls).toHaveLength(1)

      url = 'http://127.0.0.1:15572'
      const refreshed = monitor.refreshFor('http://127.0.0.1:15572', 60_000)
      expect(deferred.calls).toHaveLength(2)

      deferred.calls[0].resolve(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(monitor.snapshot()).toBeNull()

      deferred.calls[1].resolve(false)
      await expect(refreshed).resolves.toEqual({
        url: 'http://127.0.0.1:15572',
        online: false,
        checkedAt: 1_000
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(monitor.snapshot()).toEqual({
        url: 'http://127.0.0.1:15572',
        online: false,
        checkedAt: 1_000
      })
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('A→B→A 切回后更晚到的旧 A 探活不覆盖新 A 结果', async () => {
    vi.useFakeTimers()
    try {
      const urlA = 'http://127.0.0.1:19974'
      const urlB = 'http://127.0.0.1:15572'
      let url = urlA
      const deferred = deferredProbe()
      const monitor = createRouterHealthMonitor({
        getGatewayUrl: () => url,
        probe: deferred.probe,
        intervalMs: 60_000,
        timeoutMs: 60_000,
        now: () => 1_000
      })
      monitor.start()
      expect(deferred.calls.map((call) => call.url)).toEqual([urlA])

      url = urlB
      const probeB = monitor.refreshFor(urlB, 60_000)
      url = urlA
      const probeA = monitor.refreshFor(urlA, 60_000)
      expect(deferred.calls.map((call) => call.url)).toEqual([urlA, urlB, urlA])

      deferred.calls[2].resolve(true)
      await expect(probeA).resolves.toMatchObject({ url: urlA, online: true })

      deferred.calls[0].resolve(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(monitor.snapshot()).toMatchObject({ url: urlA, online: true })

      deferred.calls[1].resolve(false)
      await expect(probeB).resolves.toMatchObject({ url: urlB, online: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(monitor.snapshot()).toMatchObject({ url: urlA, online: true })
      monitor.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
