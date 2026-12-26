import { isAbsolute, join } from 'node:path'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import {
  normalizeRuntimePathForComparison,
  normalizeRuntimePathForLocalPlatform
} from '../../shared/file-access/cross-platform-path'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botHomeFolder } from './workspaces/bot-home'
import { resolveBotConfiguredWorkspace } from './bot-workspace-directory'
import type {
  BotChatMigrationBucketPair,
  BotChatMigrationBot,
  BotChatMigrationHomePlan,
  BotChatMigrationProject,
  BotChatMigrationRepo,
  BotChatMigrationStore,
  BotChatMigrationWorkspace,
  BotChatPinnedPlan,
  BotChatTranscriptMove
} from './bot-chat-workspace-migration-types'

export const LOCAL_SKIP_REASONS = {
  notHomePinned: 'not-home-pinned',
  alreadyMigrated: 'already-migrated',
  active: 'active-session',
  conflict: 'conflict',
  moveFailed: 'move-failed',
  updateFailed: 'record-update-failed',
  recordChanged: 'record-changed',
  readOnly: 'read-only',
  unsafeId: 'unsafe-session-id',
  transcriptError: 'transcript-error'
} as const

export function sessionTail(sessionId: string): string {
  return sessionId.slice(-8)
}

export function comparablePath(path: string): string {
  const normalized = normalizeRuntimePathForLocalPlatform(path, process.platform)
  return process.platform === 'linux' ? normalized : normalized.toLowerCase()
}

export function samePath(left: string, right: string): boolean {
  return (
    normalizeRuntimePathForComparison(left) === normalizeRuntimePathForComparison(right) ||
    comparablePath(left) === comparablePath(right)
  )
}

export function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const path of paths) {
    const key = comparablePath(path)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(path)
    }
  }
  return out
}

export function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code !== 'ESRCH'
  }
}

export function sessionOwnerMayBeActive(
  record: AgentSessionRecord,
  isProcessAlive: (pid: number) => boolean
): boolean {
  const lease = record.lease
  if (!lease) {
    return false
  }
  if (lease.ownerProcess) {
    return isProcessAlive(lease.ownerProcess.pid)
  }
  return lease.claimStatus === 'live' || lease.claimStatus === 'conflicted'
}

export function unsafeSessionId(sessionId: string): boolean {
  return (
    !sessionId ||
    sessionId === '.' ||
    sessionId === '..' ||
    sessionId.includes('/') ||
    sessionId.includes('\\') ||
    sessionId.includes('\0')
  )
}

export type BotChatTranscriptSessionIds = {
  sessionIds: string[]
  unsafeSessionIds: string[]
}

type LooseProviderHandle = {
  agent?: unknown
  nativeId?: unknown
  provider?: unknown
  sessionId?: unknown
}

function claudeHandleSessionId(link: AgentSessionProviderHandleLink): string | undefined {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: persisted handle fields are narrowed by the checks below.
  const handle = link.handle as unknown as LooseProviderHandle
  if (handle.provider !== undefined) {
    return handle.provider === 'claude' && typeof handle.sessionId === 'string'
      ? handle.sessionId
      : undefined
  }
  return handle.agent === 'claude' && typeof handle.nativeId === 'string'
    ? handle.nativeId
    : undefined
}

/** Claude transcript files are named by provider handles, not the Orca session id. */
export function claudeTranscriptSessionIdsFor(
  record: Pick<AgentSessionRecord, 'sessionId' | 'providerHandleChain'>
): BotChatTranscriptSessionIds {
  const providerIds: string[] = []
  const seen = new Set<string>()
  for (const link of record.providerHandleChain ?? []) {
    const sessionId = claudeHandleSessionId(link)
    if (sessionId === undefined || seen.has(sessionId)) {
      continue
    }
    seen.add(sessionId)
    providerIds.push(sessionId)
  }
  if (providerIds.length === 0) {
    return { sessionIds: [record.sessionId], unsafeSessionIds: [] }
  }
  const sessionIds: string[] = []
  const unsafeSessionIds: string[] = []
  for (const sessionId of providerIds) {
    if (unsafeSessionId(sessionId)) {
      unsafeSessionIds.push(sessionId)
    } else {
      sessionIds.push(sessionId)
    }
  }
  return { sessionIds, unsafeSessionIds }
}

export function lookupFolderWorkspace(
  store: BotChatMigrationStore,
  id: string
): BotChatMigrationWorkspace | undefined {
  return typeof store.getFolderWorkspace === 'function'
    ? store.getFolderWorkspace(id)
    : store.getFolderWorkspaces?.().find((entry) => entry.id === id)
}

export function homePlansFor(
  store: BotChatMigrationStore,
  bots: readonly BotChatMigrationBot[],
  projects: readonly BotChatMigrationProject[],
  repos: readonly BotChatMigrationRepo[],
  botsRoot: string | undefined,
  legacyBotsRoot: string | null | undefined
): Map<string, BotChatMigrationHomePlan> {
  const plans = new Map<string, BotChatMigrationHomePlan>()
  for (const bot of bots) {
    if (bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    const workspace = lookupFolderWorkspace(store, bot.folderWorkspaceId)
    if (
      workspace &&
      (workspace.connectionId ||
        (workspace.executionHostId && workspace.executionHostId !== LOCAL_EXECUTION_HOST_ID))
    ) {
      continue
    }
    const home =
      workspace?.folderPath ?? (botsRoot ? botHomeFolder(bot, botsRoot) : botHomeFolder(bot))
    if (!home || !isAbsolute(home) || isWslUncPath(home)) {
      continue
    }
    const legacyHome = legacyBotsRoot && bot.folder ? join(legacyBotsRoot, bot.folder) : undefined
    const homeCandidates = dedupePaths(legacyHome ? [home, legacyHome] : [home])
    const configured = resolveBotConfiguredWorkspace({
      bot: { workspace: bot.workspace, projectId: bot.projectId },
      projects,
      repos,
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    const plan: BotChatMigrationHomePlan = {
      bot,
      home,
      homeCandidates,
      ...(configured && !homeCandidates.some((candidate) => samePath(candidate, configured))
        ? { target: configured }
        : configured
          ? { skipReason: 'target-is-home' as const }
          : { skipReason: 'target-missing' as const })
    }
    plans.set(folderWorkspaceKey(bot.folderWorkspaceId), plan)
  }
  return plans
}

export function planForRecord(
  record: AgentSessionRecord,
  plan: BotChatMigrationHomePlan
): BotChatPinnedPlan {
  const pinned = record.launchDirectory
  // Unpinned old records resolve their bot-home folder workspace, so they pin home on launch. Treat them as home-pinned.
  if (pinned === undefined) {
    return { state: 'home', sourceHome: plan.home }
  }
  if (plan.homeCandidates.some((candidate) => samePath(pinned, candidate))) {
    return { state: 'home', sourceHome: pinned }
  }
  if (plan.target && samePath(pinned, plan.target)) {
    return { state: 'target', sourceHome: plan.home }
  }
  return { state: 'other' }
}

export function bucketPairKey(pair: BotChatMigrationBucketPair): string {
  return JSON.stringify({
    sources: pair.sourceHomes.map(comparablePath).sort(),
    target: comparablePath(pair.target)
  })
}

export function dedupeMoves(moves: readonly BotChatTranscriptMove[]): BotChatTranscriptMove[] {
  const seen = new Set<string>()
  const out: BotChatTranscriptMove[] = []
  for (const move of moves) {
    const key = `${comparablePath(move.from)}\0${comparablePath(move.to)}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(move)
    }
  }
  return out
}
