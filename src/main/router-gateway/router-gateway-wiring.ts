// The app-wide router-gateway wiring: one health monitor for the host, and the
// env a newly started session gets from it. Session launches read it through
// resolveHostAgentBaseEnvironment; bot sessions read it through the bot wiring.

import { homedir } from 'node:os'
import {
  createDirectAnthropicBaseUrlReader,
  createRouterHealthMonitor,
  effectiveRouterGatewayUrl,
  isRouterHealthSnapshotFresh,
  ROUTER_FRESH_PROBE_TIMEOUT_MS,
  ROUTER_HEALTH_INTERVAL_MS,
  routerBaseUrl,
  type DirectAnthropicBaseUrlReader,
  type RouterHealthMonitor
} from './router-health'
import {
  createRouterFailoverProxy,
  routerStateUrlForGateway,
  type RouterFailoverProxy,
  type RouterFailoverProxyDeps
} from './router-failover-proxy'
import type {
  RouterFailoverProxyStatus,
  RouterGatewayStatus
} from '../../shared/settings/router-gateway-settings'

export type { RouterGatewayStatus }

export type RouterGatewayWiringDeps = {
  probe?: (url: string, timeoutMs: number) => Promise<boolean>
  now?: () => number
  intervalMs?: number
  freshProbeTimeoutMs?: number
  readDirectUrl?: (gatewayUrl: string | null) => Promise<string>
  /** Test seam: replace the failover proxy (default: the real loopback server). */
  createFailoverProxy?: (deps: RouterFailoverProxyDeps) => RouterFailoverProxy
  /** Test seam: preferred proxy port; 0 picks a free port (default 19975). */
  failoverProxyPort?: number
}

export type RouterGatewayWiring = {
  stopRouterGatewayHealthPolling(): void
  stopRouterFailoverProxy(): Promise<void>
  routerSessionEnv(
    gatewayUrl: string | null | undefined,
    routerGatewayEnabled?: boolean,
    routerFailoverProxyEnabled?: boolean
  ): Promise<Record<string, string>>
  routerGatewayStatus(
    gatewayUrl: string | null | undefined,
    routerGatewayEnabled?: boolean,
    routerFailoverProxyEnabled?: boolean
  ): Promise<RouterGatewayStatus>
}

