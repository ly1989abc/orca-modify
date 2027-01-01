import { randomUUID } from 'node:crypto'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import type {
  AgentSessionCompactionBranch,
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '#shared/agent-session/conversation-context/agent-session-compaction-result'
import { createStructuredAgentSessionOperationId } from '#shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { isStructuredAgentSessionCommandTurnId } from '#shared/agent-session/view/structured-agent-session-command-turn-identity'
import {
  compactionRetryDelayMs,
  contextThresholdCompactionSettings
} from '../host/structured-agent-session-idle-compaction-settings'
import {
  COMPACTION_AUDIT_SCOPE,
  compactionOperationId,
  readStructuredAgentSessionCompactionSnapshot
} from './structured-agent-session-compaction-policy'
import {
  sendStructuredAgentSessionCompaction,
  structuredCompactionOperationId,
  type CompactionRequestOptions
} from './structured-agent-session-compaction-request'
import {
  auditCompactionSkip,
  compactionOperationAt,
  maybeCompactStructuredAgentSessionForContext,
  requestStructuredAgentSessionCompaction,
  type StructuredCompactionTriggerRuntime
} from './structured-agent-session-compaction-triggers'

export type StructuredIdleCompactionController = {
  dispose: () => void
  request: (input: { sessionId: string; idle?: boolean }) => Promise<AgentSessionCompactionResult>
}

type IdleCompactionTrigger = {
  branch: AgentSessionCompactionBranch
  dueAt: number
}

export type StructuredIdleCompactionRuntime = StructuredCompactionTriggerRuntime & {
  sendIdleCompaction: (
    sessionId: string,
    turnId: string,
    wanted: () => boolean,
    trigger: IdleCompactionTrigger
  ) => Promise<boolean>
  sendThresholdBackstop: (
    sessionId: string,
    turnId: string,
    dueAt: number,
    wanted: () => boolean
  ) => Promise<boolean>
  afterTurnCompleted: (sessionId: string, turnId: string) => void
  request: (input: { sessionId: string; idle?: boolean }) => Promise<AgentSessionCompactionResult>
  onClosed: (sessionId: string) => void
  dispose: () => void
  scheduleCompactionRetry: (sessionId: string, options: CompactionRequestOptions) => void
  clearCompactionRetry: (sessionId: string) => void
  cancelCompactionRetryTimer: (sessionId: string) => void
}

type StructuredIdleCompactionRuntimeOptions = {
  ctx: () => StructuredAgentSessionMutationContext
  host: StructuredAgentSessionHost
  releaseAfter: Map<string, 'sent' | 'running'>
  cancel: (sessionId: string) => void
  enabled: () => boolean
  conversation: (sessionId: string) => string | null
  isDisposed: () => boolean
}

const MAX_COMPACTION_RETRIES = 2

/** Owns the O6 state and decisions the upstream idle-compaction controller calls into. */
export function createStructuredIdleCompactionRuntime(
  options: StructuredIdleCompactionRuntimeOptions
): StructuredIdleCompactionRuntime {
  const { ctx, host, releaseAfter, cancel, enabled, conversation } = options
  const inFlight = new Set<string>()
  const reportWaiters = new Map<string, () => void>()
  const completionWaiters = new Map<string, () => void>()
  const operationIds = new Map<string, { turnId: string; operationId: string }>()
  const lastContextCompactionAt = new Map<string, number>()
  const lastContextCompactionTurn = new Map<string, string>()
  const lastTriggerSource = new Map<string, AgentSessionCompactionSource>()
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const retryAttempts = new Map<string, number>()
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
  const cancelCompactionRetryTimer = (sessionId: string) => {
    const timer = retryTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      retryTimers.delete(sessionId)
    }
  }
  const clearCompactionRetry = (sessionId: string) => {
    cancelCompactionRetryTimer(sessionId)
    retryAttempts.delete(sessionId)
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
    sendIdleCompaction: (sessionId, turnId, wanted, trigger) =>
      sendIdleCompaction(runtime, sessionId, turnId, wanted, trigger),
    sendThresholdBackstop: (sessionId, turnId, dueAt, wanted) =>
      sendThresholdBackstop(runtime, sessionId, turnId, dueAt, wanted),
    afterTurnCompleted: (sessionId, turnId) => afterTurnCompleted(runtime, sessionId, turnId),
    request: (input) => requestStructuredAgentSessionCompaction(runtime, input),
    scheduleCompactionRetry: (sessionId, retryOptions) => {
      if (retryOptions.source === 'cli' || !enabled() || runtime.isDisposed()) {
        return
      }
      const attempts = retryAttempts.get(sessionId) ?? 0
      if (attempts >= MAX_COMPACTION_RETRIES) {
        ctx().deps.logger.warn('compaction retries exhausted', {
          scope: COMPACTION_AUDIT_SCOPE,
          sessionId,
          source: retryOptions.source,
          turnId: retryOptions.turnId,
          attempts
        })
        return
      }
      cancelCompactionRetryTimer(sessionId)
      const delayMs = compactionRetryDelayMs(ctx().deps.idleCompaction, attempts)
      const armed = conversation(sessionId)
      retryAttempts.set(sessionId, attempts + 1)
      ctx().deps.logger.info?.('compaction retry scheduled', {
        scope: COMPACTION_AUDIT_SCOPE,
        sessionId,
        source: retryOptions.source,
        turnId: retryOptions.turnId,
        attempt: attempts + 1,
        delayMs,
        ...(retryOptions.branch !== undefined ? { branch: retryOptions.branch } : {}),
        ...(retryOptions.dueAt !== undefined ? { dueAt: retryOptions.dueAt } : {})
      })
      const fireRetry = async () => {
        retryTimers.delete(sessionId)
        if (!enabled() || runtime.isDisposed() || inFlight.has(sessionId)) {
          return
        }
        if (conversation(sessionId) !== armed) {
          return
        }
        inFlight.add(sessionId)
        try {
          const snapshot = await readStructuredAgentSessionCompactionSnapshot(ctx(), sessionId, {
            requireAutoCompact: true,
            allowActionablePrompt: retryOptions.branch === 'threshold-backstop'
          })
          const currentTurnId = snapshot.turnId
          const turnMatches =
            currentTurnId === retryOptions.turnId ||
            (currentTurnId !== null && isStructuredAgentSessionCommandTurnId(currentTurnId))
          if (!snapshot.idle || !turnMatches || !enabled() || runtime.isDisposed()) {
            return
          }
          if (conversation(sessionId) !== armed) {
            return
          }
          const operationId = await retryOperationId(runtime, sessionId, retryOptions)
          await sendStructuredAgentSessionCompaction(runtime, sessionId, {
            source: retryOptions.source,
            idle: retryOptions.idle,
            userSend: false,
            turnId: retryOptions.turnId,
            ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
            ...(snapshot.startedAt !== undefined ? { startedAt: snapshot.startedAt } : {}),
            ...(snapshot.requestedAt !== undefined ? { requestedAt: snapshot.requestedAt } : {}),
            usedTokens: snapshot.usedTokens ?? retryOptions.usedTokens,
            ...(retryOptions.thresholdTokens !== undefined
              ? { thresholdTokens: retryOptions.thresholdTokens }
              : {}),
            ...(retryOptions.branch !== undefined ? { branch: retryOptions.branch } : {}),
            ...(retryOptions.dueAt !== undefined ? { dueAt: retryOptions.dueAt } : {}),
            operationId
          })
        } catch (error) {
          warn(runtime, 'compaction retry failed', sessionId, error)
        } finally {
          inFlight.delete(sessionId)
        }
      }
      const timer = setTimeout(() => void fireRetry(), delayMs)
      timer.unref?.()
      retryTimers.set(sessionId, timer)
    },
    clearCompactionRetry,
    cancelCompactionRetryTimer,
    onClosed: (sessionId) => {
      cancelReportWait(sessionId)
      cancelCompletionWait(sessionId)
      clearCompactionRetry(sessionId)
      inFlight.delete(sessionId)
      lastContextCompactionAt.delete(sessionId)
      lastContextCompactionTurn.delete(sessionId)
      lastTriggerSource.delete(sessionId)
      operationIds.delete(sessionId)
    },
    dispose: () => {
      retryTimers.forEach((timer) => clearTimeout(timer))
      retryTimers.clear()
      retryAttempts.clear()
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

/** Deterministic per turn; only a previous failed attempt under that id earns a fresh one. */
async function retryOperationId(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  options: CompactionRequestOptions
): Promise<string> {
  const at = options.completedAt ?? options.startedAt ?? options.requestedAt
  const deterministic = compactionOperationId({
    sessionId,
    turnId: options.turnId,
    ...(at !== undefined ? { at } : {}),
    now: runtime.ctx().now()
  })
  const { journal } = await runtime.ctx().conversation(sessionId)
  const existing = await journal.reads.submission(deterministic)
  return existing === undefined
    ? deterministic
    : createStructuredAgentSessionOperationId(randomUUID, runtime.ctx().now())
}

async function sendIdleCompaction(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string,
  wanted: () => boolean,
  trigger: IdleCompactionTrigger
): Promise<boolean> {
  if (!wanted() || !runtime.enabled() || runtime.isDisposed()) {
    return false
  }
  const now = runtime.ctx().now()
  const lastAttemptAt = runtime.lastContextCompactionAt.get(sessionId)
  const minIntervalMs = runtime.contextThresholdMinIntervalMs()
  if (lastAttemptAt !== undefined && now - lastAttemptAt < minIntervalMs) {
    auditCompactionSkip(runtime, sessionId, turnId, 'cooldown', {
      source: 'idle-ttl',
      branch: trigger.branch,
      dueAt: trigger.dueAt
    })
    return false
  }
  const snapshot = await readStructuredAgentSessionCompactionSnapshot(runtime.ctx(), sessionId, {
    expectedTurnId: turnId,
    requireAutoCompact: true
  })
  if (!snapshot.idle || !wanted()) {
    if (!snapshot.idle) {
      auditCompactionSkip(runtime, sessionId, turnId, snapshot.reason ?? 'turnActive', {
        source: 'idle-ttl',
        branch: trigger.branch,
        dueAt: trigger.dueAt
      })
    }
    return false
  }
  runtime.lastContextCompactionTurn.set(sessionId, turnId)
  runtime.lastContextCompactionAt.set(sessionId, now)
  const result = await sendStructuredAgentSessionCompaction(runtime, sessionId, {
    source: 'idle-ttl',
    idle: true,
    userSend: false,
    turnId,
    ...(snapshot.completedAt !== undefined ? { completedAt: snapshot.completedAt } : {}),
    ...(snapshot.startedAt !== undefined ? { startedAt: snapshot.startedAt } : {}),
    ...(snapshot.requestedAt !== undefined ? { requestedAt: snapshot.requestedAt } : {}),
    usedTokens: snapshot.usedTokens,
    branch: trigger.branch,
    dueAt: trigger.dueAt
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

async function sendThresholdBackstop(
  runtime: StructuredCompactionTriggerRuntime,
  sessionId: string,
  turnId: string,
  dueAt: number,
  wanted: () => boolean
): Promise<boolean> {
  if (!runtime.enabled() || runtime.isDisposed() || !wanted()) {
    return false
  }
  const now = runtime.ctx().now()
  const lastAttemptAt = runtime.lastContextCompactionAt.get(sessionId)
  const minIntervalMs = runtime.contextThresholdMinIntervalMs()
  if (lastAttemptAt !== undefined && now - lastAttemptAt < minIntervalMs) {
    auditCompactionSkip(runtime, sessionId, turnId, 'cooldown', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  if (runtime.lastContextCompactionTurn.get(sessionId) === turnId) {
    auditCompactionSkip(runtime, sessionId, turnId, 'alreadyCompacted', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  const snapshot = await readStructuredAgentSessionCompactionSnapshot(runtime.ctx(), sessionId, {
    expectedTurnId: turnId,
    requireAutoCompact: true,
    allowActionablePrompt: true
  })
  if (!snapshot.idle || !wanted()) {
    auditCompactionSkip(runtime, sessionId, turnId, snapshot.reason ?? 'turnActive', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  if (snapshot.commandTurn) {
    return false
  }
  if (snapshot.usedKind !== 'report') {
    auditCompactionSkip(runtime, sessionId, turnId, 'awaitingReport', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  if (snapshot.autoCompactAtTokens === null || !(snapshot.autoCompactAtTokens > 0)) {
    auditCompactionSkip(runtime, sessionId, turnId, 'autoCompactOff', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  const thresholdTokens = snapshot.autoCompactAtTokens
  const usedTokens = snapshot.usedTokens
  if (usedTokens === null || usedTokens < thresholdTokens) {
    auditCompactionSkip(runtime, sessionId, turnId, 'belowThreshold', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
  }
  const at = compactionOperationAt(snapshot)
  const operationId = structuredCompactionOperationId(runtime, {
    sessionId,
    turnId,
    ...(at !== undefined ? { at } : {})
  })
  const { journal } = await runtime.ctx().conversation(sessionId)
  if (await journal.reads.submission(operationId)) {
    auditCompactionSkip(runtime, sessionId, turnId, 'alreadyCompacted', {
      source: 'context-threshold',
      branch: 'threshold-backstop',
      dueAt
    })
    return false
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
    usedTokens,
    thresholdTokens,
    branch: 'threshold-backstop',
    dueAt,
    operationId
  })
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
