import { expect, it } from 'vitest'
import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
} from '../recovery/structured-agent-session-compaction-policy'
import { contextThresholdCompactionSettings } from './structured-agent-session-idle-compaction-settings'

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
