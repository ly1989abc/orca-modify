/** Idle fallback minutes for chats whose prompt-cache TTL is unknown; 0 disables the fallback. */
export const DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES = 45
/** Minimum context tokens a chat needs before idle compaction may run. */
export const DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS = 250_000
/** Least minutes between two compactions of the same chat. */
export const DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES = 120
/** Minutes to wait after an awaiting-user turn before the threshold backstop compacts. */
export const DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES = 5

export const NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES_RANGE = {
  min: 0,
  max: 720,
  step: 5
} as const
export const NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS_RANGE = {
  min: 1_000,
  max: 2_000_000,
  step: 10_000
} as const
export const NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES_RANGE = {
  min: 1,
  max: 1_440,
  step: 5
} as const
export const NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES_RANGE = {
  min: 0,
  max: 60,
  step: 1
} as const
