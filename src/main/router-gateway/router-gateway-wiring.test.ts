import { once } from 'node:events'
import { createServer, request as httpRequest, type RequestListener, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROUTER_GATEWAY_URL } from '#shared/settings/router-gateway-settings'
import type {
  RouterFailoverProxy,
  RouterFailoverProxyDeps,
  RouterFailoverProxyRuntimeStatus
} from './router-failover-proxy'
import { ROUTER_FRESH_PROBE_TIMEOUT_MS } from './router-health'
import {
  createRouterGatewayWiring,
  routerGatewayStatus,
  stopRouterGatewayHealthPolling
} from './router-gateway-wiring'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

type HarnessOptions = {
  online?: (url: string) => boolean
  rejectProbe?: boolean
  directUrl?: string
}

type DeferredProbeCall = {
  url: string
  timeoutMs: number
  resolve: (online: boolean) => void
}

function createDeferredProbe(): {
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

function createHarness(options: HarnessOptions = {}) {
  let clock = 0
  let online = options.online ?? (() => true)
  const probes: { url: string; timeoutMs: number }[] = []
  const directReads: string[] = []
  const wiring = createRouterGatewayWiring({
    probe: async (url, timeoutMs) => {
      probes.push({ url, timeoutMs })
      if (options.rejectProbe) {
        throw new Error('probe failed')
      }
      return online(url)
    },
    now: () => clock,
    intervalMs: 5_000,
    freshProbeTimeoutMs: ROUTER_FRESH_PROBE_TIMEOUT_MS,
    readDirectUrl: async (gatewayUrl) => {
      directReads.push(gatewayUrl ?? '<null>')
      return options.directUrl ?? 'http://127.0.0.1:15721'
    }
  })
  cleanups.push(() => wiring.stopRouterGatewayHealthPolling())
  return {
    wiring,
    probes,
    directReads,
    setOnline(next: (url: string) => boolean) {
      online = next
    },
    advanceClock(ms: number) {
      clock += ms
    }
  }
}

describe('routerSessionEnv：启动期健康判定', () => {
  it('unknown（冷启动）短探活成功后注入路由地址', async () => {
    const harness = createHarness({ online: () => true })

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
    expect(harness.probes.length).toBeGreaterThan(0)
    expect(harness.probes.every((probe) => probe.url === 'http://127.0.0.1:19974')).toBe(true)
    expect(harness.probes.some((probe) => probe.timeoutMs === ROUTER_FRESH_PROBE_TIMEOUT_MS)).toBe(
      true
    )
  })

  it('unknown（冷启动）短探活失败时注入直连，不把不可达端口当在线', async () => {
    const harness = createHarness({ online: () => false, directUrl: 'http://127.0.0.1:15721' })

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
    expect(harness.directReads).toEqual(['http://127.0.0.1:19974'])
  })

  it('冷启动短探活超时按离线注入直连', async () => {
    vi.useFakeTimers()
    try {
      const wiring = createRouterGatewayWiring({
        probe: () => new Promise<boolean>(() => {}),
        now: () => 0,
        intervalMs: 5_000,
        freshProbeTimeoutMs: ROUTER_FRESH_PROBE_TIMEOUT_MS,
        readDirectUrl: async () => 'http://127.0.0.1:15721'
      })
      cleanups.push(() => wiring.stopRouterGatewayHealthPolling())
      const pending = wiring.routerSessionEnv('http://127.0.0.1:19974')
      await vi.advanceTimersByTimeAsync(ROUTER_FRESH_PROBE_TIMEOUT_MS)
      await expect(pending).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('探活抛错按离线处理', async () => {
    const harness = createHarness({ rejectProbe: true })

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
  })

  it('新鲜快照在 2×interval 内复用，过期后短探活重判', async () => {
    const harness = createHarness({ online: () => true })
    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
    harness.probes.length = 0
    harness.setOnline(() => false)

    harness.advanceClock(10_000)
    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
    expect(harness.probes).toHaveLength(0)

    harness.advanceClock(1)
    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
    expect(harness.probes.length).toBeGreaterThan(0)
    expect(harness.probes.some((probe) => probe.timeoutMs === ROUTER_FRESH_PROBE_TIMEOUT_MS)).toBe(
      true
    )
    expect(harness.probes.every((probe) => probe.url === 'http://127.0.0.1:19974')).toBe(true)
  })

  it('snapshot.url 不匹配时重探，URL 改回在线恢复路由', async () => {
    const harness = createHarness({
      online: (url) => url === 'http://127.0.0.1:19974'
    })
    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
    harness.probes.length = 0

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:15572')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
    expect(harness.probes.some((probe) => probe.url === 'http://127.0.0.1:15572')).toBe(true)
    harness.probes.length = 0

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974')).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
    expect(harness.probes.some((probe) => probe.url === 'http://127.0.0.1:19974')).toBe(true)
  })

  it('routerGatewayEnabled=false 等效直连不注入，与地址解耦', async () => {
    const harness = createHarness({ online: () => true })

    await expect(harness.wiring.routerSessionEnv('http://127.0.0.1:19974', false)).resolves.toEqual(
      {}
    )
    await expect(
      harness.wiring.routerGatewayStatus('http://127.0.0.1:19974', false)
    ).resolves.toEqual({
      configured: false,
      url: null,
      online: false,
      checkedAt: null,
      baseUrl: null
    })
    expect(harness.probes).toHaveLength(0)
    expect(harness.directReads).toHaveLength(0)
  })

  it('null/空串 URL 仍为 opt-out', async () => {
    const harness = createHarness({ online: () => true })

    await expect(harness.wiring.routerSessionEnv(null)).resolves.toEqual({})
    await expect(harness.wiring.routerSessionEnv('')).resolves.toEqual({})
    await expect(harness.wiring.routerSessionEnv('   ')).resolves.toEqual({})
    expect(harness.probes).toHaveLength(0)
  })

  it('undefined URL 按默认路由台 19974 语义探活', async () => {
    const online = createHarness({
      online: (url) => url === DEFAULT_ROUTER_GATEWAY_URL
    })
    await expect(online.wiring.routerSessionEnv(undefined)).resolves.toEqual({
      ANTHROPIC_BASE_URL: DEFAULT_ROUTER_GATEWAY_URL
    })
    expect(online.probes.length).toBeGreaterThan(0)
    expect(online.probes.every((probe) => probe.url === DEFAULT_ROUTER_GATEWAY_URL)).toBe(true)

    const offline = createHarness({ online: () => false })
    await expect(offline.wiring.routerSessionEnv(undefined)).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
  })

  it('并发不同 URL 请求各自按自己的探活结果判定', async () => {
    vi.useFakeTimers()
    try {
      const deferred = createDeferredProbe()
      const wiring = createRouterGatewayWiring({
        probe: deferred.probe,
        now: () => 1_000,
        intervalMs: 5_000,
        freshProbeTimeoutMs: ROUTER_FRESH_PROBE_TIMEOUT_MS,
        readDirectUrl: async () => 'http://127.0.0.1:15721'
      })
      cleanups.push(() => wiring.stopRouterGatewayHealthPolling())

      const first = wiring.routerSessionEnv('http://127.0.0.1:19974')
      const second = wiring.routerSessionEnv('http://127.0.0.1:15572')
      expect(deferred.calls.map((call) => call.url)).toEqual([
        'http://127.0.0.1:19974',
        'http://127.0.0.1:19974',
        'http://127.0.0.1:15572'
      ])

      deferred.calls[2].resolve(true)
      await vi.advanceTimersByTimeAsync(0)
      deferred.calls[0].resolve(false)
      deferred.calls[1].resolve(true)
      await vi.advanceTimersByTimeAsync(0)

      await expect(first).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
      await expect(second).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:15572' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('routerGatewayStatus：状态与探活', () => {
  it('先看状态时探当前配置 URL，而不是默认 19974', async () => {
    const harness = createHarness({ online: () => true })

    await expect(harness.wiring.routerGatewayStatus('http://127.0.0.1:15572')).resolves.toEqual({
      configured: true,
      url: 'http://127.0.0.1:15572',
      online: true,
      checkedAt: 0,
      baseUrl: 'http://127.0.0.1:15572'
    })
    expect(harness.probes.length).toBeGreaterThan(0)
    expect(harness.probes.every((probe) => probe.url === 'http://127.0.0.1:15572')).toBe(true)
  })

  it('离线时返回直连 baseUrl 与检查时间', async () => {
    const harness = createHarness({ online: () => false, directUrl: 'http://127.0.0.1:15721' })

    await expect(harness.wiring.routerGatewayStatus('http://127.0.0.1:19974')).resolves.toEqual({
      configured: true,
      url: 'http://127.0.0.1:19974',
      online: false,
      checkedAt: 0,
      baseUrl: 'http://127.0.0.1:15721'
    })
    expect(harness.directReads).toEqual(['http://127.0.0.1:19974'])
  })
})

describe('routerGatewayStatus：未配置短路', () => {
  it('空串或 null 的网关地址返回未配置，不触发探活', async () => {
    await expect(routerGatewayStatus('')).resolves.toEqual({
      configured: false,
      url: null,
      online: false,
      checkedAt: null,
      baseUrl: null
    })
    await expect(routerGatewayStatus(null)).resolves.toMatchObject({ configured: false })
    stopRouterGatewayHealthPolling()
  })
})

describe('routerFailoverProxy flag 接线', () => {
  const fakeDiagnostics = () => ({
    requests: 0,
    router: 0,
    direct: 0,
    directFallback: 0,
    routerOffline: 0,
    errors: 0,
    lastMode: null,
    lastReason: null,
    lastFallbackAt: null
  })

  function createFakeProxy(options: { port?: number; startError?: string } = {}) {
    let runtime: RouterFailoverProxyRuntimeStatus = {
      listening: false,
      url: null,
      port: null,
      error: null
    }
    const proxy: RouterFailoverProxy = {
      start: async () => {
        if (options.startError) {
          runtime = { listening: false, url: null, port: null, error: options.startError }
          throw new Error(options.startError)
        }
        const port = options.port ?? 19975
        const url = `http://127.0.0.1:${port}`
        runtime = { listening: true, url, port, error: null }
        return { port, url }
      },
      stop: async () => {
        runtime = { listening: false, url: null, port: null, error: null }
      },
      status: () => runtime,
      diagnostics: fakeDiagnostics,
      refreshRouterState: async () => {}
    }
    return {
      proxy,
      calls: { start: 0, stop: 0 },
      runtime: () => runtime
    }
  }

  function createProxyHarness(options: {
    online?: (url: string) => boolean
    directUrl?: string
    fakeProxy?: ReturnType<typeof createFakeProxy>
  }) {
    const online = options.online ?? (() => true)
    let clock = 0
    let created: ReturnType<typeof createFakeProxy> | null = null
    let factoryCalls = 0
    const wiring = createRouterGatewayWiring({
      probe: async (url) => online(url),
      now: () => clock,
      intervalMs: 5_000,
      freshProbeTimeoutMs: ROUTER_FRESH_PROBE_TIMEOUT_MS,
      readDirectUrl: async () => options.directUrl ?? 'http://127.0.0.1:15721',
      createFailoverProxy: (deps: RouterFailoverProxyDeps) => {
        factoryCalls += 1
        expect(typeof deps.getGatewayUrl).toBe('function')
        expect(typeof deps.isGatewayOnline).toBe('function')
        expect(typeof deps.readDirectUrl).toBe('function')
        created = options.fakeProxy ?? createFakeProxy()
        if (options.fakeProxy) {
          options.fakeProxy.calls.start += 1
        }
        return created.proxy
      }
    })
    cleanups.push(async () => {
      await wiring.stopRouterFailoverProxy()
      wiring.stopRouterGatewayHealthPolling()
    })
    return {
      wiring,
      factoryCalls: () => factoryCalls,
      created: () => created,
      advanceClock: (ms: number) => {
        clock += ms
      }
    }
  }

  it('flag 默认关闭时不创建代理，行为与 C 完全一致', async () => {
    const harness = createProxyHarness({ online: () => true })

    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, false)
    ).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, undefined)
    ).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
    const status = await harness.wiring.routerGatewayStatus('http://127.0.0.1:19974', true, false)
    expect(status).toEqual({
      configured: true,
      url: 'http://127.0.0.1:19974',
      online: true,
      checkedAt: 0,
      baseUrl: 'http://127.0.0.1:19974'
    })
    expect(harness.factoryCalls()).toBe(0)
  })

  it('flag 开启时会话 env 指向代理，状态 online 仍反映真实网关', async () => {
    let online = true
    const fake = createFakeProxy({ port: 19975 })
    const harness = createProxyHarness({ online: () => online, fakeProxy: fake })

    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, true)
    ).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19975' })
    expect(harness.factoryCalls()).toBe(1)

    online = false
    const status = await harness.wiring.routerGatewayStatus('http://127.0.0.1:19974', true, true)
    expect(status).toMatchObject({
      configured: true,
      url: 'http://127.0.0.1:19974',
      online: false,
      baseUrl: 'http://127.0.0.1:15721',
      failoverProxy: {
        enabled: true,
        listening: true,
        url: 'http://127.0.0.1:19975',
        port: 19975,
        error: null
      }
    })
    expect(fake.runtime().listening).toBe(true)
  })

  it('代理启动失败时回退到 C 的直连/网关解析', async () => {
    let online = true
    const fake = createFakeProxy({ startError: 'EADDRINUSE' })
    const harness = createProxyHarness({ online: () => online, fakeProxy: fake })

    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, true)
    ).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })

    online = false
    harness.advanceClock(11_000)
    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, true)
    ).resolves.toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721' })

    const status = await harness.wiring.routerGatewayStatus('http://127.0.0.1:19974', true, true)
    expect(status.failoverProxy).toEqual({
      enabled: true,
      listening: false,
      url: null,
      port: null,
      error: 'EADDRINUSE'
    })
    expect(harness.factoryCalls()).toBe(1)
  })

  it('关闭路由网关（opt-out）时不会启动代理', async () => {
    const harness = createProxyHarness({ online: () => true })

    await expect(harness.wiring.routerSessionEnv(null, true, true)).resolves.toEqual({})
    await expect(
      harness.wiring.routerSessionEnv('http://127.0.0.1:19974', false, true)
    ).resolves.toEqual({})
    expect(harness.factoryCalls()).toBe(0)
  })

  it('stopRouterFailoverProxy 停止已启动代理', async () => {
    const fake = createFakeProxy({ port: 19975 })
    const harness = createProxyHarness({ fakeProxy: fake })
    await harness.wiring.routerSessionEnv('http://127.0.0.1:19974', true, true)
    expect(fake.runtime().listening).toBe(true)
    await harness.wiring.stopRouterFailoverProxy()
    expect(fake.runtime().listening).toBe(false)
  })
})

