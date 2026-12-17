// The app-wide router-gateway wiring: one health monitor for the host, and the
// env a newly started session gets from it. Session launches read it through
// resolveHostAgentBaseEnvironment; bot sessions read it through the bot wiring.

import { homedir } from 'node:os'
import {
  createRouterHealthMonitor,
  readDirectAnthropicBaseUrl,
  routerBaseUrl,
  effectiveRouterGatewayUrl,
  type RouterHealthMonitor,
  type RouterHealthSnapshot
} from './router-health'
import type { RouterGatewayStatus } from '../../shared/settings/router-gateway-settings'

/** Re-read ~/.claude/settings.json at most this often; it rarely changes. */
const DIRECT_URL_TTL_MS = 60_000

export type { RouterGatewayStatus }

let monitor: RouterHealthMonitor | null = null
let latestGatewayUrl: string | null | undefined
let directUrl: { value: string; readAt: number } | null = null

function ensureMonitor(): RouterHealthMonitor {
  if (monitor === null) {
    monitor = createRouterHealthMonitor({ getGatewayUrl: () => latestGatewayUrl })
    monitor.start()
  }
  return monitor
}

async function directUpstreamUrl(): Promise<string> {
  const now = Date.now()
  if (directUrl !== null && now - directUrl.readAt < DIRECT_URL_TTL_MS) {
    return directUrl.value
  }
  const value = await readDirectAnthropicBaseUrl(homedir())
  directUrl = { value, readAt: now }
  return value
}

/** The latest probe's answer; null before the first probe lands or when unconfigured. */
export function routerHealthSnapshot(): RouterHealthSnapshot | null {
  return monitor?.snapshot() ?? null
}

/** Stops polling (tests, shutdown); the next session-env read starts it again. */
export function stopRouterGatewayHealthPolling(): void {
  monitor?.stop()
}

/**
 * The env a newly started session gets for the model router: the gateway URL
 * while it is online, the direct upstream while it is not, nothing when the
 * gateway is unconfigured. An unknown health state reads as online — the
 * product default routes through the gateway, so a cold start's first session
 * goes there while the first probe is still in flight.
 */
export async function routerSessionEnv(
  gatewayUrl: string | null | undefined
): Promise<Record<string, string>> {
  latestGatewayUrl = gatewayUrl
  const snapshot = ensureMonitor().snapshot()
  const online = snapshot?.online ?? true
  const baseUrl = routerBaseUrl({
    gatewayUrl,
    online,
    fallbackDirectUrl: await directUpstreamUrl()
  })
  return baseUrl === null ? {} : { ANTHROPIC_BASE_URL: baseUrl }
}

/** The gateway's state for the UI: configured, up, and what sessions get right now. */
export async function routerGatewayStatus(
  gatewayUrl: string | null | undefined
): Promise<RouterGatewayStatus> {
  const url = effectiveRouterGatewayUrl(gatewayUrl)
  if (url === null) {
    return { configured: false, url: null, online: false, checkedAt: null, baseUrl: null }
  }
  // Reading the state starts the probing, so the UI's next poll has a real answer.
  const snapshot = ensureMonitor().snapshot()
  const online = snapshot?.online ?? true
  const baseUrl = routerBaseUrl({
    gatewayUrl,
    online,
    fallbackDirectUrl: await directUpstreamUrl()
  })
  return { configured: true, url, online, checkedAt: snapshot?.checkedAt ?? null, baseUrl }
}
