/** Claude config-isolation profile ids shared by bots, workers and the CLI. */
export const CLAUDE_PROFILE_NAMES = ['monitor', 'tl', 'worker', 'dev-worker'] as const
export type ClaudeProfileName = (typeof CLAUDE_PROFILE_NAMES)[number]

export function isClaudeProfileName(value: unknown): value is ClaudeProfileName {
  return typeof value === 'string' && CLAUDE_PROFILE_NAMES.some((name) => name === value)
}