describe('routerFailoverProxy 与真实代理集成（fake gateway/direct）', () => {
  type ServerEntry = { server: Server; port: number; url: string }

  async function listen(handler: RequestListener): Promise<ServerEntry> {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    return { server, port, url: `http://127.0.0.1:${port}` }
  }

  function postMessages(baseUrl: string): Promise<{ status: number; body: string }> {
    const parsed = new URL(baseUrl)
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: parsed.hostname,
          port: Number(parsed.port),
          path: '/v1/messages',
          method: 'POST',
          headers: { 'content-type': 'application/json' }
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
          )
          res.on('error', reject)
        }
      )
      req.on('error', reject)
      req.end(JSON.stringify({ model: 'm', messages: [] }))
    })
  }

  it('在线走网关、离线直连、恢复回网关，且新会话 env 指向代理', async () => {
    const gatewayHandler: RequestListener = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"route":"gateway"}')
    }
    const gateway = await listen(gatewayHandler)
    const direct = await listen((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"route":"direct"}')
    })
    let gatewayOnline = true
    let clock = 0
    const wiring = createRouterGatewayWiring({
      probe: async () => gatewayOnline,
      now: () => clock,
      intervalMs: 5_000,
      freshProbeTimeoutMs: ROUTER_FRESH_PROBE_TIMEOUT_MS,
      readDirectUrl: async () => direct.url,
      failoverProxyPort: 0
    })
    cleanups.push(async () => {
      await wiring.stopRouterFailoverProxy()
      wiring.stopRouterGatewayHealthPolling()
    })

    const env = await wiring.routerSessionEnv(gateway.url, true, true)
    expect(env.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(env.ANTHROPIC_BASE_URL).not.toBe(gateway.url)
    const proxyUrl = env.ANTHROPIC_BASE_URL ?? ''

    expect((await postMessages(proxyUrl)).body).toBe('{"route":"gateway"}')

    gatewayOnline = false
    await new Promise<void>((resolve) => {
      gateway.server.closeAllConnections()
      gateway.server.close(() => resolve())
    })
    clock += 11_000
    expect((await postMessages(proxyUrl)).body).toBe('{"route":"direct"}')

    const restarted = createServer(gatewayHandler)
    restarted.listen(gateway.port, '127.0.0.1')
    await once(restarted, 'listening')
    cleanups.push(async () => {
      restarted.closeAllConnections()
      await new Promise<void>((resolve) => restarted.close(() => resolve()))
    })
    gatewayOnline = true
    expect((await postMessages(proxyUrl)).body).toBe('{"route":"gateway"}')
  })
})
