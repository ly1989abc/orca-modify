import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../shared/settings/router-gateway-settings'
import { ROUTER_FRESH_PROBE_TIMEOUT_MS } from './router-health'
import {
  createRouterGatewayWiring,
  routerGatewayStatus,
  stopRouterGatewayHealthPolling
} from './router-gateway-wiring'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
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
