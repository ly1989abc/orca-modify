// Maps an isolated bot session's profile to the SDK options Orca passes at launch.
import type { Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'
import { sameClaudeConfigPath } from './claude-project-config-dir'
import type { ClaudeConfigProfile } from './claude-project-config-profiles'
import { claudeConfigIsolationOf } from './claude-project-config-session'

export type ClaudeProfileSdkOptions = Pick<
  ClaudeAgentSdkOptions,
  'tools' | 'skills' | 'strictMcpConfig' | 'settingSources'
>

export function claudeProfileSdkOptions(profile: ClaudeConfigProfile): ClaudeProfileSdkOptions {
  return {
    ...(profile.tools !== undefined ? { tools: [...profile.tools] } : {}),
    ...(profile.skills !== undefined ? { skills: [...profile.skills] } : {}),
    ...(profile.strictMcpConfig ? { strictMcpConfig: true } : {}),
    ...(profile.settingSources.length > 0 ? { settingSources: [...profile.settingSources] } : {})
  }
}

/**
 * Options for a session whose isolation was prepared at launch; undefined for every other session
 * and when the launch itself pins a different CLAUDE_CONFIG_DIR (managed-account routing wins).
 */
export function claudeProjectConfigProfileOptionsForSession(
  sessionId: string | undefined,
  launchEnv?: Record<string, string>
): ClaudeProfileSdkOptions | undefined {
  if (!sessionId) {
    return undefined
  }
  const state = claudeConfigIsolationOf(sessionId)
  if (!state) {
    return undefined
  }
  const pinned = launchEnv?.CLAUDE_CONFIG_DIR?.trim()
  if (pinned && !sameClaudeConfigPath(pinned, state.configDir)) {
    return undefined
  }
  return claudeProfileSdkOptions(state.profile)
}
