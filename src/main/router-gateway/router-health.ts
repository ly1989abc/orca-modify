// The model router gateway: probe it, and pick the ANTHROPIC_BASE_URL a newly
// started session gets. Online → the gateway; offline → the direct upstream;
// unconfigured → nothing (the inherited environment is left alone).

import * as net from 'node:net'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../shared/settings/router-gateway-settings'
import { routerGatewayHostPort } from './router-endpoint-matching'

export { DEFAULT_ROUTER_GATEWAY_URL }
export {
  createDirectAnthropicBaseUrlReader,
  DIRECT_ANTHROPIC_BASE_URL,
  DIRECT_ANTHROPIC_URL_CACHE_TTL_MS,
  sanitizeDirectAnthropicBaseUrl,
  type DirectAnthropicBaseUrlReader,
  type DirectAnthropicBaseUrlReaderDeps
} from './router-direct-upstream'
export { routerGatewayHostPort }
export const ROUTER_HEALTH_INTERVAL_MS = 5_000
export const ROUTER_HEALTH_TIMEOUT_MS = 1_000
export const ROUTER_FRESH_PROBE_TIMEOUT_MS = 400

/** One probe's answer, as the app and its UI read it. */
export type RouterHealthSnapshot = {
  url: string
  online: boolean
  checkedAt: number
}

/** A short TCP connect to the gateway's host:port; false on error or timeout. */
export async function checkRouterHealth(url: string, timeoutMs: number): Promise<boolean> {
  const target = routerGatewayHostPort(url)
  if (!target) {
    return false
  }
  return new Promise((resolve) => {
    const socket = net.connect({ host: target.host, port: target.port })
    const done = (online: boolean): void => {
      socket.destroy()
      resolve(online)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/**
 * The base URL a newly started Claude session gets: the gateway while it is
 * online, the direct upstream while it is not, and nothing when the gateway is
 * unconfigured. `undefined` reads as the default gateway URL; `''`/`null` opt out.
 */
export function routerBaseUrl(args: {
  gatewayUrl: string | null | undefined
  online: boolean
  fallbackDirectUrl: string
  enabled?: boolean
}): string | null {
  const gatewayUrl = effectiveRouterGatewayUrl(args.gatewayUrl, args.enabled)
  if (gatewayUrl === null) {
    return null
  }
  return args.online ? gatewayUrl : args.fallbackDirectUrl
}

/** Probe on an interval; the snapshot answers "is the gateway up right now". */
export type RouterHealthMonitor = {
  snapshot(): RouterHealthSnapshot | null
  /** Short fresh probe of the current URL; updates the snapshot and returns it. */
  refresh(timeoutMs?: number): Promise<RouterHealthSnapshot | null>
  /** Short fresh probe of one URL; returns its answer even if another URL became current, updating shared state only while current. */
  refreshFor(gatewayUrl: string, timeoutMs?: number): Promise<RouterHealthSnapshot>
  start(): void
  stop(): void
}

/** Only the same URL's snapshot, at most 2×interval old, may be reused. */
export function isRouterHealthSnapshotFresh(args: {
  snapshot: RouterHealthSnapshot | null
  gatewayUrl: string
  now: number
  maxAgeMs?: number
}): boolean {
  return (
    args.snapshot !== null &&
    args.snapshot.url === args.gatewayUrl &&
    args.now - args.snapshot.checkedAt <= (args.maxAgeMs ?? ROUTER_HEALTH_INTERVAL_MS * 2)
  )
}

export function createRouterHealthMonitor(args: {
  getGatewayUrl: () => string | null | undefined
  /** Replaced by tests; defaults to a real TCP probe with the caller's timeout. */
  probe?: (url: string, timeoutMs: number) => Promise<boolean>
  intervalMs?: number
  timeoutMs?: number
  now?: () => number
}): RouterHealthMonitor {
  const intervalMs = args.intervalMs ?? ROUTER_HEALTH_INTERVAL_MS
  const periodicTimeoutMs = args.timeoutMs ?? ROUTER_HEALTH_TIMEOUT_MS
  const probe = args.probe ?? checkRouterHealth
  const now = args.now ?? Date.now
  let snapshot: RouterHealthSnapshot | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let nextProbeSeq = 0
  let appliedProbeSeq = 0

  const currentGatewayUrl = (): string | null => effectiveRouterGatewayUrl(args.getGatewayUrl())

  const probeOnce = async (
    gatewayUrl: string,
    timeoutMs: number
  ): Promise<{ current: boolean; snapshot: RouterHealthSnapshot }> => {
    const seq = ++nextProbeSeq
    const online = await probeWithTimeout(probe, gatewayUrl, timeoutMs)
    const answer = { url: gatewayUrl, online, checkedAt: now() }
    if (currentGatewayUrl() !== gatewayUrl) {
      return { current: false, snapshot: answer }
    }
    if (seq > appliedProbeSeq) {
      appliedProbeSeq = seq
      snapshot = answer
      return { current: true, snapshot }
    }
    return { current: true, snapshot: snapshot?.url === gatewayUrl ? snapshot : answer }
  }

  const tick = (): void => {
    const gatewayUrl = currentGatewayUrl()
    if (gatewayUrl === null) {
      snapshot = null
      appliedProbeSeq = nextProbeSeq
      return
    }
    void probeOnce(gatewayUrl, periodicTimeoutMs)
  }

  return {
    snapshot: () => snapshot,
    refresh(timeoutMs = ROUTER_FRESH_PROBE_TIMEOUT_MS) {
      const gatewayUrl = currentGatewayUrl()
      if (gatewayUrl === null) {
        return Promise.resolve(null)
      }
      return probeOnce(gatewayUrl, timeoutMs).then((outcome) =>
        outcome.current ? outcome.snapshot : null
      )
    },
    async refreshFor(gatewayUrl, timeoutMs = ROUTER_FRESH_PROBE_TIMEOUT_MS) {
      const outcome = await probeOnce(gatewayUrl, timeoutMs)
      return outcome.snapshot
    },
    start() {
      if (timer !== null) {
        return
      }
      timer = setInterval(tick, intervalMs)
      tick()
    },
    stop() {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
  }
}

/** `undefined` reads as the default URL (the product default routes through the
 *  gateway); `''`, `null`, or `enabled=false` opt out; whitespace-only strings opt out too. */
export function effectiveRouterGatewayUrl(
  gatewayUrl: string | null | undefined,
  enabled = true
): string | null {
  if (enabled === false || gatewayUrl === null) {
    return null
  }
  if (gatewayUrl === undefined) {
    return DEFAULT_ROUTER_GATEWAY_URL
  }
  return gatewayUrl.trim() || null
}

async function probeWithTimeout(
  probe: (url: string, timeoutMs: number) => Promise<boolean>,
  url: string,
  timeoutMs: number
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let probeResult: Promise<boolean>
    try {
      probeResult = probe(url, timeoutMs)
    } catch {
      return false
    }
    return await Promise.race([
      probeResult.catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
      })
    ])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}
