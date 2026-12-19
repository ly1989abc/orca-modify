// Startup pass: moves existing bot chats that still run in the bot home folder to the bot's
// configured workspace (explicit folder or bound project's primary local repo). Records update only
// after their Claude transcripts moved; rerunning converges after a crash at any point.
import { join } from 'node:path'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ClaudeProjectBuckets } from './bot-chat-claude-buckets'
import {
  mergeMemoryDirectory,
  migrateClaudeSessionTranscripts
} from './bot-chat-claude-transcripts'
import { errorMessage, isDirectoryPath, removeEmptyDirectory } from './bot-chat-fs-move'
import {
  bucketPairKey,
  claudeTranscriptSessionIdsFor,
  comparablePath,
  dedupeMoves,
  dedupePaths,
  defaultIsProcessAlive,
  homePlansFor,
  LOCAL_SKIP_REASONS,
  planForRecord,
  sessionOwnerMayBeActive,
  sessionTail,
  unsafeSessionId
} from './bot-chat-workspace-migration-plan'
import type {
  BotChatMigrationBot,
  BotChatMigrationBucketPair,
  BotChatMigrationFailure,
  BotChatTranscriptMove,
  BotChatWorkspaceMigrationDeps,
  BotChatWorkspaceMigrationSummary
} from './bot-chat-workspace-migration-types'

export type {
  BotChatMigrationBot,
  BotChatMigrationConflict,
  BotChatMigrationFailure,
  BotChatMigrationProject,
  BotChatMigrationRecordStore,
  BotChatMigrationRepo,
  BotChatMigrationStore,
  BotChatMigrationWorkspace,
  BotChatTranscriptMove,
  BotChatWorkspaceMigrationDeps,
  BotChatWorkspaceMigrationSummary
} from './bot-chat-workspace-migration-types'

function emptySummary(): BotChatWorkspaceMigrationSummary {
  return {
    botsScanned: 0,
    recordsScanned: 0,
    migratedRecords: 0,
    repairedRecords: 0,
    movedTranscripts: 0,
    movedMemoryFiles: 0,
    invalidationPairs: 0,
    changed: false,
    skipped: {},
    conflicts: [],
    failures: []
  }
}

function skip(summary: BotChatWorkspaceMigrationSummary, reason: string): void {
  summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1
}

