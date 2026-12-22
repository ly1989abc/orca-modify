// The model router gateway: probe it, and pick the ANTHROPIC_BASE_URL a newly
// started session gets. Online → the gateway; offline → the direct upstream;
// unconfigured → nothing (the inherited environment is left alone).

import { readFile } from 'node:fs/promises'
import * as net from 'node:net'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../shared/settings/router-gateway-settings'
import { withoutByteOrderMark } from '../../shared/text/byte-order-mark'

export { DEFAULT_ROUTER_GATEWAY_URL }
export const DIRECT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
export const ROUTER_HEALTH_INTERVAL_MS = 5_000
export const ROUTER_HEALTH_TIMEOUT_MS = 1_000

/** One probe's answer, as the app and its UI read it. */
export type RouterHealthSnapshot = {
  url: string
  online: boolean
  checkedAt: number
}

/** http/https host:port; null when the URL is not one we can probe. */
export function routerGatewayHostPort(url: string): { host: string; port: number } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }
  const host = parsed.hostname
  if (!host) {
    return null
  }
  return { host, port: parsed.port ? Number(parsed.port) : defaultPort(parsed.protocol) }
}

function defaultPort(protocol: string): number {
  return protocol === 'https:' ? 443 : 80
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
}): string | null {
  const gatewayUrl = effectiveRouterGatewayUrl(args.gatewayUrl)
  if (gatewayUrl === null) {
    return null
  }
  return args.online ? gatewayUrl : args.fallbackDirectUrl
}

/**
 * The direct upstream the offline fallback points at: the ANTHROPIC_BASE_URL
 * the user's own ~/.claude/settings.json carries, else Anthropic's official URL.
 * Unreadable or malformed settings fall back the same way.
 */
export async function readDirectAnthropicBaseUrl(homeDir: string): Promise<string> {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: parsed settings env is read only after typeof checks below.
    const raw = JSON.parse(
      withoutByteOrderMark(await readFile(join(homeDir, '.claude', 'settings.json'), 'utf8'))
    ) as { env?: Record<string, unknown> }
    const value = raw.env?.ANTHROPIC_BASE_URL
    if (typeof value === 'string' && value.trim()) {
      return value
    }
    return DIRECT_ANTHROPIC_BASE_URL
  } catch (error) {
    if (!isDefinitiveAbsence(error)) {
      console.warn('[router-gateway] reading ~/.claude/settings.json failed', error)
    }
    return DIRECT_ANTHROPIC_BASE_URL
  }
}

/** Probe on an interval; the snapshot answers "is the gateway up right now". */
export type RouterHealthMonitor = {
  snapshot(): RouterHealthSnapshot | null
  start(): void
  stop(): void
}

export function createRouterHealthMonitor(args: {
  getGatewayUrl: () => string | null | undefined
  /** Replaced by tests; defaults to a real TCP probe with a short timeout. */
  probe?: (url: string) => Promise<boolean>
  intervalMs?: number
  timeoutMs?: number
  now?: () => number
}): RouterHealthMonitor {
  const intervalMs = args.intervalMs ?? ROUTER_HEALTH_INTERVAL_MS
  const probe = args.probe ?? defaultProbe(args.timeoutMs)
  const now = args.now ?? Date.now
  let snapshot: RouterHealthSnapshot | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const tick = (): void => {
    const gatewayUrl = effectiveRouterGatewayUrl(args.getGatewayUrl())
    if (gatewayUrl === null) {
      snapshot = null
      return
    }
    void probe(gatewayUrl)
      .catch(() => false)
      .then((online) => {
        snapshot = { url: gatewayUrl, online, checkedAt: now() }
      })
  }

  return {
    snapshot: () => snapshot,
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
 *  gateway); `''` and `null` opt out; whitespace-only strings opt out too. */
export function effectiveRouterGatewayUrl(gatewayUrl: string | null | undefined): string | null {
  if (gatewayUrl === null) {
    return null
  }
  if (gatewayUrl === undefined) {
    return DEFAULT_ROUTER_GATEWAY_URL
  }
  return gatewayUrl.trim() || null
}

function defaultProbe(timeoutMs: number | undefined): (url: string) => Promise<boolean> {
  const effective = timeoutMs ?? ROUTER_HEALTH_TIMEOUT_MS
  return (url) => checkRouterHealth(url, effective)
}
