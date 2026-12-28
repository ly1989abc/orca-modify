// Compact a long idle chat before its prompt cache expires, as Claude Code does in a terminal:
// one-hour caches only, from 200k tokens, at 90% of the cache's life.

import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import { agentSessionProviderHandleChainHead } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import * as idleCompactionRuntime from './structured-agent-session-idle-compaction-runtime'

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
): idleCompactionRuntime.StructuredIdleCompactionController {
  let built: StructuredAgentSessionMutationContext | undefined
  const ctx = () => (built ??= hostContext())
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // Agents started only to compact: let go once that compaction has run.
  const releaseAfter = new Map<string, 'sent' | 'running'>()
  let disposed = false
  const enabled = () => !disposed && ctx().deps.idleCompaction?.enabled() === true
  const tooLate = (expiresAt: number) => ctx().now() > expiresAt - LATEST_START_BEFORE_EXPIRY_MS
  const warn = (message: string, sessionId: string, error: unknown) =>
    ctx().deps.logger.warn(message, { scope: 'idle-compaction', sessionId, error })
  const cancel = (sessionId: string) => {
    clearTimeout(timers.get(sessionId))
    timers.delete(sessionId)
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

  const runtime = idleCompactionRuntime.createStructuredIdleCompactionRuntime({
    ctx,
    host,
    releaseAfter,
    cancel,
    enabled,
    isDisposed: () => disposed
  })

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
      if (runtime.inFlight.has(sessionId)) {
        return
      }
      runtime.inFlight.add(sessionId)
      try {
        // Ask again after the reads: the chat, the setting or the host may have moved meanwhile.
        if (!wanted()) {
          return
        }
        await runtime.sendIdleCompaction(sessionId, turnId, wanted)
      } catch (error) {
        releaseAfter.delete(sessionId)
        warn('idle compaction was not sent', sessionId, error)
      } finally {
        runtime.inFlight.delete(sessionId)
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
      runtime.cancelReportWait(sessionId)
      if (outcome === 'success' && !awaitingUser) {
        arm(sessionId, turnId)
        runtime.afterTurnCompleted(sessionId, turnId)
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
      runtime.onClosed(sessionId)
    }
  })
  return {
    request: runtime.request,
    dispose: () => {
      disposed = true
      unsubscribe()
      timers.forEach((timer) => clearTimeout(timer))
      timers.clear()
      releaseAfter.clear()
      runtime.dispose()
    }
  }
}
