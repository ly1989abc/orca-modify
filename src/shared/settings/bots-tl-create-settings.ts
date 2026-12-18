/** Owner-gated limits for TLs creating bots directly (`orca bot create --direct`). */
export const BOTS_TL_CREATE_LIMIT_MAX = 100_000

export const DEFAULT_BOTS_TL_CREATE_SETTINGS = {
  botsTlCreateEnabled: false,
  botsTlCreateMaxLivePerTl: 100,
  botsTlCreateMaxPerTlPerDay: 20,
  botsTlCreateMaxTotalBots: 300,
  botsTlCreateAllowOverQuota: false
} as const

/** Settings group owned by the TL direct bot-create feature, composed into GlobalSettings. */
export type BotsTlCreateGlobalSettings = {
  /** Owner switch: allow root/lead bots to create bots directly; off by default. */
  botsTlCreateEnabled?: boolean
  /** Most living bots one TL may have created directly; deleting one frees its place. */
  botsTlCreateMaxLivePerTl?: number
  /** Most bots one TL may create directly in a rolling 24 hours; deleting does not free its place. */
  botsTlCreateMaxPerTlPerDay?: number
  /** Most bots (any creator) this host may hold. */
  botsTlCreateMaxTotalBots?: number
  /** Owner override: allow direct creation past the quotas above, still recorded. Off by default. */
  botsTlCreateAllowOverQuota?: boolean
}

export const BOTS_TL_CREATE_SETTING_KEYS = [
  'botsTlCreateEnabled',
  'botsTlCreateMaxLivePerTl',
  'botsTlCreateMaxPerTlPerDay',
  'botsTlCreateMaxTotalBots',
  'botsTlCreateAllowOverQuota'
] as const

export type ResolvedBotsTlCreateSettings = {
  enabled: boolean
  maxLivePerTl: number
  maxPerTlPerDay: number
  maxTotalBots: number
  allowOverQuota: boolean
}

export function normalizeBotsTlCreateLimit(value: unknown, fallback: number): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= BOTS_TL_CREATE_LIMIT_MAX
    ? value
    : fallback
}

export function resolveBotsTlCreateSettings(
  settings: BotsTlCreateGlobalSettings | null | undefined
): ResolvedBotsTlCreateSettings {
  return {
    enabled: settings?.botsTlCreateEnabled === true,
    maxLivePerTl: normalizeBotsTlCreateLimit(
      settings?.botsTlCreateMaxLivePerTl,
      DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxLivePerTl
    ),
    maxPerTlPerDay: normalizeBotsTlCreateLimit(
      settings?.botsTlCreateMaxPerTlPerDay,
      DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxPerTlPerDay
    ),
    maxTotalBots: normalizeBotsTlCreateLimit(
      settings?.botsTlCreateMaxTotalBots,
      DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxTotalBots
    ),
    allowOverQuota: settings?.botsTlCreateAllowOverQuota === true
  }
}

/** Loaded settings: every persisted value normalized, invalid ones falling back to defaults. */
export function normalizeLoadedBotsTlCreateSettings(
  settings: BotsTlCreateGlobalSettings | null | undefined
): BotsTlCreateGlobalSettings {
  const resolved = resolveBotsTlCreateSettings(settings)
  return {
    botsTlCreateEnabled: resolved.enabled,
    botsTlCreateMaxLivePerTl: resolved.maxLivePerTl,
    botsTlCreateMaxPerTlPerDay: resolved.maxPerTlPerDay,
    botsTlCreateMaxTotalBots: resolved.maxTotalBots,
    botsTlCreateAllowOverQuota: resolved.allowOverQuota
  }
}
