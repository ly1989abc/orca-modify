/** Fork-only switch: a worktree chat keeps Claude's project identity on the project checkout. Off keeps today's behavior. */
export type ReuseProjectChatCwdGlobalSettings = {
  reuseProjectChatCwd?: boolean
}

export const DEFAULT_REUSE_PROJECT_CHAT_CWD_SETTINGS = {
  reuseProjectChatCwd: false
} as const

export type ReuseProjectChatCwdSettingsInput =
  | Partial<ReuseProjectChatCwdGlobalSettings>
  | Record<string, unknown>
  | null
  | undefined

export function resolveReuseProjectChatCwd(settings: ReuseProjectChatCwdSettingsInput): boolean {
  return settings?.reuseProjectChatCwd === true
}

export function normalizeLoadedReuseProjectChatCwdSettings(
  settings: ReuseProjectChatCwdSettingsInput
): ReuseProjectChatCwdGlobalSettings {
  return { reuseProjectChatCwd: resolveReuseProjectChatCwd(settings) }
}
