import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from '../host/structured-agent-session-provider-child'
import { agentSessionConversationCommandFields } from '../../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import type {
  AgentSessionCompactionBranch,
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import { computeAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { randomUUID } from 'node:crypto'
import { createStructuredAgentSessionOperationId } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { agentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { isAgentSessionCompactionRow } from '../../../../shared/agent-session/conversation-context/agent-session-compaction'
import { structuredAgentSessionCommandTurn } from '../../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type {
  AgentJournalStatusItem,
  AgentJournalTurnLifecycle
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionJournal } from '../../agent-session-journal/store/journal-store'
import {
  COMPACTION_AUDIT_SCOPE,
  compactionOperationId
} from './structured-agent-session-compaction-policy'

const IDLE_COMPACTION_CALLER = { callerKey: 'trusted-local:idle-compaction' }
const AUTO_COMPACTION_CALLER = { callerKey: 'trusted-local:compaction' }

export type StructuredCompactionRuntime = {
  ctx: () => StructuredAgentSessionMutationContext
  host: Pick<StructuredAgentSessionHost, 'conversationCommand' | 'observeJournalPublications'>
  releaseAfter: Map<string, 'sent' | 'running'>
  lastTriggerSource: Map<string, AgentSessionCompactionSource>
  operationIds: Map<string, { turnId: string; operationId: string }>
  completionWaiters: Map<string, () => void>
  cancel: (sessionId: string) => void
  cancelReportWait: (sessionId: string) => void
  cancelCompletionWait: (sessionId: string) => void
  scheduleCompactionRetry?: (sessionId: string, options: CompactionRequestOptions) => void
  clearCompactionRetry?: (sessionId: string) => void
  isDisposed: () => boolean
}

export type CompactionRequestOptions = {
  source: AgentSessionCompactionSource
  idle: boolean
  userSend: boolean
  turnId: string
  completedAt?: number
  startedAt?: number
  requestedAt?: number
  usedTokens?: number | null
  thresholdTokens?: number
  branch?: AgentSessionCompactionBranch
  dueAt?: number
  operationId?: string
}

/** One cached operation id per session and turn; a repeated CLI call reuses it even without a turn timestamp. */
export function structuredCompactionOperationId(
  runtime: {
    ctx: () => { now: () => number }
    operationIds: Map<string, { turnId: string; operationId: string }>
  },
  input: { sessionId: string; turnId: string; at?: number }
): string {
  const cached = runtime.operationIds.get(input.sessionId)
  if (cached?.turnId === input.turnId) {
    return cached.operationId
  }
  const operationId = compactionOperationId({
    sessionId: input.sessionId,
    turnId: input.turnId,
    ...(input.at !== undefined ? { at: input.at } : {}),
    now: runtime.ctx().now()
  })
  runtime.operationIds.set(input.sessionId, { turnId: input.turnId, operationId })
  return operationId
}

export async function sendStructuredAgentSessionCompaction(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  options: CompactionRequestOptions
): Promise<AgentSessionCompactionResult> {
  const context = runtime.ctx()
  const base: Pick<
    AgentSessionCompactionResult,
    'command' | 'source' | 'usedTokens' | 'branch' | 'dueAt'
  > = {
    command: 'compact',
    source: options.source,
    ...(options.usedTokens !== undefined ? { usedTokens: options.usedTokens } : {}),
    ...(options.branch !== undefined ? { branch: options.branch } : {}),
    ...(options.dueAt !== undefined ? { dueAt: options.dueAt } : {})
  }
  const operationId =
    options.operationId ??
    (options.source === 'idle-ttl'
      ? createStructuredAgentSessionOperationId(randomUUID, context.now())
      : structuredCompactionOperationId(runtime, {
          sessionId,
          turnId: options.turnId,
          ...(options.completedAt !== undefined
            ? { at: options.completedAt }
            : options.startedAt !== undefined
              ? { at: options.startedAt }
              : options.requestedAt !== undefined
                ? { at: options.requestedAt }
                : {})
        }))
  const auditInfo = (message: string, fields: Record<string, unknown>) =>
    context.deps.logger.info?.(message, { scope: COMPACTION_AUDIT_SCOPE, ...fields })
  const auditWarn = (message: string, fields: Record<string, unknown>) =>
    context.deps.logger.warn(message, { scope: COMPACTION_AUDIT_SCOPE, ...fields })
  const request = {
    envelope: {
      sessionId,
      clientOperationId: operationId,
      expectedRuntimeFence: structuredAgentSessionConversationFence(context.deps.store, sessionId),
      payloadFingerprint: computeAgentSessionPayloadFingerprint({
        method: 'agentSession.conversationCommand',
        sessionId,
        fields: agentSessionConversationCommandFields('compact')
      })
    },
    command: 'compact' as const,
    ...(options.idle ? { idle: true as const } : {}),
    ...(options.userSend ? { userSend: true as const } : {})
  }
  auditInfo('compaction requested', {
    sessionId,
    source: options.source,
    turnId: options.turnId,
    usedTokens: options.usedTokens ?? null,
    ...(options.thresholdTokens !== undefined ? { thresholdTokens: options.thresholdTokens } : {}),
    ...(options.branch !== undefined ? { branch: options.branch } : {}),
    ...(options.dueAt !== undefined ? { dueAt: options.dueAt } : {}),
    operationId
  })
  runtime.cancelReportWait(sessionId)
  runtime.cancelCompletionWait(sessionId)
  runtime.cancel(sessionId)
  // Before sending: the compaction may start running before the send returns.
  if (!context.sessions.get(sessionId)?.child) {
    runtime.releaseAfter.set(sessionId, 'sent')
  }
  runtime.lastTriggerSource.set(sessionId, options.source)
  const refusal = (message: string): AgentSessionCompactionResult => {
    runtime.releaseAfter.delete(sessionId)
    runtime.lastTriggerSource.delete(sessionId)
    auditWarn('compaction request refused', {
      sessionId,
      source: options.source,
      operationId,
      message
    })
    if (options.source !== 'cli') {
      runtime.scheduleCompactionRetry?.(sessionId, { ...options, operationId: undefined })
    }
    return {
      ...base,
      state: 'skipped',
      started: false,
      reason: 'refused',
      message,
      error: message
    }
  }
  try {
    const result = await runtime.host.conversationCommand(
      options.source === 'idle-ttl' ? IDLE_COMPACTION_CALLER : AUTO_COMPACTION_CALLER,
      request
    )
    if (!result.ok) {
      return refusal(result.refusal.message)
    }
    // A rejected submission answers completed with a refusal sentence; unknown means it may still run.
    if (result.value.state === 'completed' && result.value.error) {
      return refusal(result.value.error)
    }
    if (result.value.state !== 'completed') {
      const message = result.value.error ?? 'The compaction may not have run.'
      auditWarn('compaction request unconfirmed', {
        sessionId,
        source: options.source,
        operationId,
        state: result.value.state,
        error: message
      })
      watchCompactionCompletion(runtime, sessionId, operationId, options.source, options)
      return { ...base, state: result.value.state, started: true, error: message }
    }
    auditInfo('compaction request completed', {
      sessionId,
      source: options.source,
      operationId,
      state: result.value.state
    })
    watchCompactionCompletion(runtime, sessionId, operationId, options.source, options)
    return { ...base, state: result.value.state, started: true }
  } catch (error) {
    runtime.releaseAfter.delete(sessionId)
    runtime.lastTriggerSource.delete(sessionId)
    auditWarn('compaction request failed', {
      sessionId,
      source: options.source,
      operationId,
      error
    })
    const message = error instanceof Error ? error.message : String(error)
    return {
      ...base,
      state: 'unknown',
      started: false,
      reason: 'refused',
      message,
      error: message
    }
  }
}

/** A compaction row under the command turn proves success even when the result row named no boundary. */
async function commandTurnCompactionRow(
  journal: AgentSessionJournal,
  commandTurnItemId: string
): Promise<AgentJournalStatusItem | null> {
  let found: AgentJournalStatusItem | null = null
  await journal.reads.visitItems(
    { kinds: ['status'], outputs: 'preview' },
    (_itemId, _sequence, body, attribution) => {
      if (
        found === null &&
        attribution.turnScope?.kind === 'turn' &&
        attribution.turnScope.turnItemId === commandTurnItemId &&
        isAgentSessionCompactionRow(body)
      ) {
        found = body
      }
    }
  )
  return found
}

function compactionTriggerFields(options: CompactionRequestOptions): {
  branch?: AgentSessionCompactionBranch
  dueAt?: number
} {
  return {
    ...(options.branch !== undefined ? { branch: options.branch } : {}),
    ...(options.dueAt !== undefined ? { dueAt: options.dueAt } : {})
  }
}

function auditCompactionCompleted(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  source: AgentSessionCompactionSource,
  turnId: string,
  options: CompactionRequestOptions,
  usedTokensAfter: number | null
): void {
  runtime.ctx().deps.logger.info?.('compaction completed', {
    scope: COMPACTION_AUDIT_SCOPE,
    sessionId,
    source,
    turnId,
    ...compactionTriggerFields(options),
    usedTokensAfter
  })
}

function compactionRetrySkipReason(
  outcome: ReturnType<typeof readAgentJournalTurnOutcome>,
  failureKind: string | undefined
): 'cancelled' | 'unconfirmed' | null {
  if (outcome === 'cancellation') {
    return 'cancelled'
  }
  return failureKind === 'compactionUnconfirmed' ? 'unconfirmed' : null
}

/** A failure row may land after an in-flight inspection began, so read it again once the turn ended. */
async function auditCompactionFailure(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  source: AgentSessionCompactionSource,
  turnId: string,
  options: CompactionRequestOptions,
  journal: AgentSessionJournal,
  ids: { turnItemId: string; resultItemId: string },
  lifecycle: AgentJournalTurnLifecycle
): Promise<void> {
  runtime.lastTriggerSource.delete(sessionId)
  const existingRow = await commandTurnCompactionRow(journal, ids.turnItemId)
  if (existingRow) {
    auditCompactionCompleted(
      runtime,
      sessionId,
      source,
      turnId,
      options,
      existingRow.compaction?.tokensAfter ?? null
    )
    runtime.clearCompactionRetry?.(sessionId)
    return
  }
  const outcome = readAgentJournalTurnOutcome(lifecycle)
  const failureBody = (await journal.reads.itemBody(ids.resultItemId)) ?? undefined
  const failureKind = failureBody?.kind === 'status' ? failureBody.failure?.kind : undefined
  runtime.ctx().deps.logger.warn('compaction failed', {
    scope: COMPACTION_AUDIT_SCOPE,
    sessionId,
    source,
    turnId,
    ...compactionTriggerFields(options),
    outcome,
    ...(failureKind !== undefined ? { failure: failureKind } : {})
  })
  if (source === 'cli') {
    return
  }
  const skipReason = compactionRetrySkipReason(outcome, failureKind)
  if (skipReason !== null) {
    runtime.ctx().deps.logger.info?.('compaction retry skipped', {
      scope: COMPACTION_AUDIT_SCOPE,
      sessionId,
      source,
      turnId,
      reason: skipReason,
      ...compactionTriggerFields(options)
    })
    return
  }
  runtime.scheduleCompactionRetry?.(sessionId, { ...options, operationId: undefined })
}

/** The command turn's completion never reaches the turn-completion feed, so audit its row directly. */
function watchCompactionCompletion(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  operationId: string,
  source: AgentSessionCompactionSource,
  options: CompactionRequestOptions
): void {
  runtime.cancelCompletionWait(sessionId)
  const turn = structuredAgentSessionCommandTurn(operationId)
  const turnItemId = agentJournalItemKey(turn.identity)
  const resultItemId = agentJournalItemKey(turn.resultIdentity)
  let unsubscribe: () => void = () => {}
  let closed = false
  let evaluating = false
  let queued = false
  let latestJournal: AgentSessionJournal | undefined
  const close = () => {
    if (closed) {
      return
    }
    closed = true
    unsubscribe()
    if (runtime.completionWaiters.get(sessionId) === close) {
      runtime.completionWaiters.delete(sessionId)
    }
  }
  const inspect = async (journal: AgentSessionJournal) => {
    if (closed || runtime.isDisposed()) {
      return
    }
    latestJournal = journal
    if (evaluating) {
      queued = true
      return
    }
    evaluating = true
    try {
      const body = (await journal.reads.itemBody(resultItemId)) ?? undefined
      if (isAgentSessionCompactionRow(body)) {
        close()
        auditCompactionCompleted(
          runtime,
          sessionId,
          source,
          turn.turnId,
          options,
          body.compaction?.tokensAfter ?? null
        )
        runtime.lastTriggerSource.delete(sessionId)
        runtime.clearCompactionRetry?.(sessionId)
        return
      }
      const lifecycle = readAgentJournalTurn(
        (await journal.reads.itemBody(turnItemId)) ?? undefined
      )
      if (
        lifecycle?.state === 'completed' &&
        readAgentJournalTurnOutcome(lifecycle) !== 'success'
      ) {
        close()
        await auditCompactionFailure(
          runtime,
          sessionId,
          source,
          turn.turnId,
          options,
          journal,
          { turnItemId, resultItemId },
          lifecycle
        )
      }
    } catch (error) {
      runtime.ctx().deps.logger.warn('could not audit compaction completion', {
        scope: 'idle-compaction',
        sessionId,
        error
      })
    } finally {
      evaluating = false
      if (queued && !closed && latestJournal) {
        queued = false
        void inspect(latestJournal)
      }
    }
  }
  unsubscribe = runtime.host.observeJournalPublications(
    sessionId,
    (journal) => {
      void inspect(journal)
    },
    (journal) => {
      if (journal) {
        void inspect(journal)
      }
    }
  )
  runtime.completionWaiters.set(sessionId, close)
}
