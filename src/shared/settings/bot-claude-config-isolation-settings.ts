/** Fork-only switch: per-project Claude config isolation for bot sessions; off keeps today's behavior. */
export type BotClaudeConfigIsolationGlobalSettings = {
  botClaudeConfigIsolation?: boolean
}

export const DEFAULT_BOT_CLAUDE_CONFIG_ISOLATION_SETTINGS = {
  botClaudeConfigIsolation: false
} as const

export type BotClaudeConfigIsolationSettingsInput =
  | Partial<BotClaudeConfigIsolationGlobalSettings>
  | { botClaudeConfigIsolation?: unknown }
  | null
  | undefined

export function resolveBotClaudeConfigIsolationSetting(
  settings: BotClaudeConfigIsolationSettingsInput
): boolean {
  return settings?.botClaudeConfigIsolation === true
}

/** Escape hatch for a stuck launch: set YARD_CLAUDE_CONFIG_DISABLED=1 to stop isolating. */
export function claudeConfigIsolationDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.YARD_CLAUDE_CONFIG_DISABLED === '1'
}

export function botClaudeConfigIsolationEnabled(
  settings: BotClaudeConfigIsolationSettingsInput,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    !claudeConfigIsolationDisabledByEnv(env) && resolveBotClaudeConfigIsolationSetting(settings)
  )
}

export function normalizeLoadedBotClaudeConfigIsolationSettings(
  settings: BotClaudeConfigIsolationSettingsInput
): BotClaudeConfigIsolationGlobalSettings {
  return { botClaudeConfigIsolation: resolveBotClaudeConfigIsolationSetting(settings) }
}
