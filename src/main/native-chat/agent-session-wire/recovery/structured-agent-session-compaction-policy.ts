import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { AgentSessionCompactionSkipReason } from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import {
  contextTokensFromUsage,
  type AgentSessionContextUsed
} from '../../../../shared/agent-session/conversation-context/agent-session-context-usage'
import { structuredAgentSessionDomainFingerprint } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { retainedStructuredAgentSessionWork } from '../delivery/structured-agent-session-outgrown-retirement'
import { structuredAgentSessionChildHasOpenWork } from '../termination/structured-agent-session-idle-sweep'
import { agentSessionAccountHomesEqual } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isStructuredAgentSessionCommandTurnId } from '../../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import { readAgentJournalTurnOutcome } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentJournalTurnLifecycleState } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnOutcome } from '../../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_TOKENS } from '../../../../shared/native-chat/settings/native-chat-context-compaction'

export const DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS =
  DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_TOKENS
export const CONTEXT_THRESHOLD_COMPACTION_MIN_INTERVAL_MS = 2 * 60 * 60_000
export const COMPACTION_AUDIT_SCOPE = 'compaction-audit'
const COMPACTION_OPERATION_MAX_AGE_MS = 23 * 60 * 60_000

/** The context size a turn reports, whichever shape its provider uses. */
export function contextCompactionUsedTokens(
  used: AgentSessionContextUsed | undefined,
  windowTokens?: number
): number | null {
  if (!used) {
    return null
  }
  switch (used.kind) {
    case 'report':
      return used.usedTokens
    case 'estimate':
      return contextTokensFromUsage(used.usage)
    case 'percentage':
      return windowTokens !== undefined && windowTokens > 0
        ? Math.round((windowTokens * used.percentage) / 100)
        : null
    case 'unknown':
      return null
  }
}

export type ContextThresholdCompactionDecision =
  | { due: true }
  | { due: false; reason: 'disabled' | 'belowThreshold' | 'cooldown' }

export function contextThresholdCompactionDue(input: {
  usedTokens: number | null
  thresholdTokens: number
  now: number
  lastAttemptAt?: number
  minIntervalMs: number
}): ContextThresholdCompactionDecision {
  if (!(input.thresholdTokens > 0)) {
    return { due: false, reason: 'disabled' }
  }
  if (input.usedTokens === null || input.usedTokens < input.thresholdTokens) {
    return { due: false, reason: 'belowThreshold' }
  }
  if (input.lastAttemptAt !== undefined && input.now - input.lastAttemptAt < input.minIntervalMs) {
    return { due: false, reason: 'cooldown' }
  }
  return { due: true }
}

/** One deterministic operation per turn, so repeated triggers cannot compact the same turn twice. */
export function compactionOperationId(input: {
  sessionId: string
  turnId: string
  at?: number
  now: number
}): string {
  const at =
    input.at !== undefined && input.now - input.at < COMPACTION_OPERATION_MAX_AGE_MS
      ? input.at
      : input.now
  const timestamp = String(Math.trunc(at)).padStart(13, '0').slice(-13)
  const entropy = structuredAgentSessionDomainFingerprint({
    domain: 'compaction',
    sessionId: input.sessionId,
    fields: { turnId: input.turnId }
  }).slice(0, 32)
  return `${timestamp}-${entropy}`
}

export function compactionSkipMessage(reason: AgentSessionCompactionSkipReason): string {
  switch (reason) {
    case 'disabled':
      return 'Compaction is disabled.'
    case 'missing':
      return 'No chat with this session id exists on this host.'
    case 'closed':
      return 'This chat is closed.'
    case 'asleep':
      return "This chat's workspace is asleep."
    case 'accountMismatch':
      return 'This chat is running on another account.'
    case 'noTurn':
      return 'This chat has no turn to compact.'
    case 'turnActive':
      return 'This chat is still working; wait for its turn to finish.'
    case 'turnChanged':
      return 'This chat moved on to another turn.'
    case 'pending':
      return 'Resolve the pending question or approval before compacting.'
    case 'queued':
      return 'Wait for queued messages to be sent before compacting.'
    case 'autoCompactOff':
      return 'Auto-compaction is off for this chat.'
    case 'childWork':
      return 'Wait for background tasks to finish before compacting.'
    case 'alreadyCompacted':
      return 'This chat was already compacted for its latest turn.'
    case 'inFlight':
      return 'A compaction is already running for this chat.'
    case 'cooldown':
      return 'A compaction ran recently; wait before compacting again.'
    case 'belowThreshold':
      return 'The context is below the compaction threshold.'
    case 'refused':
      return 'The chat refused the compaction request.'
    case 'previousFailed':
      return 'Compaction for this turn already failed.'
  }
}

