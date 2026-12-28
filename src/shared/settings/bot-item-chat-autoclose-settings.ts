/** Fork-only switch: auto-close a side chat once its last item closes and it owes nothing. */
export type BotItemChatAutoCloseGlobalSettings = {
  /** Close finished side chats on item close; on by default. */
  botItemChatAutoClose?: boolean
}

export const DEFAULT_BOT_ITEM_CHAT_AUTO_CLOSE_SETTINGS = {
  botItemChatAutoClose: true
} as const

export type BotItemChatAutoCloseSettingsInput =
  | Partial<BotItemChatAutoCloseGlobalSettings>
  | Record<string, unknown>
  | null
  | undefined

export function resolveBotItemChatAutoClose(settings: BotItemChatAutoCloseSettingsInput): boolean {
  return settings?.botItemChatAutoClose !== false
}

export function normalizeLoadedBotItemChatAutoCloseSettings(
  settings: BotItemChatAutoCloseSettingsInput
): BotItemChatAutoCloseGlobalSettings {
  return { botItemChatAutoClose: resolveBotItemChatAutoClose(settings) }
}
