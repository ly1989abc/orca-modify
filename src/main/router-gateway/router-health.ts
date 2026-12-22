// The model router gateway: probe it, and pick the ANTHROPIC_BASE_URL a newly
// started session gets. Online → the gateway; offline → the direct upstream;
// unconfigured → nothing (the inherited environment is left alone).

import { readFile as readFileAsync, stat as statAsync } from 'node:fs/promises'
import * as net from 'node:net'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../shared/settings/router-gateway-settings'
import { withoutByteOrderMark } from '../../shared/text/byte-order-mark'

export { DEFAULT_ROUTER_GATEWAY_URL }
export const DIRECT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
export const ROUTER_HEALTH_INTERVAL_MS = 5_000
export const ROUTER_HEALTH_TIMEOUT_MS = 1_000
export const ROUTER_FRESH_PROBE_TIMEOUT_MS = 400
export const DIRECT_ANTHROPIC_URL_CACHE_TTL_MS = 5_000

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
  enabled?: boolean
}): string | null {
  const gatewayUrl = effectiveRouterGatewayUrl(args.gatewayUrl, args.enabled)
  if (gatewayUrl === null) {
    return null
  }
  return args.online ? gatewayUrl : args.fallbackDirectUrl
}

const DIRECT_SETTINGS_PATH = ['.claude', 'settings.json'] as const

function parseDirectCandidate(text: string): string {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: parsed settings env is read only after typeof checks below.
  const raw = JSON.parse(withoutByteOrderMark(text)) as { env?: Record<string, unknown> }
  const value = raw.env?.ANTHROPIC_BASE_URL
  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }
  return DIRECT_ANTHROPIC_BASE_URL
}

/**
 * The direct upstream the offline fallback points at: the ANTHROPIC_BASE_URL
 * the user's own ~/.claude/settings.json carries, else Anthropic's official URL.
 * Unreadable or malformed settings fall back the same way.
 */
export async function readDirectAnthropicBaseUrl(homeDir: string): Promise<string> {
  try {
    return parseDirectCandidate(
      await readFileAsync(join(homeDir, '.claude', 'settings.json'), 'utf8')
    )
  } catch (error) {
    if (!isDefinitiveAbsence(error)) {
      console.warn('[router-gateway] reading ~/.claude/settings.json failed', error)
    }
    return DIRECT_ANTHROPIC_BASE_URL
  }
}

function isLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase()
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]'
}

function sameRouterEndpoint(
  a: { host: string; port: number },
  b: { host: string; port: number }
): boolean {
  if (a.port !== b.port) {
    return false
  }
  const hostA = isLoopbackHost(a.host) ? '127.0.0.1' : a.host.toLowerCase()
  const hostB = isLoopbackHost(b.host) ? '127.0.0.1' : b.host.toLowerCase()
  return hostA === hostB
}

/** A direct upstream must be probeable and never loop back to the gateway itself. */
export function sanitizeDirectAnthropicBaseUrl(
  candidate: string,
  gatewayUrl: string | null
): string {
  const direct = candidate.trim()
  const directTarget = routerGatewayHostPort(direct)
  if (!directTarget) {
    return DIRECT_ANTHROPIC_BASE_URL
  }
  const gatewayTarget = gatewayUrl === null ? null : routerGatewayHostPort(gatewayUrl)
  if (gatewayTarget && sameRouterEndpoint(gatewayTarget, directTarget)) {
    return DIRECT_ANTHROPIC_BASE_URL
  }
  return direct
}

export type DirectAnthropicBaseUrlReader = {
  read(gatewayUrl: string | null): Promise<string>
}

export type DirectAnthropicBaseUrlReaderDeps = {
  homeDir: string
  now?: () => number
  ttlMs?: number
  stat?: (path: string) => Promise<{ mtimeMs: number }>
  readFile?: (path: string) => Promise<string>
}

type DirectAnthropicUrlCache = {
  candidate: string
  mtimeMs: number | null
  readAt: number
}

/** Cached direct upstream: re-read when the file's mtime changes or a short TTL elapses. */
export function createDirectAnthropicBaseUrlReader(
  args: DirectAnthropicBaseUrlReaderDeps
): DirectAnthropicBaseUrlReader {
  const settingsPath = join(args.homeDir, ...DIRECT_SETTINGS_PATH)
  const now = args.now ?? Date.now
  const ttlMs = args.ttlMs ?? DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
  const statFile =
    args.stat ?? (async (path: string) => ({ mtimeMs: (await statAsync(path)).mtimeMs }))
  const readSettingsFile = args.readFile ?? ((path: string) => readFileAsync(path, 'utf8'))
  let cache: DirectAnthropicUrlCache | null = null

  const readSettingsMtime = async (): Promise<number | null> => {
    try {
      return (await statFile(settingsPath)).mtimeMs
    } catch {
      return null
    }
  }

  const loadCandidate = async (): Promise<string> => {
    try {
      return parseDirectCandidate(await readSettingsFile(settingsPath))
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        console.warn('[router-gateway] reading ~/.claude/settings.json failed', error)
      }
      return DIRECT_ANTHROPIC_BASE_URL
    }
  }

  return {
    async read(gatewayUrl) {
      const readAt = now()
      const mtimeMs = await readSettingsMtime()
      if (cache === null || cache.mtimeMs !== mtimeMs || readAt - cache.readAt >= ttlMs) {
        cache = { candidate: await loadCandidate(), mtimeMs, readAt }
      }
      return sanitizeDirectAnthropicBaseUrl(cache.candidate, gatewayUrl)
    }
  }
}

/** Probe on an interval; the snapshot answers "is the gateway up right now". */
export type RouterHealthMonitor = {
  snapshot(): RouterHealthSnapshot | null
  /** Short fresh probe of the current URL; updates the snapshot and returns it. */
  refresh(timeoutMs?: number): Promise<RouterHealthSnapshot | null>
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
  ): Promise<RouterHealthSnapshot | null> => {
    const seq = ++nextProbeSeq
    const online = await probeWithTimeout(probe, gatewayUrl, timeoutMs)
    if (currentGatewayUrl() !== gatewayUrl) {
      return null
    }
    if (seq > appliedProbeSeq) {
      appliedProbeSeq = seq
      snapshot = { url: gatewayUrl, online, checkedAt: now() }
      return snapshot
    }
    return snapshot?.url === gatewayUrl ? snapshot : null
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
      return probeOnce(gatewayUrl, timeoutMs)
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
