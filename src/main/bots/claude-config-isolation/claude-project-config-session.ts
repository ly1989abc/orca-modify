// Per-session record of the Claude config isolation prepared at launch, shared by env and option seams.
import { BoundedMap } from '#shared/collections/bounded-map'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import { agentSessionAccountHomePath } from '#shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { errorMessage } from '#shared/errors/error-message'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { botClaudeConfigIsolationEnabled } from '#shared/settings/bot-claude-config-isolation-settings'
import { isPlainRecord } from '#shared/validation/plain-record'
import { defaultClaudeConfigDir } from '../../claude/structured/launch/claude-config-dir-pin'
import { botHomeFolder } from '../workspaces/bot-home'
import { readClaudeSettingsAuthEnv } from './claude-project-config-auth'
import {
  claudeProjectConfigDir,
  claudeProjectConfigKeyForBot,
  claudeProjectConfigKeyForWorker,
  sameClaudeConfigPath,
  type ClaudeConfigProjectStore
} from './claude-project-config-dir'
import {
  claudeProfileNameForBot,
  resolveClaudeConfigProfile,
  type ClaudeConfigProfile
} from './claude-project-config-profiles'
import { ensureClaudeProjectConfig } from './claude-project-config-seed'

export type ClaudeConfigIsolationSessionState = {
  configDir: string
  profileName: string
  profile: ClaudeConfigProfile
  authEnv: Record<string, string>
}

const sessions = new BoundedMap<string, ClaudeConfigIsolationSessionState>({ maxEntries: 2_000 })

export function rememberClaudeConfigIsolation(
  sessionId: string,
  state: ClaudeConfigIsolationSessionState
): void {
  sessions.set(sessionId, state)
}

export function claudeConfigIsolationOf(
  sessionId: string
): ClaudeConfigIsolationSessionState | undefined {
  return sessions.get(sessionId)
}

export function forgetClaudeConfigIsolation(sessionId: string): void {
  sessions.delete(sessionId)
}

export type ClaudeConfigIsolationBot = {
  id: string
  agent?: string
  projectId?: string
  hostProjects?: readonly string[]
  memoryRole?: 'root' | 'lead' | 'worker'
  claudeProfile?: string
  folder?: string
}

type IsolationStore = ClaudeConfigProjectStore & { getSettings?: () => unknown }

type IsolationRecord = Pick<AgentSessionRecord, 'sessionId' | 'accountHome'> & {
  launchDirectory?: string
  location?: {
    executionHostId?: string
    wslDistro?: string | null
    workspaceId?: string
  }
}