export async function migrateBotChatsToWorkspaces(
  deps: BotChatWorkspaceMigrationDeps
): Promise<BotChatWorkspaceMigrationSummary> {
  const summary = emptySummary()
  const catalog = new ClaudeProjectBuckets(deps.claudeProjectsDirs)
  const isProcessAlive = deps.isProcessAlive ?? defaultIsProcessAlive

  let bots: readonly BotChatMigrationBot[]
  let records: readonly AgentSessionRecord[]
  try {
    bots = deps.store.getBotsIncludingPending?.() ?? deps.store.getBots?.() ?? []
    records = deps.records.listRecords()
  } catch (error) {
    summary.failures.push({ stage: 'scan', error: errorMessage(error) })
    return summary
  }
  summary.botsScanned = bots.length
  summary.recordsScanned = records.length

  const projects = deps.store.getProjects?.() ?? []
  const repos = deps.store.getRepos?.() ?? []
  const plans = homePlansFor(deps.store, bots, projects, repos, deps.botsRoot, deps.legacyBotsRoot)
  const processedMemoryPairs = new Set<string>()
  const invalidationMoves: BotChatTranscriptMove[] = []
  const migrateMemoryForPair = async (pair: BotChatMigrationBucketPair): Promise<void> => {
    const key = bucketPairKey(pair)
    if (processedMemoryPairs.has(key)) {
      return
    }
    processedMemoryPairs.add(key)
    try {
      for (const sourceBucket of await catalog.sourceBuckets(pair.sourceHomes)) {
        const sourceMemory = join(sourceBucket.bucketDir, 'memory')
        if (!(await isDirectoryPath(sourceMemory))) {
          continue
        }
        const targetBucket = await catalog.targetBucket(sourceBucket.projectsDir, pair.target)
        if (comparablePath(sourceBucket.bucketDir) === comparablePath(targetBucket.bucketDir)) {
          continue
        }
        const memory = await mergeMemoryDirectory(
          sourceMemory,
          join(targetBucket.bucketDir, 'memory')
        )
        summary.movedMemoryFiles += memory.movedFiles
        summary.conflicts.push(...memory.conflicts)
        for (const failure of memory.failures) {
          summary.failures.push({
            stage: 'memory',
            ...(failure.path ? { path: failure.path } : {}),
            error: failure.error
          })
        }
        if (memory.movedFiles > 0 || memory.conflicts.length === 0) {
          await removeEmptyDirectory(sourceBucket.bucketDir)
        }
      }
    } catch (error) {
      summary.failures.push({ stage: 'memory', error: errorMessage(error) })
    }
  }

  for (const record of records) {
    const location = record.location
    if (
      location.workspaceKind !== 'folder' ||
      location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      location.wslDistro !== null
    ) {
      continue
    }
    const plan = plans.get(location.workspaceId)
    if (!plan) {
      continue
    }
    const pinned = planForRecord(record, plan)
    if (pinned.state === 'other') {
      skip(summary, LOCAL_SKIP_REASONS.notHomePinned)
      continue
    }
    if (plan.skipReason || !plan.target) {
      skip(summary, plan.skipReason ?? 'target-missing')
      continue
    }
    if (unsafeSessionId(record.sessionId)) {
      skip(summary, LOCAL_SKIP_REASONS.unsafeId)
      summary.failures.push({
        stage: 'transcript',
        sessionIdTail: sessionTail(record.sessionId),
        error: 'unsafe session id for a transcript path'
      })
      continue
    }
    if (sessionOwnerMayBeActive(record, isProcessAlive)) {
      skip(summary, LOCAL_SKIP_REASONS.active)
      continue
    }
    if (pinned.state === 'home' && deps.records.readOnly === true) {
      skip(summary, LOCAL_SKIP_REASONS.readOnly)
      continue
    }

    const tail = sessionTail(record.sessionId)
    const transcriptIds = claudeTranscriptSessionIdsFor(record)
    if (transcriptIds.unsafeSessionIds.length > 0) {
      skip(summary, LOCAL_SKIP_REASONS.unsafeId)
      summary.failures.push({
        stage: 'transcript',
        sessionIdTail: tail,
        error: 'unsafe provider session id for a transcript path'
      })
      continue
    }

    const target = plan.target
    const sourceCwds = pinned.state === 'home' ? [pinned.sourceHome] : plan.homeCandidates
    const homeCandidates = dedupePaths([...plan.homeCandidates, ...sourceCwds])
    const pair: BotChatMigrationBucketPair = { sourceHomes: homeCandidates, target }

    let outcome: Awaited<ReturnType<typeof migrateClaudeSessionTranscripts>>
    try {
      outcome = await migrateClaudeSessionTranscripts({
        catalog,
        sourceBuckets: await catalog.sourceBuckets(homeCandidates),
        sourceCwds,
        targetPath: target,
        sessionIds: transcriptIds.sessionIds
      })
    } catch (error) {
      skip(summary, LOCAL_SKIP_REASONS.transcriptError)
      summary.failures.push({
        stage: 'transcript',
        sessionIdTail: tail,
        error: errorMessage(error)
      })
      continue
    }
    const pushOutcomeFailures = (stage: BotChatMigrationFailure['stage']): void => {
      for (const failure of outcome.failures) {
        summary.failures.push({
          stage: failure.stage === 'move' ? stage : 'inspect',
          sessionIdTail: tail,
          ...(failure.path ? { path: failure.path } : {}),
          error: failure.error
        })
      }
    }
    if (outcome.conflicts.length > 0) {
      skip(summary, LOCAL_SKIP_REASONS.conflict)
      summary.conflicts.push(
        ...outcome.conflicts.map((conflict) => ({ sessionIdTail: tail, ...conflict }))
      )
      continue
    }
    if (outcome.failures.length > 0) {
      skip(summary, LOCAL_SKIP_REASONS.moveFailed)
      pushOutcomeFailures('move')
      invalidationMoves.push(...outcome.moves)
      continue
    }

    summary.movedTranscripts += outcome.movedTranscripts
    if (pinned.state === 'home') {
      // Memory settles before the record pin moves: a crash in between leaves the record home-pinned and retried.
      await migrateMemoryForPair(pair)
      try {
        const updated = await deps.records.repointLaunchDirectory(
          record.sessionId,
          record.launchDirectory ?? null,
          target
        )
        if (updated.launchDirectory !== target) {
          skip(summary, LOCAL_SKIP_REASONS.recordChanged)
          summary.failures.push({
            stage: 'record-update',
            sessionIdTail: tail,
            error: 'launch directory changed while migrating'
          })
          invalidationMoves.push(...outcome.moves)
          continue
        }
        summary.migratedRecords += 1
        invalidationMoves.push(...outcome.moves, ...outcome.presentAtTargetMoves)
      } catch (error) {
        skip(summary, LOCAL_SKIP_REASONS.updateFailed)
        summary.failures.push({
          stage: 'record-update',
          sessionIdTail: tail,
          error: errorMessage(error)
        })
        invalidationMoves.push(...outcome.moves)
      }
    } else if (outcome.movedAny) {
      await migrateMemoryForPair(pair)
      summary.repairedRecords += 1
      invalidationMoves.push(...outcome.moves)
    } else {
      skip(summary, LOCAL_SKIP_REASONS.alreadyMigrated)
    }
  }

  const moves = dedupeMoves(invalidationMoves)
  if (moves.length > 0 && deps.invalidateAiVault) {
    try {
      await deps.invalidateAiVault(moves)
      summary.invalidationPairs = moves.length
    } catch (error) {
      summary.failures.push({ stage: 'invalidate', error: errorMessage(error) })
    }
  }
  summary.changed =
    summary.migratedRecords > 0 ||
    summary.repairedRecords > 0 ||
    summary.movedTranscripts > 0 ||
    summary.movedMemoryFiles > 0
  return summary
}
