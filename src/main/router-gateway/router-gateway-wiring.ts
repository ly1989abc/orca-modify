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
  type RouterHealthMonitor,
  type RouterHealthSnapshot
} from './router-health'
import type { RouterGatewayStatus } from '../../shared/settings/router-gateway-settings'

export type { RouterGatewayStatus }

export type RouterGatewayWiringDeps = {
  probe?: (url: string, timeoutMs: number) => Promise<boolean>
  now?: () => number
  intervalMs?: number
  freshProbeTimeoutMs?: number
  readDirectUrl?: (gatewayUrl: string | null) => Promise<string>
}

export type RouterGatewayWiring = {
  routerHealthSnapshot(): RouterHealthSnapshot | null
  stopRouterGatewayHealthPolling(): void
  routerSessionEnv(
    gatewayUrl: string | null | undefined,
    routerGatewayEnabled?: boolean
  ): Promise<Record<string, string>>
  routerGatewayStatus(
    gatewayUrl: string | null | undefined,
    routerGatewayEnabled?: boolean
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
    routerHealthSnapshot: () => monitor?.snapshot() ?? null,
    stopRouterGatewayHealthPolling: () => monitor?.stop(),
    async routerSessionEnv(gatewayUrl, routerGatewayEnabled): Promise<Record<string, string>> {
      const status = await resolveGateway(gatewayUrl, routerGatewayEnabled)
      if (status.baseUrl === null) {
        return {}
      }
      return { ANTHROPIC_BASE_URL: status.baseUrl }
    },
    routerGatewayStatus: (gatewayUrl, routerGatewayEnabled) =>
      resolveGateway(gatewayUrl, routerGatewayEnabled)
  }
}

const defaultWiring = createRouterGatewayWiring()

/** The latest probe's answer; null before the first probe lands or when unconfigured. */
export function routerHealthSnapshot(): RouterHealthSnapshot | null {
  return defaultWiring.routerHealthSnapshot()
}

/** Stops background polling (tests, shutdown); readers still short-probe on demand per call. */
export function stopRouterGatewayHealthPolling(): void {
  defaultWiring.stopRouterGatewayHealthPolling()
}

/**
 * The env a newly started session gets for the model router: the gateway URL
 * while it is online, the direct upstream while it is not, nothing when the
 * gateway is unconfigured or disabled. An unknown or stale health state awaits
 * one short fresh probe; only a successful probe counts as online.
 */
export function routerSessionEnv(
  gatewayUrl: string | null | undefined,
  routerGatewayEnabled?: boolean
): Promise<Record<string, string>> {
  return defaultWiring.routerSessionEnv(gatewayUrl, routerGatewayEnabled)
}

/** The gateway's state for the UI: configured, up, and what sessions get right now. */
export function routerGatewayStatus(
  gatewayUrl: string | null | undefined,
  routerGatewayEnabled?: boolean
): Promise<RouterGatewayStatus> {
  return defaultWiring.routerGatewayStatus(gatewayUrl, routerGatewayEnabled)
}
