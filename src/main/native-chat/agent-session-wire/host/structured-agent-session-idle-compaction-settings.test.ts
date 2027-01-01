import { expect, it } from 'vitest'
import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
} from '../recovery/structured-agent-session-compaction-policy'
import {
  compactionRetryDelayMs,
  contextThresholdCompactionSettings,
  idleCompactionPolicySettings
} from './structured-agent-session-idle-compaction-settings'

it('reads threshold settings and falls back to the O6 defaults when absent', () => {
  expect(contextThresholdCompactionSettings(undefined)).toEqual({
    thresholdTokens: 250_000,
    minIntervalMs: 2 * 60 * 60_000
  })
  expect(contextThresholdCompactionSettings({ enabled: () => true })).toEqual({
    thresholdTokens: DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
    minIntervalMs: CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
  })
  expect(
    contextThresholdCompactionSettings({
      enabled: () => true,
      contextThresholdTokens: () => 400_000,
      contextThresholdMinIntervalMs: () => 30_000
    })
  ).toEqual({ thresholdTokens: 400_000, minIntervalMs: 30_000 })
})

it('reads the idle compaction settings with 45 min / 250k / 2h / 5 min defaults', () => {
  expect(idleCompactionPolicySettings(undefined)).toEqual({
    fallbackMinutes: 45,
    minContextTokens: 250_000,
    minIntervalMs: 2 * 60 * 60_000,
    thresholdTokens: 250_000,
    thresholdCompactionDelayMs: 5 * 60_000
  })
  expect(
    idleCompactionPolicySettings({
      enabled: () => true,
      contextThresholdTokens: () => 300_000,
      compactionMinIntervalMs: () => 30 * 60_000,
      idleFallbackMinutes: () => 0,
      idleMinContextTokens: () => 200_000,
      thresholdCompactionDelayMinutes: () => 1
    })
  ).toEqual({
    fallbackMinutes: 0,
    minContextTokens: 200_000,
    minIntervalMs: 30 * 60_000,
    thresholdTokens: 300_000,
    thresholdCompactionDelayMs: 60_000
  })
  // An invalid min context floor falls back to the 250k default instead of blocking eligibility.
  expect(
    idleCompactionPolicySettings({
      enabled: () => true,
      idleMinContextTokens: () => 0,
      compactionMinIntervalMs: () => 0
    })
  ).toMatchObject({
    minContextTokens: 250_000,
    minIntervalMs: CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
  })
})

it('uses bounded retry delays unless the host configures one', () => {
  expect(compactionRetryDelayMs(undefined, 0)).toBe(30_000)
  expect(compactionRetryDelayMs(undefined, 1)).toBe(120_000)
  expect(compactionRetryDelayMs(undefined, 5)).toBe(120_000)
  expect(compactionRetryDelayMs({ enabled: () => true, compactionRetryDelayMs: () => 25 }, 0)).toBe(
    25
  )
})
