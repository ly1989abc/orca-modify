import type {
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import {
  compactionOperationId,
  compactionSkipMessage,
  contextThresholdCompactionDue,
  readStructuredAgentSessionCompactionSnapshot
} from './structured-agent-session-compaction-policy'
import {
  sendStructuredAgentSessionCompaction,
  type StructuredCompactionRuntime
} from './structured-agent-session-compaction-request'

export type StructuredCompactionTriggerRuntime = StructuredCompactionRuntime & {
  inFlight: Set<string>
  lastContextCompactionAt: Map<string, number>
  lastContextCompactionTurn: Map<string, string>
  lastTriggerSource: Map<string, AgentSessionCompactionSource>
  cancel: (sessionId: string) => void
  enabled: () => boolean
  contextThresholdTokens: () => number
  contextThresholdMinIntervalMs: () => number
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
    return
  }
  const snapshot = await readStructuredAgentSessionCompactionSnapshot(runtime.ctx(), sessionId, {
    expectedTurnId: turnId,
    requireAutoCompact: true
  })
  if (!snapshot.idle || snapshot.commandTurn || !snapshot.turnId) {
    return
  }
  const decision = contextThresholdCompactionDue({
    usedTokens: snapshot.usedTokens,
    thresholdTokens,
    now,
    ...(lastAttemptAt !== undefined ? { lastAttemptAt } : {}),
    minIntervalMs
  })
  if (!decision.due || !runtime.enabled() || runtime.isDisposed()) {
    return
  }
  const operationId = compactionOperationId({
    sessionId,
    turnId,
    ...(snapshot.completedAt !== undefined ? { at: snapshot.completedAt } : {}),
    now
  })
  const { journal } = await runtime.ctx().conversation(sessionId)
  if (await journal.reads.submission(operationId)) {
    return
  }
  runtime.inFlight.add(sessionId)
  runtime.lastContextCompactionTurn.set(sessionId, turnId)
  runtime.lastContextCompactionAt.set(sessionId, now)
  runtime.cancel(sessionId)
  try {
    await sendStructuredAgentSessionCompaction(runtime, sessionId, {
      source: 'context-threshold',
      idle: true,
      userSend: false,
      turnId,
      ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
      usedTokens: snapshot.usedTokens,
      thresholdTokens,
      operationId
    })
  } finally {
    runtime.inFlight.delete(sessionId)
  }
}

export async function requestStructuredAgentSessionCompaction(
  runtime: StructuredCompactionTriggerRuntime,
  input: { sessionId: string; idle?: boolean }
): Promise<AgentSessionCompactionResult> {
  const base = { command: 'compact' as const, source: 'cli' as const }
  if (runtime.isDisposed()) {
    return { ...base, state: 'skipped', started: false, reason: 'disabled' }
  }
  const now = runtime.ctx().now()
  const snapshot = await readStructuredAgentSessionCompactionSnapshot(
    runtime.ctx(),
    input.sessionId,
    { requireAutoCompact: false }
  )
  if (snapshot.commandTurn) {
    return {
      ...base,
      state: 'skipped',
      started: false,
      alreadyCompacted: true,
      reason: 'alreadyCompacted',
      message: compactionSkipMessage('alreadyCompacted')
    }
  }
  if (!snapshot.idle || !snapshot.turnId) {
    const reason = snapshot.reason ?? 'turnActive'
    return {
      ...base,
      state: 'skipped',
      started: false,
      reason,
      message: compactionSkipMessage(reason),
      ...(snapshot.usedTokens !== null ? { usedTokens: snapshot.usedTokens } : {})
    }
  }
  if (runtime.inFlight.has(input.sessionId)) {
    return {
      ...base,
      state: 'skipped',
      started: false,
      alreadyCompacted: true,
      reason: 'inFlight',
      message: compactionSkipMessage('inFlight')
    }
  }
  const operationId = compactionOperationId({
    sessionId: input.sessionId,
    turnId: snapshot.turnId,
    ...(snapshot.completedAt !== undefined ? { at: snapshot.completedAt } : {}),
    now
  })
  const { journal } = await runtime.ctx().conversation(input.sessionId)
  const existing = await journal.reads.submission(operationId)
  if (existing) {
    if (existing.dispatchState === 'rejected') {
      const message = existing.reason ?? compactionSkipMessage('previousFailed')
      return {
        ...base,
        state: 'skipped',
        started: false,
        reason: 'previousFailed',
        message,
        error: message
      }
    }
    return {
      ...base,
      state: 'skipped',
      started: false,
      alreadyCompacted: true,
      reason: 'alreadyCompacted',
      message: compactionSkipMessage('alreadyCompacted')
    }
  }
  runtime.inFlight.add(input.sessionId)
  try {
    const result = await sendStructuredAgentSessionCompaction(runtime, input.sessionId, {
      source: 'cli',
      idle: input.idle === true,
      userSend: true,
      turnId: snapshot.turnId,
      ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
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
