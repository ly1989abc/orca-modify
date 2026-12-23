export type StructuredAgentSessionIdleCompactionSettings = {
  enabled: () => boolean
  contextThresholdTokens?: () => number
  contextThresholdMinIntervalMs?: () => number
}
