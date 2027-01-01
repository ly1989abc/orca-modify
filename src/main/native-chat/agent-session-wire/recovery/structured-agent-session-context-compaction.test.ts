import { describe, expect, it } from 'vitest'
import { parseAgentSessionOperationTimestamp } from '../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
  compactionOperationId,
  contextCompactionUsedTokens,
  contextThresholdCompactionDue
} from './structured-agent-session-compaction-policy'
import { idleCompactionDue } from './structured-agent-session-idle-compaction'

describe('context-threshold compaction decisions', () => {
  it('defaults to 250k tokens and a two-hour minimum interval', () => {
    expect(DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS).toBe(250_000)
    expect(CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS).toBe(2 * 60 * 60_000)
  })

  it('reads used tokens from reports, estimates and percentages; unknown is null', () => {
    expect(
      contextCompactionUsedTokens({
        kind: 'report',
        model: 'claude',
        usedTokens: 321_000,
        windowTokens: 1_000_000,
        percentage: 32,
        categories: [],
        capturedAt: 1
      })
    ).toBe(321_000)
    expect(
      contextCompactionUsedTokens({
        kind: 'estimate',
        usage: {
          inputTokens: 10,
          cacheCreationInputTokens: 20,
          cacheReadInputTokens: 300_000,
          outputTokens: 40
        },
        capturedAt: 1
      })
    ).toBe(300_030)
    expect(
      contextCompactionUsedTokens({ kind: 'percentage', percentage: 25, capturedAt: 1 }, 400_000)
    ).toBe(100_000)
    expect(
      contextCompactionUsedTokens({ kind: 'percentage', percentage: 25, capturedAt: 1 })
    ).toBeNull()
    expect(contextCompactionUsedTokens({ kind: 'unknown', capturedAt: 1 })).toBeNull()
    expect(contextCompactionUsedTokens(undefined)).toBeNull()
  })

  it('triggers at or above the threshold and skips below it, disabled, or during the cooldown', () => {
    const base = {
      thresholdTokens: DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
      now: 10_000_000,
      minIntervalMs: CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
    }
    expect(contextThresholdCompactionDue({ ...base, usedTokens: 249_999 })).toEqual({
      due: false,
      reason: 'belowThreshold'
    })
    expect(contextThresholdCompactionDue({ ...base, usedTokens: 250_000 })).toEqual({ due: true })
    expect(
      contextThresholdCompactionDue({ ...base, usedTokens: 300_000, thresholdTokens: 0 })
    ).toEqual({ due: false, reason: 'disabled' })
    expect(contextThresholdCompactionDue({ ...base, usedTokens: null })).toEqual({
      due: false,
      reason: 'belowThreshold'
    })
    expect(
      contextThresholdCompactionDue({
        ...base,
        usedTokens: 300_000,
        lastAttemptAt: base.now - CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS + 1
      })
    ).toEqual({ due: false, reason: 'cooldown' })
    expect(
      contextThresholdCompactionDue({
        ...base,
        usedTokens: 300_000,
        lastAttemptAt: base.now - CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
      })
    ).toEqual({ due: true })
  })

  it('derives a stable timestamped operation id from the session and turn', () => {
    const options = {
      sessionId: 'session-a',
      turnId: 'turn-1',
      at: 1_766_000_000_000,
      now: 1_766_000_100_000
    }
    const id = compactionOperationId(options)
    expect(parseAgentSessionOperationTimestamp(id)).toBe(1_766_000_000_000)
    expect(id).toMatch(/^\d{13}-[0-9a-f]{32}$/)
    expect(compactionOperationId(options)).toBe(id)
    expect(compactionOperationId({ ...options, sessionId: 'session-b' })).not.toBe(id)
    expect(compactionOperationId({ ...options, turnId: 'turn-2' })).not.toBe(id)

    // Old turns use now so the operation remains admissible.
    const old = compactionOperationId({
      sessionId: 'session-a',
      turnId: 'turn-old',
      at: 1,
      now: 1_766_000_100_000
    })
    expect(parseAgentSessionOperationTimestamp(old)).toBe(1_766_000_100_000)
  })
})

describe('idle compaction scheduling decisions', () => {
  const HOUR = 60 * 60_000
  const NOW = 10_000_000_000

  it('keeps the known one-hour TTL path at 90% and applies the configured minimum context floor', () => {
    const clock = { requestedAt: NOW - 10 * 60_000, ttlMs: HOUR, contextTokens: 300_000 }
    expect(
      idleCompactionDue({
        clock,
        now: NOW,
        fallbackMinutes: 45,
        minContextTokens: 250_000
      })
    ).toEqual({
      branch: 'known-ttl-90%',
      dueAt: clock.requestedAt + HOUR * 0.9,
      expiresAt: clock.requestedAt + HOUR
    })
    // Below the configured floor the known-TTL path does not fall back to the idle floor.
    expect(
      idleCompactionDue({
        clock: { ...clock, contextTokens: 220_000 },
        now: NOW,
        fallbackMinutes: 45,
        minContextTokens: 250_000
      })
    ).toBeNull()
    expect(
      idleCompactionDue({
        clock: { ...clock, contextTokens: 220_000 },
        now: NOW,
        fallbackMinutes: 45,
        minContextTokens: 200_000
      })?.branch
    ).toBe('known-ttl-90%')
  })

  it('arms the idle fallback for a TTL-unknown chat at or above the context floor', () => {
    expect(
      idleCompactionDue({
        clock: null,
        now: NOW,
        contextTokens: 250_000,
        fallbackMinutes: 45,
        minContextTokens: 250_000
      })
    ).toEqual({
      branch: 'unknown-ttl-floor',
      dueAt: NOW + 45 * 60_000,
      expiresAt: null
    })
    // A five-minute cache is not a one-hour TTL: it takes the idle fallback too.
    expect(
      idleCompactionDue({
        clock: { requestedAt: NOW, ttlMs: 5 * 60_000, contextTokens: 300_000 },
        now: NOW,
        fallbackMinutes: 45,
        minContextTokens: 250_000
      })
    ).toEqual({
      branch: 'unknown-ttl-floor',
      dueAt: NOW + 45 * 60_000,
      expiresAt: null
    })
    expect(
      idleCompactionDue({
        clock: null,
        now: NOW,
        contextTokens: 249_999,
        fallbackMinutes: 45,
        minContextTokens: 250_000
      })
    ).toBeNull()
    expect(
      idleCompactionDue({
        clock: null,
        now: NOW,
        contextTokens: 300_000,
        fallbackMinutes: 0,
        minContextTokens: 250_000
      })
    ).toBeNull()
  })
})
