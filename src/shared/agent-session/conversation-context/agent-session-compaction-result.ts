export const AGENT_SESSION_COMPACTION_SOURCES = ['idle-ttl', 'context-threshold', 'cli'] as const
export type AgentSessionCompactionSource = (typeof AGENT_SESSION_COMPACTION_SOURCES)[number]

export const AGENT_SESSION_COMPACTION_SKIP_REASONS = [
  'disabled',
  'missing',
  'closed',
  'asleep',
  'accountMismatch',
  'noTurn',
  'turnActive',
  'turnChanged',
  'pending',
  'queued',
  'autoCompactOff',
  'childWork',
  'alreadyCompacted',
  'inFlight',
  'cooldown',
  'belowThreshold',
  'commandTurn',
  'refused',
  'previousFailed'
] as const
export type AgentSessionCompactionSkipReason =
  (typeof AGENT_SESSION_COMPACTION_SKIP_REASONS)[number]

/** What a compact request did, whether it started or why it did not. */
export type AgentSessionCompactionResult = {
  command: 'compact'
  source: AgentSessionCompactionSource
  state: 'completed' | 'unknown' | 'skipped'
  started: boolean
  alreadyCompacted?: true
  reason?: AgentSessionCompactionSkipReason
  message?: string
  usedTokens?: number | null
  thresholdTokens?: number
  error?: string
}
