/** Fork-only switch: a worktree side chat keeps Claude's project identity on the project checkout. */
export type ReuseProjectChatCwdGlobalSettings = {
  /** On by default; only an explicit false turns it off. */
  reuseProjectChatCwd?: boolean
}

export const DEFAULT_REUSE_PROJECT_CHAT_CWD_SETTINGS = {
  reuseProjectChatCwd: true
} as const

export type ReuseProjectChatCwdSettingsInput =
  | Partial<ReuseProjectChatCwdGlobalSettings>
  | Record<string, unknown>
  | null
  | undefined

export function resolveReuseProjectChatCwd(settings: ReuseProjectChatCwdSettingsInput): boolean {
  return settings?.reuseProjectChatCwd !== false
}

export function normalizeLoadedReuseProjectChatCwdSettings(
  settings: ReuseProjectChatCwdSettingsInput
): ReuseProjectChatCwdGlobalSettings {
  return { reuseProjectChatCwd: resolveReuseProjectChatCwd(settings) }
}
