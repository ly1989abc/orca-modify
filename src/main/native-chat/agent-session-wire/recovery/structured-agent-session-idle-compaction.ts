// Compact a long idle chat before its prompt cache expires, as Claude Code does in a terminal:
// one-hour caches only, from 200k tokens, at 90% of the cache's life. A second trigger compacts an
// idle chat once its measured context reaches a token threshold, at most once per cooldown.

import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import type {
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import { agentSessionProviderHandleChainHead } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { isStructuredAgentSessionCommandTurnId } from '../../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
  readStructuredAgentSessionCompactionSnapshot
} from './structured-agent-session-compaction-policy'
import { sendStructuredAgentSessionCompaction } from './structured-agent-session-compaction-request'
import {
  maybeCompactStructuredAgentSessionForContext,
  requestStructuredAgentSessionCompaction,
  type StructuredCompactionTriggerRuntime
} from './structured-agent-session-compaction-triggers'

const ONE_HOUR_MS = 60 * 60_000
// A timer that wakes late (after sleep) must still leave time to resume a stopped agent.
const LATEST_START_BEFORE_EXPIRY_MS = 2 * 60_000

/** The main thread's prompt cache as its last request left it; it lives from `requestedAt`. */
export type AgentSessionPromptCacheClock = {
  requestedAt: number
  ttlMs: number
  contextTokens: number
}

export function idleCompactionDue(
  clock: AgentSessionPromptCacheClock | null
): { dueAt: number; expiresAt: number } | null {
  if (!clock || clock.ttlMs !== ONE_HOUR_MS || clock.contextTokens < 200_000) {
    return null
  }
  return {
    dueAt: clock.requestedAt + clock.ttlMs * 0.9,
    expiresAt: clock.requestedAt + clock.ttlMs
  }
}