function userClaudeConfigDir(settings: unknown): string | undefined {
  if (!isPlainRecord(settings)) {
    return undefined
  }
  const agentDefaultEnv = settings.agentDefaultEnv
  if (!isPlainRecord(agentDefaultEnv)) {
    return undefined
  }
  const claude = agentDefaultEnv.claude
  if (!isPlainRecord(claude)) {
    return undefined
  }
  const value = claude.CLAUDE_CONFIG_DIR
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export type PrepareClaudeConfigIsolationArgs = {
  bot: ClaudeConfigIsolationBot | null | undefined
  store?: IsolationStore | undefined
  record: IsolationRecord
  launchDirectory?: string
  readOnly?: boolean
  /** Test seam: the source account home to read from, bypassing the launch-home shadow check. */
  sourceAccountHome?: string
}

export type PrepareWorkerClaudeConfigIsolationArgs = {
  worker: {
    sessionId: string
    worktreeId?: string
    profileName: string
  }
  store?: IsolationStore | undefined
  record: IsolationRecord & { provider?: string }
  launchDirectory?: string
  readOnly?: boolean
  /** Test seam: the source account home to read from, bypassing the launch-home shadow check. */
  sourceAccountHome?: string
}

type PreparedIsolationTarget = {
  key: string | undefined
  profileName: string
  botHome?: string
}

/** Seeds/refreshes the project's Claude config directory before a bot session launches. Never throws. */
export async function prepareBotClaudeConfigIsolation(
  args: PrepareClaudeConfigIsolationArgs
): Promise<void> {
  const sessionId = args.record.sessionId
  try {
    await prepareClaudeConfigIsolation({
      sessionId,
      isClaude: args.bot?.agent === 'claude',
      ...(args.readOnly !== undefined ? { readOnly: args.readOnly } : {}),
      ...(args.store ? { store: args.store } : {}),
      record: args.record,
      ...(args.sourceAccountHome !== undefined
        ? { sourceAccountHome: args.sourceAccountHome }
        : {}),
      log: { botId: args.bot?.id ?? null },
      target: async () => {
        if (!args.bot) {
          return { key: undefined, profileName: '' }
        }
        const key = claudeProjectConfigKeyForBot({
          bot: args.bot,
          ...(args.store ? { store: args.store } : {}),
          ...((args.launchDirectory ?? args.record.launchDirectory)
            ? { launchDirectory: args.launchDirectory ?? args.record.launchDirectory }
            : {}),
          ...(args.record.location?.executionHostId
            ? { executionHostId: args.record.location.executionHostId }
            : {})
        })
        const botHome =
          typeof args.bot.folder === 'string' && args.bot.folder.length > 0
            ? botHomeFolder({ folder: args.bot.folder })
            : undefined
        return {
          key,
          profileName: claudeProfileNameForBot(args.bot),
          ...(botHome ? { botHome } : {})
        }
      }
    })
  } catch (error) {
    console.warn('[bots] Claude config isolation preparation failed; launching without isolation', {
      botId: args.bot?.id ?? null,
      error: errorMessage(error)
    })
    forgetClaudeConfigIsolation(sessionId)
  }
}

/** Seeds/refreshes the project's Claude config directory before a structured worker session launches. Never throws. */
export async function prepareWorkerClaudeConfigIsolation(
  args: PrepareWorkerClaudeConfigIsolationArgs
): Promise<void> {
  const sessionId = args.record.sessionId
  try {
    await prepareClaudeConfigIsolation({
      sessionId,
      isClaude: args.record.provider === 'claude',
      ...(args.readOnly !== undefined ? { readOnly: args.readOnly } : {}),
      ...(args.store ? { store: args.store } : {}),
      record: args.record,
      ...(args.sourceAccountHome !== undefined
        ? { sourceAccountHome: args.sourceAccountHome }
        : {}),
      log: { workerSessionId: args.worker.sessionId },
      target: async () => ({
        key: claudeProjectConfigKeyForWorker({
          ...((args.worker.worktreeId ?? args.record.location?.workspaceId)
            ? { worktreeId: args.worker.worktreeId ?? args.record.location?.workspaceId }
            : {}),
          ...(args.store ? { store: args.store } : {}),
          ...((args.launchDirectory ?? args.record.launchDirectory)
            ? { launchDirectory: args.launchDirectory ?? args.record.launchDirectory }
            : {}),
          ...(args.record.location?.executionHostId
            ? { executionHostId: args.record.location.executionHostId }
            : {})
        }),
        profileName: args.worker.profileName
      })
    })
  } catch (error) {
    console.warn('[bots] Claude config isolation preparation failed; launching without isolation', {
      workerSessionId: args.worker.sessionId,
      error: errorMessage(error)
    })
    forgetClaudeConfigIsolation(sessionId)
  }
}

async function prepareClaudeConfigIsolation(args: {
  sessionId: string
  isClaude: boolean
  readOnly?: boolean
  store?: IsolationStore | undefined
  record: IsolationRecord
  sourceAccountHome?: string
  log: Record<string, unknown>
  target: () => Promise<PreparedIsolationTarget>
}): Promise<void> {
  const { sessionId, record } = args
  // Only Claude sessions get a Claude config dir and the source account's Anthropic auth env.
  if (!args.isClaude || args.readOnly) {
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  const settings = args.store?.getSettings?.()
  if (!isPlainRecord(settings) || !botClaudeConfigIsolationEnabled(settings)) {
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  const location = record.location
  if (!location || location.executionHostId !== LOCAL_EXECUTION_HOST_ID || location.wslDistro) {
    console.warn(
      '[bots] Claude config isolation skipped: the session does not run on this local host',
      {
        ...args.log,
        executionHostId: location?.executionHostId,
        wslDistro: location?.wslDistro ?? null
      }
    )
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  const defaultHome = defaultClaudeConfigDir()
  const recordHome = agentSessionAccountHomePath(record.accountHome)?.trim() || defaultHome
  const shadowedByUser = userClaudeConfigDir(settings) !== undefined
  const shadowedByAccount =
    args.sourceAccountHome === undefined && !sameClaudeConfigPath(recordHome, defaultHome)
  if (shadowedByUser || shadowedByAccount) {
    console.warn(
      '[bots] Claude config isolation skipped: this launch already pins CLAUDE_CONFIG_DIR',
      { ...args.log, recordHome }
    )
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  const sourceAccountHome = args.sourceAccountHome ?? recordHome
  const target = await args.target()
  if (!target.key) {
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  const profile = await resolveClaudeConfigProfile(target.profileName)
  const configDir = claudeProjectConfigDir(target.key)
  const seeded = await ensureClaudeProjectConfig({
    configDir,
    sourceAccountHome,
    profile,
    ...(target.botHome ? { botHome: target.botHome } : {})
  })
  if (!seeded.ok) {
    console.warn('[bots] Claude config isolation seed failed; launching without isolation', {
      ...args.log,
      configDir,
      error: seeded.error
    })
    forgetClaudeConfigIsolation(sessionId)
    return
  }
  rememberClaudeConfigIsolation(sessionId, {
    configDir,
    profileName: target.profileName,
    profile,
    authEnv: await readClaudeSettingsAuthEnv(sourceAccountHome)
  })
}

/**
 * Env vars a bot session adds for its isolated config dir: CLAUDE_CONFIG_DIR plus the source
 * account's auth env read into memory. Undefined skips isolation (disabled, failed, or shadowed).
 */
export function claudeConfigIsolationEnvForSession(
  sessionId: string | undefined,
  launch?: { configDir?: string; env?: Record<string, string> }
): { configDir: string; authEnv: Record<string, string> } | undefined {
  if (!sessionId) {
    return undefined
  }
  const state = claudeConfigIsolationOf(sessionId)
  if (!state) {
    return undefined
  }
  const pinnedEnv = launch?.env?.CLAUDE_CONFIG_DIR?.trim()
  const home = launch?.configDir?.trim()
  const defaultHome = defaultClaudeConfigDir()
  if (pinnedEnv || (home && !sameClaudeConfigPath(home, defaultHome))) {
    console.warn(
      '[bots] Claude config isolation skipped at launch: CLAUDE_CONFIG_DIR is already pinned',
      { sessionId }
    )
    forgetClaudeConfigIsolation(sessionId)
    return undefined
  }
  return { configDir: state.configDir, authEnv: state.authEnv }
}
