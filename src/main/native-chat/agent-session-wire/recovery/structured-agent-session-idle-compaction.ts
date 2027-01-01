// Compact a long idle chat before its prompt cache expires, and backstop a chat that sits
// past the provider's auto-compact threshold while waiting for the user.

import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import { agentSessionProviderHandleChainHead } from '#shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  COMPACTION_AUDIT_SCOPE,
  readStructuredAgentSessionCompactionSnapshot
} from './structured-agent-session-compaction-policy'
import { idleCompactionPolicySettings } from '../host/structured-agent-session-idle-compaction-settings'
import { waitForStructuredAgentSessionCompactionReport } from './structured-agent-session-compaction-triggers'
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

export type IdleCompactionBranch = 'known-ttl-90%' | 'unknown-ttl-floor'

export type IdleCompactionDue = {
  branch: IdleCompactionBranch
  dueAt: number
  expiresAt: number | null
}

export function idleCompactionDue(input: {
  clock: AgentSessionPromptCacheClock | null
  now: number
  contextTokens?: number | null
  fallbackMinutes: number
  minContextTokens: number
}): IdleCompactionDue | null {
  const { clock, now, fallbackMinutes, minContextTokens } = input
  if (clock && clock.ttlMs === ONE_HOUR_MS) {
    if (!(clock.contextTokens >= minContextTokens)) {
      return null
    }
    return {
      branch: 'known-ttl-90%',
      dueAt: clock.requestedAt + clock.ttlMs * 0.9,
      expiresAt: clock.requestedAt + clock.ttlMs
    }
  }
  if (!(fallbackMinutes > 0)) {
    return null
  }
  const contextTokens = clock?.contextTokens ?? input.contextTokens ?? null
  if (contextTokens === null || !(contextTokens >= minContextTokens)) {
    return null
  }
  return {
    branch: 'unknown-ttl-floor',
    dueAt: now + fallbackMinutes * 60_000,
    expiresAt: null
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
  const armTokens = new Map<string, number>()
  // Agents started only to compact: let go once that compaction has run.
  const releaseAfter = new Map<string, 'sent' | 'running'>()
  let disposed = false
  const enabled = () => !disposed && ctx().deps.idleCompaction?.enabled() === true
  const tooLate = (expiresAt: number | null) =>
    expiresAt !== null && ctx().now() > expiresAt - LATEST_START_BEFORE_EXPIRY_MS
  const warn = (message: string, sessionId: string, error: unknown) =>
    ctx().deps.logger.warn(message, { scope: 'idle-compaction', sessionId, error })
  const audit = (message: string, fields: Record<string, unknown>) =>
    ctx().deps.logger.info?.(message, { scope: COMPACTION_AUDIT_SCOPE, ...fields })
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
  const nextArmToken = (sessionId: string) => {
    const token = (armTokens.get(sessionId) ?? 0) + 1
    armTokens.set(sessionId, token)
    return token
  }
  const cancel = (sessionId: string) => {
    clearTimeout(timers.get(sessionId))
    timers.delete(sessionId)
    nextArmToken(sessionId)
  }

  const runtime = idleCompactionRuntime.createStructuredIdleCompactionRuntime({
    ctx,
    host,
    releaseAfter,
    cancel,
    enabled,
    conversation,
    isDisposed: () => disposed
  })

  const schedule = (sessionId: string, dueAt: number, fire: () => Promise<void>) => {
    const timer = setTimeout(
      () => {
        timers.delete(sessionId)
        void fire()
      },
      Math.max(0, dueAt - ctx().now())
    )
    timer.unref?.()
    timers.set(sessionId, timer)
  }

  const armer = createIdleCompactionArmers({
    ctx,
    runtime,
    releaseAfter,
    enabled,
    conversation,
    tooLate,
    warn,
    audit,
    armTokens,
    nextArmToken,
    schedule
  })

  const unsubscribe = host.subscribeTurnCompletions({
    id: 'host-idle-compaction',
    emit: (event) => {
      if (event.type !== 'completion') {
        return
      }
      const { sessionId, turnId, outcome, awaitingUser, completedAt } = event.completion
      cancel(sessionId)
      runtime.cancelReportWait(sessionId)
      runtime.clearCompactionRetry(sessionId)
      if (awaitingUser) {
        if (outcome === 'success') {
          armer.armThresholdBackstop(sessionId, turnId, completedAt)
        }
        return
      }
      if (outcome === 'success') {
        armer.arm(sessionId, turnId, completedAt)
        runtime.afterTurnCompleted(sessionId, turnId)
      }
    },
    onObserved: (sessionId, running) => {
      if (running) {
        cancel(sessionId)
        runtime.cancelCompactionRetryTimer(sessionId)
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
      armTokens.clear()
      releaseAfter.clear()
      runtime.dispose()
    }
  }
}

type IdleCompactionArmDeps = {
  ctx: () => StructuredAgentSessionMutationContext
  runtime: idleCompactionRuntime.StructuredIdleCompactionRuntime
  releaseAfter: Map<string, 'sent' | 'running'>
  enabled: () => boolean
  conversation: (sessionId: string) => string | null
  tooLate: (expiresAt: number | null) => boolean
  warn: (message: string, sessionId: string, error: unknown) => void
  audit: (message: string, fields: Record<string, unknown>) => void
  armTokens: Map<string, number>
  nextArmToken: (sessionId: string) => number
  schedule: (sessionId: string, dueAt: number, fire: () => Promise<void>) => void
}

function createIdleCompactionArmers(deps: IdleCompactionArmDeps): {
  arm: (sessionId: string, turnId: string, completedAt: number) => void
  armThresholdBackstop: (sessionId: string, turnId: string, completedAt: number) => void
} {
  const { ctx, runtime, releaseAfter, enabled, conversation, tooLate, warn, audit, armTokens } =
    deps
  const { nextArmToken, schedule } = deps
  const skip = (
    sessionId: string,
    turnId: string,
    source: 'idle-ttl' | 'context-threshold',
    branch: IdleCompactionBranch | 'threshold-backstop',
    reason: string
  ) => audit('compaction skipped', { sessionId, turnId, source, branch, reason })
  const arm = (sessionId: string, turnId: string, completedAt: number) => {
    if (!enabled()) {
      return
    }
    const policy = idleCompactionPolicySettings(ctx().deps.idleCompaction)
    const clock = ctx().deps.adapter.promptCacheClock?.(sessionId) ?? null
    const armed = conversation(sessionId)
    const token = nextArmToken(sessionId)
    const fireIdle = (
      due: IdleCompactionDue | null,
      branch: IdleCompactionBranch,
      emptyReason: string
    ) => {
      if (!due) {
        skip(sessionId, turnId, 'idle-ttl', branch, emptyReason)
        return
      }
      if (tooLate(due.expiresAt) || armTokens.get(sessionId) !== token) {
        return
      }
      const wanted = () => enabled() && !tooLate(due.expiresAt) && conversation(sessionId) === armed
      audit('compaction armed', {
        sessionId,
        turnId,
        source: 'idle-ttl',
        branch: due.branch,
        dueAt: due.dueAt
      })
      schedule(sessionId, due.dueAt, async () => {
        if (runtime.inFlight.has(sessionId)) {
          return
        }
        runtime.inFlight.add(sessionId)
        try {
          // Ask again after the reads: the chat, the setting or the host may have moved meanwhile.
          if (!wanted()) {
            return
          }
          await runtime.sendIdleCompaction(sessionId, turnId, wanted, {
            branch: due.branch,
            dueAt: due.dueAt
          })
        } catch (error) {
          releaseAfter.delete(sessionId)
          warn('idle compaction was not sent', sessionId, error)
        } finally {
          runtime.inFlight.delete(sessionId)
        }
      })
    }
    const fallbackEmptyReason = policy.fallbackMinutes > 0 ? 'belowThreshold' : 'fallbackOff'
    if (clock && clock.ttlMs === ONE_HOUR_MS) {
      fireIdle(
        idleCompactionDue({
          clock,
          now: ctx().now(),
          fallbackMinutes: policy.fallbackMinutes,
          minContextTokens: policy.minContextTokens
        }),
        'known-ttl-90%',
        'belowThreshold'
      )
      return
    }
    if (clock) {
      fireIdle(
        idleCompactionDue({
          clock,
          now: completedAt,
          fallbackMinutes: policy.fallbackMinutes,
          minContextTokens: policy.minContextTokens
        }),
        'unknown-ttl-floor',
        fallbackEmptyReason
      )
      return
    }
    if (!(policy.fallbackMinutes > 0)) {
      skip(sessionId, turnId, 'idle-ttl', 'unknown-ttl-floor', 'fallbackOff')
      return
    }
    void readStructuredAgentSessionCompactionSnapshot(ctx(), sessionId, {
      expectedTurnId: turnId,
      requireAutoCompact: true
    })
      .then((snapshot) => {
        if (armTokens.get(sessionId) !== token || !enabled()) {
          return
        }
        if (!snapshot.idle) {
          skip(sessionId, turnId, 'idle-ttl', 'unknown-ttl-floor', snapshot.reason ?? 'turnActive')
          return
        }
        fireIdle(
          idleCompactionDue({
            clock: null,
            now: completedAt,
            contextTokens: snapshot.usedTokens,
            fallbackMinutes: policy.fallbackMinutes,
            minContextTokens: policy.minContextTokens
          }),
          'unknown-ttl-floor',
          snapshot.usedTokens === null ? 'unknownContext' : fallbackEmptyReason
        )
      })
      .catch((error: unknown) => warn('idle compaction check failed', sessionId, error))
  }

  const armThresholdBackstop = (sessionId: string, turnId: string, completedAt: number) => {
    if (!enabled()) {
      return
    }
    const policy = idleCompactionPolicySettings(ctx().deps.idleCompaction)
    const armed = conversation(sessionId)
    const token = nextArmToken(sessionId)
    void readStructuredAgentSessionCompactionSnapshot(ctx(), sessionId, {
      expectedTurnId: turnId,
      requireAutoCompact: true,
      allowActionablePrompt: true
    })
      .then((snapshot) => {
        if (armTokens.get(sessionId) !== token || !enabled()) {
          return
        }
        if (!snapshot.idle || !snapshot.turnId || snapshot.commandTurn) {
          skip(
            sessionId,
            turnId,
            'context-threshold',
            'threshold-backstop',
            snapshot.reason ?? 'turnActive'
          )
          return
        }
        if (snapshot.usedKind !== 'report') {
          waitForStructuredAgentSessionCompactionReport(
            runtime,
            sessionId,
            turnId,
            () => {
              if (armTokens.get(sessionId) !== token || !enabled()) {
                return
              }
              armThresholdBackstop(sessionId, turnId, completedAt)
            },
            { branch: 'threshold-backstop' }
          )
          return
        }
        if (snapshot.autoCompactAtTokens === null) {
          skip(sessionId, turnId, 'context-threshold', 'threshold-backstop', 'autoCompactOff')
          return
        }
        const thresholdTokens = snapshot.autoCompactAtTokens
        const usedTokens = snapshot.usedTokens
        if (!(thresholdTokens > 0) || usedTokens === null || usedTokens < thresholdTokens) {
          skip(sessionId, turnId, 'context-threshold', 'threshold-backstop', 'belowThreshold')
          return
        }
        const dueAt = completedAt + policy.thresholdCompactionDelayMs
        audit('compaction armed', {
          sessionId,
          turnId,
          source: 'context-threshold',
          branch: 'threshold-backstop',
          dueAt,
          usedTokens,
          thresholdTokens
        })
        const wanted = () => enabled() && conversation(sessionId) === armed
        schedule(sessionId, dueAt, async () => {
          if (runtime.inFlight.has(sessionId)) {
            return
          }
          runtime.inFlight.add(sessionId)
          try {
            if (!wanted()) {
              return
            }
            await runtime.sendThresholdBackstop(sessionId, turnId, dueAt, wanted)
          } catch (error) {
            warn('threshold backstop compaction failed', sessionId, error)
          } finally {
            runtime.inFlight.delete(sessionId)
          }
        })
      })
      .catch((error: unknown) => warn('threshold backstop check failed', sessionId, error))
  }
  return { arm, armThresholdBackstop }
}
