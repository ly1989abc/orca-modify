import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
} from '../recovery/structured-agent-session-compaction-policy'

export type StructuredAgentSessionIdleCompactionSettings = {
  enabled: () => boolean
  contextThresholdTokens?: () => number
  contextThresholdMinIntervalMs?: () => number
}

type ContextThresholdCompactionSettings = {
  thresholdTokens: number
  minIntervalMs: number
}

/** O6 threshold reading: host settings win, otherwise the 250k / 2h defaults. */
export function contextThresholdCompactionSettings(
  settings: StructuredAgentSessionIdleCompactionSettings | undefined
): ContextThresholdCompactionSettings {
  return {
    thresholdTokens:
      settings?.contextThresholdTokens?.() ?? DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
    minIntervalMs:
      settings?.contextThresholdMinIntervalMs?.() ?? CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
  }
}
