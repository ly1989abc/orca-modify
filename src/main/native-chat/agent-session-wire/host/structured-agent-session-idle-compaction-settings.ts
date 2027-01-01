import {
  CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS,
  DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
} from '../recovery/structured-agent-session-compaction-policy'
import {
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES,
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS,
  DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES
} from '#shared/native-chat/settings/native-chat-idle-compaction'

export type StructuredAgentSessionIdleCompactionSettings = {
  enabled: () => boolean
  contextThresholdTokens?: () => number
  contextThresholdMinIntervalMs?: () => number
  compactionMinIntervalMs?: () => number
  idleFallbackMinutes?: () => number
  idleMinContextTokens?: () => number
  thresholdCompactionDelayMinutes?: () => number
  compactionRetryDelayMs?: (attempt: number) => number
}

type ContextThresholdCompactionSettings = {
  thresholdTokens: number
  minIntervalMs: number
}

export type IdleCompactionPolicySettings = {
  fallbackMinutes: number
  minContextTokens: number
  minIntervalMs: number
  thresholdTokens: number
  thresholdCompactionDelayMs: number
}

const DEFAULT_COMPACTION_RETRY_DELAYS_MS = [30_000, 120_000]

function nonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback
}

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback
}

function minIntervalMsFrom(
  settings: StructuredAgentSessionIdleCompactionSettings | undefined
): number {
  if (settings?.compactionMinIntervalMs) {
    return positive(
      settings.compactionMinIntervalMs(),
      CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
    )
  }
  if (settings?.contextThresholdMinIntervalMs) {
    return positive(
      settings.contextThresholdMinIntervalMs(),
      CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
    )
  }
  return CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS
}

/** O6 threshold reading: host settings win, otherwise the 250k / 2h defaults. */
export function contextThresholdCompactionSettings(
  settings: StructuredAgentSessionIdleCompactionSettings | undefined
): ContextThresholdCompactionSettings {
  return {
    thresholdTokens:
      settings?.contextThresholdTokens?.() ?? DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
    minIntervalMs: minIntervalMsFrom(settings)
  }
}

export function idleCompactionPolicySettings(
  settings: StructuredAgentSessionIdleCompactionSettings | undefined
): IdleCompactionPolicySettings {
  const fallbackMinutes = nonNegative(
    settings?.idleFallbackMinutes?.(),
    DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES
  )
  return {
    fallbackMinutes,
    minContextTokens: positive(
      settings?.idleMinContextTokens?.(),
      DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS
    ),
    minIntervalMs: minIntervalMsFrom(settings),
    thresholdTokens:
      settings?.contextThresholdTokens?.() ?? DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
    thresholdCompactionDelayMs:
      nonNegative(
        settings?.thresholdCompactionDelayMinutes?.(),
        DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES
      ) * 60_000
  }
}

export function compactionRetryDelayMs(
  settings: StructuredAgentSessionIdleCompactionSettings | undefined,
  attempt: number
): number {
  const configured = settings?.compactionRetryDelayMs?.(attempt)
  if (configured !== undefined && Number.isFinite(configured) && configured >= 0) {
    return configured
  }
  const index = Math.max(0, Math.min(attempt, DEFAULT_COMPACTION_RETRY_DELAYS_MS.length - 1))
  return DEFAULT_COMPACTION_RETRY_DELAYS_MS[index]!
}
