// Constants and pure policy helpers for the loopback failover proxy: endpoint
// allow-list decisions, router:<agent> rewriting, and /api/state mapping.

import type { RouterFailoverProxyStatus } from '#shared/settings/router-gateway-settings'
import { routerGatewayHostPort, sameRouterEndpoint } from './router-endpoint-matching'
import { DEFAULT_ROUTER_GATEWAY_URL, effectiveRouterGatewayUrl } from './router-health'

export const ROUTER_FAILOVER_PROXY_HOST = '127.0.0.1'
export const DEFAULT_ROUTER_FAILOVER_PROXY_PORT = 19_975
export const ROUTER_FAILOVER_CONNECT_TIMEOUT_MS = 1_500
export const ROUTER_FAILOVER_UPSTREAM_HEADERS_TIMEOUT_MS = 120_000
export const ROUTER_FAILOVER_MAX_BODY_BYTES = 32 * 1024 * 1024
export const ROUTER_FAILOVER_MAX_CONCURRENT_REQUESTS = 64
export const ROUTER_FAILOVER_STATE_POLL_INTERVAL_MS = 15_000
const ROUTER_STATE_POLL_TIMEOUT_MS = 3_000
export const ROUTER_OFFLINE_ERROR_TYPE = 'RouterOffline'
/** The router panel (19973) shares the gateway process (19974) and owns /api/state. */
const DEFAULT_ROUTER_PANEL_URL = 'http://127.0.0.1:19973'

type RouterFailoverProxyMode = 'router' | 'direct' | 'direct-fallback'
export type RouterFailoverProxyLogMode = RouterFailoverProxyMode | 'router-offline' | 'error'

export type RouterFailoverProxyLogEntry = {
  at: number
  mode: RouterFailoverProxyLogMode
  reason: string | null
  status: number | null
}

export type RouterFailoverProxyDiagnostics = {
  requests: number
  router: number
  direct: number
  directFallback: number
  routerOffline: number
  errors: number
  lastMode: RouterFailoverProxyLogMode | null
  lastReason: string | null
  lastFallbackAt: number | null
}

export type RouterFailoverProxyRuntimeStatus = Omit<RouterFailoverProxyStatus, 'enabled'>

export type DiagnosticsRecorder = {
  diagnostics: RouterFailoverProxyDiagnostics
  record: (mode: RouterFailoverProxyLogMode, reason: string | null, status: number | null) => void
  recordStreamError: (reason: string) => void
}

export function createDiagnosticsRecorder(
  now: () => number,
  log: (entry: RouterFailoverProxyLogEntry) => void
): DiagnosticsRecorder {
  const diagnostics: RouterFailoverProxyDiagnostics = {
    requests: 0,
    router: 0,
    direct: 0,
    directFallback: 0,
    routerOffline: 0,
    errors: 0,
    lastMode: null,
    lastReason: null,
    lastFallbackAt: null
  }

  const recordStreamError = (reason: string): void => {
    diagnostics.errors += 1
    diagnostics.lastMode = 'error'
    diagnostics.lastReason = reason
    log({ at: now(), mode: 'error', reason, status: null })
  }

  const record = (
    mode: RouterFailoverProxyLogMode,
    reason: string | null,
    status: number | null
  ): void => {
    const at = now()
    diagnostics.requests += 1
    if (mode === 'router') {
      diagnostics.router += 1
    } else if (mode === 'direct') {
      diagnostics.direct += 1
    } else if (mode === 'direct-fallback') {
      diagnostics.directFallback += 1
      diagnostics.lastFallbackAt = at
    } else if (mode === 'router-offline') {
      diagnostics.routerOffline += 1
    } else {
      diagnostics.errors += 1
    }
    diagnostics.lastMode = mode
    diagnostics.lastReason = reason
    log({ at, mode, reason, status })
  }

  return { diagnostics, record, recordStreamError }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type RewriteOutcome =
  | { kind: 'unchanged'; body: Buffer }
  | { kind: 'rewritten'; body: Buffer }
  | { kind: 'missing'; agent: string }

/** The router panel /api/state URL only when the gateway is the stock 19974 endpoint. */
export function routerStateUrlForGateway(gatewayUrl: string | null | undefined): string | null {
  const effective = effectiveRouterGatewayUrl(gatewayUrl)
  const target = effective === null ? null : routerGatewayHostPort(effective)
  const defaultTarget = routerGatewayHostPort(DEFAULT_ROUTER_GATEWAY_URL)
  if (!target || !defaultTarget || !sameRouterEndpoint(target, defaultTarget)) {
    return null
  }
  return `${DEFAULT_ROUTER_PANEL_URL}/api/state`
}

export function parseRouterAgentModels(state: unknown): Map<string, string> {
  const models = new Map<string, string>()
  if (!isPlainObject(state)) {
    return models
  }
  const agents = state.agents
  if (!Array.isArray(agents)) {
    return models
  }
  for (const entry of agents) {
    if (!isPlainObject(entry)) {
      continue
    }
    const { name, desiredModel } = entry
    if (typeof name !== 'string' || !name.trim()) {
      continue
    }
    if (typeof desiredModel !== 'string' || !desiredModel.trim()) {
      continue
    }
    const model = desiredModel.trim()
    if (model.startsWith('router:')) {
      continue
    }
    models.set(name.trim(), model)
  }
  return models
}

export function rewriteRouterModel(
  body: Buffer,
  lookup: (agent: string) => string | undefined
): RewriteOutcome {
  if (body.length === 0 || !body.includes('router:')) {
    return { kind: 'unchanged', body }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    return { kind: 'unchanged', body }
  }
  if (!isPlainObject(parsed)) {
    return { kind: 'unchanged', body }
  }
  const record = parsed
  const model = record.model
  if (typeof model !== 'string' || !model.startsWith('router:')) {
    return { kind: 'unchanged', body }
  }
  const agent = model.slice('router:'.length).replace(/\[1m\]$/i, '')
  if (agent === '') {
    return { kind: 'missing', agent }
  }
  const resolved = lookup(agent)
  if (resolved === undefined) {
    return { kind: 'missing', agent }
  }
  record.model = resolved
  return { kind: 'rewritten', body: Buffer.from(JSON.stringify(record), 'utf8') }
}

export async function defaultReadState(stateUrl: string): Promise<unknown> {
  const response = await fetch(stateUrl, {
    signal: AbortSignal.timeout(ROUTER_STATE_POLL_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new Error(`router state request failed: ${response.status}`)
  }
  return response.json()
}
