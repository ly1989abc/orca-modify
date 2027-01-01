import type {
  AgentSessionCompactionResult,
  AgentSessionCompactionSkipReason
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import type { AgentSessionJournal } from '../../agent-session-journal/store/journal-store'
import {
  COMPACTION_AUDIT_SCOPE,
  compactionSkipMessage,
  contextThresholdCompactionDue,
  readStructuredAgentSessionCompactionSnapshot,
  type StructuredCompactionSnapshot
} from './structured-agent-session-compaction-policy'
import {
  sendStructuredAgentSessionCompaction,
  structuredCompactionOperationId,
  type StructuredCompactionRuntime
} from './structured-agent-session-compaction-request'

export type StructuredCompactionTriggerRuntime = StructuredCompactionRuntime & {
  inFlight: Set<string>
  reportWaiters: Map<string, () => void>
  lastContextCompactionAt: Map<string, number>
  lastContextCompactionTurn: Map<string, string>
  enabled: () => boolean
  contextThresholdTokens: () => number
  contextThresholdMinIntervalMs: () => number
}

export function compactionOperationAt(snapshot: StructuredCompactionSnapshot): number | undefined {
  return snapshot.completedAt ?? snapshot.startedAt ?? snapshot.requestedAt
}

export function auditCompactionSkip(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string,
  reason: string,
  meta: { source?: string; branch?: string; dueAt?: number } = {}
): void {
  runtime.ctx().deps.logger.info?.('compaction skipped', {
    scope: COMPACTION_AUDIT_SCOPE,
    source: meta.source ?? 'context-threshold',
    sessionId,
    turnId,
    reason,
    ...(meta.branch !== undefined ? { branch: meta.branch } : {}),
    ...(meta.dueAt !== undefined ? { dueAt: meta.dueAt } : {})
  })
}

export function waitForStructuredAgentSessionCompactionReport(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string,
  onReport: () => Promise<void> | void,
  meta: { branch?: string } = {}
): void {
  runtime.cancelReportWait(sessionId)
  let unsubscribe: () => void = () => {}
  let closed = false
  let evaluating = false
  const close = () => {
    if (closed) {
      return
    }
    closed = true
    unsubscribe()
    if (runtime.reportWaiters.get(sessionId) === close) {
      runtime.reportWaiters.delete(sessionId)
    }
  }
  const inspect = async (journal: AgentSessionJournal) => {
    if (closed || evaluating) {
      return
    }
    evaluating = true
    try {
      const turn = await journal.reads.newestTurn()
      if (closed) {
        return
      }
      if (!turn || turn.turnId !== turnId) {
        close()
        return
      }
      if (turn.contextUsage?.used?.kind !== 'report') {
        return
      }
      close()
      await onReport()
    } catch (error) {
      runtime.ctx().deps.logger.warn('compaction report check failed', {
        scope: COMPACTION_AUDIT_SCOPE,
        sessionId,
        error
      })
    } finally {
      evaluating = false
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
  runtime.reportWaiters.set(sessionId, close)
  runtime.ctx().deps.logger.info?.('compaction deferred', {
    scope: COMPACTION_AUDIT_SCOPE,
    source: 'context-threshold',
    sessionId,
    turnId,
    reason: 'awaitingReport',
    ...(meta.branch !== undefined ? { branch: meta.branch } : {})
  })
}

export async function maybeCompactStructuredAgentSessionForContext(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string
): Promise<void> {
  if (!runtime.enabled() || runtime.isDisposed()) {
    return
  }
  const thresholdTokens = runtime.contextThresholdTokens()
  if (!(thresholdTokens > 0)) {
    return
  }
  if (
    runtime.inFlight.has(sessionId) ||
    runtime.lastContextCompactionTurn.get(sessionId) === turnId
  ) {
    return
  }
  const now = runtime.ctx().now()
  const lastAttemptAt = runtime.lastContextCompactionAt.get(sessionId)
  const minIntervalMs = runtime.contextThresholdMinIntervalMs()
  if (lastAttemptAt !== undefined && now - lastAttemptAt < minIntervalMs) {
    auditCompactionSkip(runtime, sessionId, turnId, 'cooldown')
    return
  }
  runtime.cancelReportWait(sessionId)
  runtime.inFlight.add(sessionId)
  try {
    const snapshot = await readStructuredAgentSessionCompactionSnapshot(runtime.ctx(), sessionId, {
      expectedTurnId: turnId,
      requireAutoCompact: true
    })
    if (!snapshot.idle || !snapshot.turnId) {
      auditCompactionSkip(runtime, sessionId, turnId, snapshot.reason ?? 'turnActive')
      return
    }
    if (snapshot.commandTurn) {
      return
    }
    // Only a `/context` report proves the provider's auto-compact state; estimates wait for it.
    if (snapshot.usedKind !== 'report') {
      waitForStructuredAgentSessionCompactionReport(runtime, sessionId, turnId, () =>
        maybeCompactStructuredAgentSessionForContext(runtime, sessionId, turnId)
      )
      return
    }
    const decision = contextThresholdCompactionDue({
      usedTokens: snapshot.usedTokens,
      thresholdTokens,
      now,
      ...(lastAttemptAt !== undefined ? { lastAttemptAt } : {}),
      minIntervalMs
    })
    if (!decision.due) {
      auditCompactionSkip(runtime, sessionId, turnId, decision.reason)
      return
    }
    if (!runtime.enabled() || runtime.isDisposed()) {
      return
    }
    const at = compactionOperationAt(snapshot)
    const operationId = structuredCompactionOperationId(runtime, {
      sessionId,
      turnId,
      ...(at !== undefined ? { at } : {})
    })
    const { journal } = await runtime.ctx().conversation(sessionId)
    if (await journal.reads.submission(operationId)) {
      auditCompactionSkip(runtime, sessionId, turnId, 'alreadyCompacted')
      return
    }
    runtime.lastContextCompactionTurn.set(sessionId, turnId)
    runtime.lastContextCompactionAt.set(sessionId, now)
    await sendStructuredAgentSessionCompaction(runtime, sessionId, {
      source: 'context-threshold',
      idle: true,
      userSend: false,
      turnId,
      ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
      ...(snapshot.startedAt !== undefined ? { startedAt: snapshot.startedAt } : {}),
      ...(snapshot.requestedAt !== undefined ? { requestedAt: snapshot.requestedAt } : {}),
      usedTokens: snapshot.usedTokens,
      thresholdTokens,
      operationId
    })
  } finally {
    runtime.inFlight.delete(sessionId)
  }
}

function skippedResult(
  base: Pick<AgentSessionCompactionResult, 'command' | 'source'>,
  reason: AgentSessionCompactionSkipReason,
  extra: Partial<AgentSessionCompactionResult> = {}
): AgentSessionCompactionResult {
  return {
    ...base,
    state: 'skipped',
    started: false,
    reason,
    message: compactionSkipMessage(reason),
    ...extra
  }
}

export async function requestStructuredAgentSessionCompaction(
  runtime: StructuredCompactionTriggerRuntime,
  input: { sessionId: string; idle?: boolean }
): Promise<AgentSessionCompactionResult> {
  const base = { command: 'compact' as const, source: 'cli' as const }
  if (runtime.isDisposed()) {
    return skippedResult(base, 'disabled')
  }
  runtime.cancelReportWait(input.sessionId)
  if (runtime.inFlight.has(input.sessionId)) {
    return skippedResult(base, 'inFlight', { alreadyCompacted: true })
  }
  runtime.inFlight.add(input.sessionId)
  try {
    const now = runtime.ctx().now()
    const snapshot = await readStructuredAgentSessionCompactionSnapshot(
      runtime.ctx(),
      input.sessionId,
      { requireAutoCompact: false }
    )
    if (
      snapshot.commandTurn &&
      snapshot.turnState === 'completed' &&
      snapshot.turnOutcome === 'success'
    ) {
      return skippedResult(base, 'alreadyCompacted', { alreadyCompacted: true })
    }
    if (!snapshot.idle || !snapshot.turnId) {
      const reason = snapshot.reason ?? 'turnActive'
      return skippedResult(base, reason, { usedTokens: snapshot.usedTokens })
    }
    const at = compactionOperationAt(snapshot)
    const operationId = structuredCompactionOperationId(runtime, {
      sessionId: input.sessionId,
      turnId: snapshot.turnId,
      ...(at !== undefined ? { at } : {})
    })
    const { journal } = await runtime.ctx().conversation(input.sessionId)
    const existing = await journal.reads.submission(operationId)
    if (existing) {
      if (existing.dispatchState === 'rejected') {
        const message = existing.reason ?? compactionSkipMessage('previousFailed')
        return skippedResult(base, 'previousFailed', { message, error: message })
      }
      return skippedResult(base, 'alreadyCompacted', { alreadyCompacted: true })
    }
    const result = await sendStructuredAgentSessionCompaction(runtime, input.sessionId, {
      source: 'cli',
      idle: input.idle === true,
      userSend: true,
      turnId: snapshot.turnId,
      ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
      ...(snapshot.startedAt !== undefined ? { startedAt: snapshot.startedAt } : {}),
      ...(snapshot.requestedAt !== undefined ? { requestedAt: snapshot.requestedAt } : {}),
      usedTokens: snapshot.usedTokens,
      operationId
    })
    if (result.started) {
      runtime.lastContextCompactionTurn.set(input.sessionId, snapshot.turnId)
      runtime.lastContextCompactionAt.set(input.sessionId, now)
    }
    return result
  } finally {
    runtime.inFlight.delete(input.sessionId)
  }
}
