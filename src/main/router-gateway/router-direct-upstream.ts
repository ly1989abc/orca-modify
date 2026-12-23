// The direct upstream an offline session falls back to, read from the user's
// own ~/.claude/settings.json with mtime/short-TTL caching and loopback guards.

import { readFile as readFileAsync, stat as statAsync } from 'node:fs/promises'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { withoutByteOrderMark } from '../../shared/text/byte-order-mark'
import { routerGatewayHostPort, sameRouterEndpoint } from './router-endpoint-matching'

export const DIRECT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
export const DIRECT_ANTHROPIC_URL_CACHE_TTL_MS = 5_000

function parseDirectCandidate(text: string): string {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: parsed settings env is read only after typeof checks below.
  const raw = JSON.parse(withoutByteOrderMark(text)) as { env?: Record<string, unknown> }
  const value = raw.env?.ANTHROPIC_BASE_URL
  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }
  return DIRECT_ANTHROPIC_BASE_URL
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
  const settingsPath = join(args.homeDir, '.claude', 'settings.json')
  const now = args.now ?? Date.now
  const ttlMs = args.ttlMs ?? DIRECT_ANTHROPIC_URL_CACHE_TTL_MS
  const statFile =
    args.stat ?? (async (path: string) => ({ mtimeMs: (await statAsync(path)).mtimeMs }))
  const readSettingsFile = args.readFile ?? ((path: string) => readFileAsync(path, 'utf8'))
  let cache: DirectAnthropicUrlCache | null = null
  let warnedReadFailure = false

  const readSettingsMtime = async (): Promise<number | null> => {
    try {
      return (await statFile(settingsPath)).mtimeMs
    } catch {
      return null
    }
  }

  const loadCandidate = async (): Promise<string> => {
    try {
      const candidate = parseDirectCandidate(await readSettingsFile(settingsPath))
      warnedReadFailure = false
      return candidate
    } catch (error) {
      if (!isDefinitiveAbsence(error) && !warnedReadFailure) {
        warnedReadFailure = true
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