export function createRouterGatewayWiring(deps: RouterGatewayWiringDeps = {}): RouterGatewayWiring {
  const intervalMs = deps.intervalMs ?? ROUTER_HEALTH_INTERVAL_MS
  const freshProbeTimeoutMs = deps.freshProbeTimeoutMs ?? ROUTER_FRESH_PROBE_TIMEOUT_MS
  const now = deps.now ?? Date.now
  let directReader: DirectAnthropicBaseUrlReader | null = null
  const readDirectUrl =
    deps.readDirectUrl ??
    ((gatewayUrl: string | null) => {
      directReader ??= createDirectAnthropicBaseUrlReader({ homeDir: homedir(), now })
      return directReader.read(gatewayUrl)
    })

  let monitor: RouterHealthMonitor | null = null
  // Shared monitor state drives periodic ticks; concurrent readers probe their own URL below.
  let latestGatewayUrl: string | null | undefined
  let latestGatewayEnabled: boolean | undefined

  const ensureMonitor = (): RouterHealthMonitor => {
    if (monitor === null) {
      monitor = createRouterHealthMonitor({
        getGatewayUrl: () => effectiveRouterGatewayUrl(latestGatewayUrl, latestGatewayEnabled),
        now,
        intervalMs,
        ...(deps.probe ? { probe: deps.probe } : {})
      })
      monitor.start()
    }
    return monitor
  }

  // The proxy asks on every request: trust a fresh online snapshot, otherwise take one short probe
  // (a fresh offline snapshot is re-probed so the next request after recovery returns to the gateway).
  const isGatewayOnlineForProxy = async (gatewayUrl: string): Promise<boolean> => {
    const healthMonitor = ensureMonitor()
    const snapshot = healthMonitor.snapshot()
    if (
      snapshot !== null &&
      snapshot.url === gatewayUrl &&
      snapshot.online &&
      isRouterHealthSnapshotFresh({
        snapshot,
        gatewayUrl,
        now: now(),
        maxAgeMs: intervalMs * 2
      })
    ) {
      return true
    }
    const fresh = await healthMonitor.refreshFor(gatewayUrl, freshProbeTimeoutMs)
    return fresh.url === gatewayUrl && fresh.online
  }

  let failoverProxy: RouterFailoverProxy | null = null

  const ensureFailoverProxy = async (): Promise<RouterFailoverProxyStatus> => {
    if (failoverProxy === null) {
      const created = (deps.createFailoverProxy ?? createRouterFailoverProxy)({
        getGatewayUrl: () => effectiveRouterGatewayUrl(latestGatewayUrl, latestGatewayEnabled),
        isGatewayOnline: isGatewayOnlineForProxy,
        readDirectUrl: (gatewayUrl) => readDirectUrl(gatewayUrl),
        getStateUrl: () =>
          routerStateUrlForGateway(
            effectiveRouterGatewayUrl(latestGatewayUrl, latestGatewayEnabled)
          ),
        ...(deps.failoverProxyPort !== undefined ? { preferredPort: deps.failoverProxyPort } : {})
      })
      failoverProxy = created
      if (deps.createFailoverProxy === undefined) {
        trackFailoverProxy(created)
      }
    }
    try {
      await failoverProxy.start()
    } catch {
      // Proxy start failure falls back to the Phase C env resolution below.
    }
    return { enabled: true, ...failoverProxy.status() }
  }

  const resolveGateway = async (
    gatewayUrl: string | null | undefined,
    routerGatewayEnabled?: boolean
  ): Promise<RouterGatewayStatus> => {
    latestGatewayUrl = gatewayUrl
    latestGatewayEnabled = routerGatewayEnabled
    const url = effectiveRouterGatewayUrl(gatewayUrl, routerGatewayEnabled)
    if (url === null) {
      return { configured: false, url: null, online: false, checkedAt: null, baseUrl: null }
    }
    const healthMonitor = ensureMonitor()
    let snapshot = healthMonitor.snapshot()
    if (
      !isRouterHealthSnapshotFresh({
        snapshot,
        gatewayUrl: url,
        now: now(),
        maxAgeMs: intervalMs * 2
      })
    ) {
      snapshot = await healthMonitor.refreshFor(url, freshProbeTimeoutMs)
    }
    const current = snapshot !== null && snapshot.url === url ? snapshot : null
    const online = current?.online === true
    const baseUrl = routerBaseUrl({
      gatewayUrl,
      online,
      fallbackDirectUrl: online ? '' : await readDirectUrl(url),
      enabled: routerGatewayEnabled
    })
    return {
      configured: true,
      url,
      online,
      checkedAt: current?.checkedAt ?? null,
      baseUrl
    }
  }

  return {
    stopRouterGatewayHealthPolling: () => monitor?.stop(),
    async stopRouterFailoverProxy(): Promise<void> {
      const current = failoverProxy
      failoverProxy = null
      if (current === null) {
        return
      }
      untrackFailoverProxy(current)
      await current.stop()
    },
    async routerSessionEnv(
      gatewayUrl,
      routerGatewayEnabled,
      routerFailoverProxyEnabled
    ): Promise<Record<string, string>> {
      latestGatewayUrl = gatewayUrl
      latestGatewayEnabled = routerGatewayEnabled
      const effectiveUrl = effectiveRouterGatewayUrl(gatewayUrl, routerGatewayEnabled)
      if (routerFailoverProxyEnabled === true && effectiveUrl !== null) {
        const proxy = await ensureFailoverProxy()
        if (proxy.listening && proxy.url !== null) {
          return { ANTHROPIC_BASE_URL: proxy.url }
        }
      }
      const status = await resolveGateway(gatewayUrl, routerGatewayEnabled)
      if (status.baseUrl === null) {
        return {}
      }
      return { ANTHROPIC_BASE_URL: status.baseUrl }
    },
    async routerGatewayStatus(gatewayUrl, routerGatewayEnabled, routerFailoverProxyEnabled) {
      const status = await resolveGateway(gatewayUrl, routerGatewayEnabled)
      if (routerFailoverProxyEnabled !== true) {
        return status
      }
      if (status.configured === false) {
        return {
          ...status,
          failoverProxy: { enabled: true, listening: false, url: null, port: null, error: null }
        }
      }
      return { ...status, failoverProxy: await ensureFailoverProxy() }
    }
  }
}

const liveFailoverProxies = new Set<RouterFailoverProxy>()
let failoverProxyExitHookInstalled = false

function trackFailoverProxy(proxy: RouterFailoverProxy): void {
  liveFailoverProxies.add(proxy)
  if (failoverProxyExitHookInstalled) {
    return
  }
  failoverProxyExitHookInstalled = true
  process.once('exit', () => {
    for (const live of liveFailoverProxies) {
      void live.stop()
    }
    liveFailoverProxies.clear()
  })
}

function untrackFailoverProxy(proxy: RouterFailoverProxy): void {
  liveFailoverProxies.delete(proxy)
}

const defaultWiring = createRouterGatewayWiring()

/** Stops background polling (tests, shutdown); readers still short-probe on demand per call. */
export function stopRouterGatewayHealthPolling(): void {
  defaultWiring.stopRouterGatewayHealthPolling()
}

/** Stops the loopback failover proxy if this host started one (tests, shutdown). */
export function stopRouterFailoverProxy(): Promise<void> {
  return defaultWiring.stopRouterFailoverProxy()
}

/**
 * The env a newly started session gets for the model router: the loopback failover proxy while
 * its flag is on and listening; otherwise the gateway URL while it is online, the direct upstream
 * while it is not, nothing when the gateway is unconfigured or disabled. An unknown or stale
 * health state awaits one short fresh probe; only a successful probe counts as online.
 */
export function routerSessionEnv(
  gatewayUrl: string | null | undefined,
  routerGatewayEnabled?: boolean,
  routerFailoverProxyEnabled?: boolean
): Promise<Record<string, string>> {
  return defaultWiring.routerSessionEnv(
    gatewayUrl,
    routerGatewayEnabled,
    routerFailoverProxyEnabled
  )
}

/** The gateway's state for the UI: configured, up, and what sessions get right now. */
export function routerGatewayStatus(
  gatewayUrl: string | null | undefined,
  routerGatewayEnabled?: boolean,
  routerFailoverProxyEnabled?: boolean
): Promise<RouterGatewayStatus> {
  return defaultWiring.routerGatewayStatus(
    gatewayUrl,
    routerGatewayEnabled,
    routerFailoverProxyEnabled
  )
}