export type StructuredCompactionSnapshot = {
  idle: boolean
  reason: AgentSessionCompactionSkipReason | null
  turnId: string | null
  commandTurn: boolean
  usedTokens: number | null
  usedKind: AgentSessionContextUsed['kind'] | null
  /** Present only when a `/context` report proves the provider's own auto-compact is on. */
  autoCompactAtTokens: number | null
  turnState: AgentJournalTurnLifecycleState | null
  turnOutcome: AgentJournalTurnOutcome | null
  completedAt?: number
  startedAt?: number
  requestedAt?: number
}

function emptyCompactionSnapshot(
  reason: AgentSessionCompactionSkipReason
): StructuredCompactionSnapshot {
  return {
    idle: false,
    reason,
    turnId: null,
    commandTurn: false,
    usedTokens: null,
    usedKind: null,
    autoCompactAtTokens: null,
    turnState: null,
    turnOutcome: null
  }
}

/** Read everything stillIdle needs, plus the turn's context size for threshold decisions. */
export async function readStructuredAgentSessionCompactionSnapshot(
  context: StructuredAgentSessionMutationContext,
  sessionId: string,
  options: {
    expectedTurnId?: string
    requireAutoCompact?: boolean
    /** A threshold backstop runs after an awaiting-user turn, whose pending prompt is not child work. */
    allowActionablePrompt?: boolean
  } = {}
): Promise<StructuredCompactionSnapshot> {
  const { store, usageLimitAutoContinue } = context.deps
  const record = store.getRecord(sessionId)
  if (!record) {
    return emptyCompactionSnapshot('missing')
  }
  if (store.isSessionExplicitlyClosed(sessionId)) {
    return emptyCompactionSnapshot('closed')
  }
  if (
    usageLimitAutoContinue?.isWorkspaceAsleep(
      record.location.workspaceId,
      record.location.executionHostId
    ) === true
  ) {
    return emptyCompactionSnapshot('asleep')
  }
  // A resumed agent runs on the account selected now; another account can't read this cache.
  const launched = context.sessions.get(sessionId)?.child ? undefined : record.launchedAccount
  const launchHome = launched && (await context.deps.launchAccountHome?.(record, 'identity'))
  if (launched && launchHome && !agentSessionAccountHomesEqual(launchHome, launched.accountHome)) {
    return emptyCompactionSnapshot('accountMismatch')
  }
  const { journal } = await context.conversation(sessionId)
  const [turn, pending, queued] = await Promise.all([
    journal.reads.newestTurn(),
    journal.reads.pendingSubmissions(),
    journal.queuedMessages.list()
  ])
  const used = turn?.contextUsage?.used
  const usedTokens = contextCompactionUsedTokens(used, turn?.contextUsage?.window?.tokens)
  const commandTurn = turn ? isStructuredAgentSessionCommandTurnId(turn.turnId) : false
  const base = {
    turnId: turn?.turnId ?? null,
    commandTurn,
    usedTokens,
    usedKind: used?.kind ?? null,
    autoCompactAtTokens:
      used?.kind === 'report' && used.autoCompactAtTokens !== undefined
        ? used.autoCompactAtTokens
        : null,
    turnState: turn?.state ?? null,
    turnOutcome: turn ? readAgentJournalTurnOutcome(turn) : null,
    ...(turn?.completedAt !== undefined ? { completedAt: turn.completedAt } : {}),
    ...(turn?.startedAt !== undefined ? { startedAt: turn.startedAt } : {}),
    ...(turn?.requestedAt !== undefined ? { requestedAt: turn.requestedAt } : {})
  }
  if (options.expectedTurnId !== undefined && turn?.turnId !== options.expectedTurnId) {
    return { ...base, idle: false, reason: 'turnChanged' }
  }
  if (!turn) {
    return { ...base, idle: false, reason: 'noTurn' }
  }
  if (turn.state !== 'completed') {
    return { ...base, idle: false, reason: 'turnActive' }
  }
  if (pending.length > 0) {
    return { ...base, idle: false, reason: 'pending' }
  }
  if (queued.length > 0) {
    return { ...base, idle: false, reason: 'queued' }
  }
  // Claude's own auto-compact is off: automatic compaction wasn't asked for.
  if (
    options.requireAutoCompact !== false &&
    used?.kind === 'report' &&
    used.autoCompactAtTokens === undefined
  ) {
    return { ...base, idle: false, reason: 'autoCompactOff' }
  }
  const work = retainedStructuredAgentSessionWork(context, sessionId)
  if (
    structuredAgentSessionChildHasOpenWork(work, await work.currentWork(), {
      allowActionablePrompt: options.allowActionablePrompt === true
    })
  ) {
    return { ...base, idle: false, reason: 'childWork' }
  }
  return { ...base, idle: true, reason: null }
}
