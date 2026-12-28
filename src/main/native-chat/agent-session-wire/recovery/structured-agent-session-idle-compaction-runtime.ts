import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import type {
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import { isStructuredAgentSessionCommandTurnId } from '../../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import { contextThresholdCompactionSettings } from '../host/structured-agent-session-idle-compaction-settings'
import { readStructuredAgentSessionCompactionSnapshot } from './structured-agent-session-compaction-policy'
import { sendStructuredAgentSessionCompaction } from './structured-agent-session-compaction-request'
import {
  maybeCompactStructuredAgentSessionForContext,
  requestStructuredAgentSessionCompaction,
  type StructuredCompactionTriggerRuntime
} from './structured-agent-session-compaction-triggers'

export type StructuredIdleCompactionController = {
  dispose: () => void
  request: (input: { sessionId: string; idle?: boolean }) => Promise<AgentSessionCompactionResult>
}

type StructuredIdleCompactionRuntime = StructuredCompactionTriggerRuntime & {
  sendIdleCompaction: (sessionId: string, turnId: string, wanted: () => boolean) => Promise<boolean>
  afterTurnCompleted: (sessionId: string, turnId: string) => void
  request: (input: { sessionId: string; idle?: boolean }) => Promise<AgentSessionCompactionResult>
  onClosed: (sessionId: string) => void
  dispose: () => void
}

type StructuredIdleCompactionRuntimeOptions = {
  ctx: () => StructuredAgentSessionMutationContext
  host: StructuredAgentSessionHost
  releaseAfter: Map<string, 'sent' | 'running'>
  cancel: (sessionId: string) => void
  enabled: () => boolean
  isDisposed: () => boolean
}

/** Owns the O6 state and decisions the upstream idle-compaction controller calls into. */
export function createStructuredIdleCompactionRuntime(
  options: StructuredIdleCompactionRuntimeOptions
): StructuredIdleCompactionRuntime {
  const { ctx, host, releaseAfter, cancel, enabled } = options
  const inFlight = new Set<string>()
  const reportWaiters = new Map<string, () => void>()
  const completionWaiters = new Map<string, () => void>()
  const operationIds = new Map<string, { turnId: string; operationId: string }>()
  const lastContextCompactionAt = new Map<string, number>()
  const lastContextCompactionTurn = new Map<string, string>()
  const lastTriggerSource = new Map<string, AgentSessionCompactionSource>()
  const cancelReportWait = (sessionId: string) => {
    const close = reportWaiters.get(sessionId)
    if (close) {
      reportWaiters.delete(sessionId)
      close()
    }
  }
  const cancelCompletionWait = (sessionId: string) => {
    const close = completionWaiters.get(sessionId)
    if (close) {
      completionWaiters.delete(sessionId)
      close()
    }
  }
  const contextThresholdTokens = () =>
    contextThresholdCompactionSettings(ctx().deps.idleCompaction).thresholdTokens
  const contextThresholdMinIntervalMs = () =>
    contextThresholdCompactionSettings(ctx().deps.idleCompaction).minIntervalMs
  const runtime: StructuredIdleCompactionRuntime = {
    ctx,
    host,
    releaseAfter,
    inFlight,
    reportWaiters,
    completionWaiters,
    operationIds,
    lastContextCompactionAt,
    lastContextCompactionTurn,
    lastTriggerSource,
    cancel,
    cancelReportWait,
    cancelCompletionWait,
    enabled,
    contextThresholdTokens,
    contextThresholdMinIntervalMs,
    isDisposed: options.isDisposed,
    sendIdleCompaction: (sessionId, turnId, wanted) =>
      sendIdleCompaction(runtime, sessionId, turnId, wanted),
    afterTurnCompleted: (sessionId, turnId) => afterTurnCompleted(runtime, sessionId, turnId),
    request: (input) => requestStructuredAgentSessionCompaction(runtime, input),
    onClosed: (sessionId) => {
      cancelReportWait(sessionId)
      cancelCompletionWait(sessionId)
      inFlight.delete(sessionId)
      lastContextCompactionAt.delete(sessionId)
      lastContextCompactionTurn.delete(sessionId)
      lastTriggerSource.delete(sessionId)
      operationIds.delete(sessionId)
    },
    dispose: () => {
      inFlight.clear()
      reportWaiters.clear()
      completionWaiters.clear()
      operationIds.clear()
      lastContextCompactionAt.clear()
      lastContextCompactionTurn.clear()
      lastTriggerSource.clear()
    }
  }
  return runtime
}

function warn(
  runtime: StructuredCompactionTriggerRuntime,
  message: string,
  sessionId: string,
  error: unknown
): void {
  runtime.ctx().deps.logger.warn(message, { scope: 'idle-compaction', sessionId, error })
}

async function sendIdleCompaction(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string,
  wanted: () => boolean
): Promise<boolean> {
  if (!wanted()) {
    return false
  }
  const snapshot = await readStructuredAgentSessionCompactionSnapshot(runtime.ctx(), sessionId, {
    expectedTurnId: turnId,
    requireAutoCompact: true
  })
  if (!snapshot.idle || !wanted()) {
    return false
  }
  const result = await sendStructuredAgentSessionCompaction(runtime, sessionId, {
    source: 'idle-ttl',
    idle: true,
    userSend: false,
    turnId,
    ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
    ...(snapshot.startedAt !== undefined ? { startedAt: snapshot.startedAt } : {}),
    ...(snapshot.requestedAt !== undefined ? { requestedAt: snapshot.requestedAt } : {}),
    usedTokens: snapshot.usedTokens
  })
  // An unconfirmed handover may still run; only a refusal means nothing was sent.
  if (result.state === 'skipped') {
    warn(
      runtime,
      'idle compaction was not sent',
      sessionId,
      new Error(result.error ?? result.message ?? 'idle compaction was not started')
    )
  }
  return true
}

function afterTurnCompleted(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string
): void {
  if (isStructuredAgentSessionCommandTurnId(turnId)) {
    return
  }
  void maybeCompactStructuredAgentSessionForContext(runtime, sessionId, turnId).catch(
    (error: unknown) => warn(runtime, 'context-threshold compaction check failed', sessionId, error)
  )
}
