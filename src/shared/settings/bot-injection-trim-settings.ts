/** Fork-only switches trimming optional notes Orca injects into bot turns. */
export type BotInjectionTrimGlobalSettings = {
  /** Hide the "other chats active" note from bot turns; off keeps today's behavior. */
  botInjectionTrimOtherChats?: boolean
  /** Hide the "your live work now" note from bot turns; off keeps today's behavior. */
  botInjectionTrimLiveWork?: boolean
  /** Hide the "SOUL.md was updated" note from bot turns; off keeps today's behavior. */
  botInjectionTrimSoulUpdate?: boolean
}

export const DEFAULT_BOT_INJECTION_TRIM_SETTINGS = {
  botInjectionTrimOtherChats: false,
  botInjectionTrimLiveWork: false,
  botInjectionTrimSoulUpdate: false
} as const

export type ResolvedBotInjectionTrimSettings = {
  otherChats: boolean
  liveWork: boolean
  soulUpdate: boolean
}

export const NO_BOT_INJECTION_TRIM_SETTINGS: ResolvedBotInjectionTrimSettings = {
  otherChats: false,
  liveWork: false,
  soulUpdate: false
}

export type BotInjectionTrimSettingsInput =
  | Partial<BotInjectionTrimGlobalSettings>
  | Record<string, unknown>
  | null
  | undefined

export function resolveBotInjectionTrimSettings(
  settings: BotInjectionTrimSettingsInput
): ResolvedBotInjectionTrimSettings {
  return {
    otherChats: settings?.botInjectionTrimOtherChats === true,
    liveWork: settings?.botInjectionTrimLiveWork === true,
    soulUpdate: settings?.botInjectionTrimSoulUpdate === true
  }
}

export function normalizeLoadedBotInjectionTrimSettings(
  settings: BotInjectionTrimSettingsInput
): BotInjectionTrimGlobalSettings {
  const resolved = resolveBotInjectionTrimSettings(settings)
  return {
    botInjectionTrimOtherChats: resolved.otherChats,
    botInjectionTrimLiveWork: resolved.liveWork,
    botInjectionTrimSoulUpdate: resolved.soulUpdate
  }
}