/** Reads the host lazily: it starts while the host is still being built. */
export function startStructuredAgentSessionIdleCompaction(
  hostContext: () => StructuredAgentSessionMutationContext,
  host: StructuredAgentSessionHost
): {
  dispose: () => void
  request: (input: { sessionId: string; idle?: boolean }) => Promise<AgentSessionCompactionResult>
} {
  let built: StructuredAgentSessionMutationContext | undefined
  const ctx = () => (built ??= hostContext())
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // Agents started only to compact: let go once that compaction has run.
  const releaseAfter = new Map<string, 'sent' | 'running'>()
  const inFlight = new Set<string>()
  const reportWaiters = new Map<string, () => void>()
  const completionWaiters = new Map<string, () => void>()
  const operationIds = new Map<string, { turnId: string; operationId: string }>()
  const lastContextCompactionAt = new Map<string, number>()
  const lastContextCompactionTurn = new Map<string, string>()
  const lastTriggerSource = new Map<string, AgentSessionCompactionSource>()
  let disposed = false
  const enabled = () => !disposed && ctx().deps.idleCompaction?.enabled() === true
  const contextThresholdTokens = () =>
    ctx().deps.idleCompaction?.contextThresholdTokens?.() ??
    DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
  const contextThresholdMinIntervalMs = () =>
    ctx().deps.idleCompaction?.contextThresholdMinIntervalMs?.() ??
    CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
  const tooLate = (expiresAt: number) => ctx().now() > expiresAt - LATEST_START_BEFORE_EXPIRY_MS
  const warn = (message: string, sessionId: string, error: unknown) =>
    ctx().deps.logger.warn(message, { scope: 'idle-compaction', sessionId, error })
  const cancel = (sessionId: string) => {
    clearTimeout(timers.get(sessionId))
    timers.delete(sessionId)
  }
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
  // A cache is per model and provider session; a cleared or switched chat has nothing to compact.
  const conversation = (sessionId: string) => {
    const record = ctx().deps.store.getRecord(sessionId)
    return record
      ? JSON.stringify([
          record.provider,
          record.options,
          agentSessionProviderHandleChainHead(record.providerHandleChain)?.handle.nativeId,
          record.providerContextBoundary?.operationId
        ])
      : null
  }
  const runtime: StructuredCompactionTriggerRuntime = {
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
    isDisposed: () => disposed
  }

  const arm = (sessionId: string, turnId: string) => {
    const due = enabled()
      ? idleCompactionDue(ctx().deps.adapter.promptCacheClock?.(sessionId) ?? null)
      : null
    if (!due || tooLate(due.expiresAt)) {
      return
    }
    const armed = conversation(sessionId)
    const wanted = () => enabled() && !tooLate(due.expiresAt) && conversation(sessionId) === armed
    const fire = async () => {
      timers.delete(sessionId)
      if (inFlight.has(sessionId)) {
        return
      }
      inFlight.add(sessionId)
      try {
        // Ask again after the reads: the chat, the setting or the host may have moved meanwhile.
        if (!wanted()) {
          return
        }
        const snapshot = await readStructuredAgentSessionCompactionSnapshot(ctx(), sessionId, {
          expectedTurnId: turnId,
          requireAutoCompact: true
        })
        if (!snapshot.idle || !wanted()) {
          return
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
            'idle compaction was not sent',
            sessionId,
            new Error(result.error ?? result.message ?? 'idle compaction was not started')
          )
        }
      } catch (error) {
        releaseAfter.delete(sessionId)
        warn('idle compaction was not sent', sessionId, error)
      } finally {
        inFlight.delete(sessionId)
      }
    }
    const timer = setTimeout(() => void fire(), Math.max(0, due.dueAt - ctx().now()))
    timer.unref?.()
    timers.set(sessionId, timer)
  }

  const unsubscribe = host.subscribeTurnCompletions({
    id: 'host-idle-compaction',
    emit: (event) => {
      if (event.type !== 'completion') {
        return
      }
      const { sessionId, turnId, outcome, awaitingUser } = event.completion
      cancel(sessionId)
      cancelReportWait(sessionId)
      const commandTurn = isStructuredAgentSessionCommandTurnId(turnId)
      if (outcome === 'success' && !awaitingUser) {
        arm(sessionId, turnId)
        if (!commandTurn) {
          void maybeCompactStructuredAgentSessionForContext(runtime, sessionId, turnId).catch(
            (error: unknown) => warn('context-threshold compaction check failed', sessionId, error)
          )
        }
      }
    },
    onObserved: (sessionId, running) => {
      if (running) {
        cancel(sessionId)
      }
      const state = releaseAfter.get(sessionId)
      if (state === 'sent' && running) {
        releaseAfter.set(sessionId, 'running')
      } else if (state === 'running' && !running) {
        releaseAfter.delete(sessionId)
        void host
          .releaseIdleSession(sessionId)
          .catch((error: unknown) =>
            warn('idle compaction could not release the agent', sessionId, error)
          )
      }
    },
    // Idle stop closes chats too, so a close keeps the timer; there is nothing left to release.
    onClosed: (sessionId) => {
      releaseAfter.delete(sessionId)
      cancelReportWait(sessionId)
      cancelCompletionWait(sessionId)
      inFlight.delete(sessionId)
      lastContextCompactionAt.delete(sessionId)
      lastContextCompactionTurn.delete(sessionId)
      lastTriggerSource.delete(sessionId)
      operationIds.delete(sessionId)
    }
  })
  return {
    request: (input) => requestStructuredAgentSessionCompaction(runtime, input),
    dispose: () => {
      disposed = true
      unsubscribe()
      timers.forEach((timer) => clearTimeout(timer))
      timers.clear()
      releaseAfter.clear()
      inFlight.clear()
      reportWaiters.clear()
      completionWaiters.clear()
      operationIds.clear()
      lastContextCompactionAt.clear()
      lastContextCompactionTurn.clear()
      lastTriggerSource.clear()
    }
  }
}
