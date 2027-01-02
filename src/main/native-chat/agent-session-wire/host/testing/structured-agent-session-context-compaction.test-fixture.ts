import { expect } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '#shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '#shared/agent-session/journal/agent-session-journal-item-key'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '#shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentSessionFailureFact } from '#shared/agent-session/failures/agent-session-failure'
import type { AgentSessionPromptCacheClock } from '../../recovery/structured-agent-session-idle-compaction'
import { DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS } from '../../recovery/structured-agent-session-compaction-policy'
import {
  HOST_TEST_NOW as NOW,
  HOST_TEST_SESSION as SESSION
} from './structured-agent-session-host-test-data.test-fixture'
import { createQueuedMessageTestRig } from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'
import { recordingStructuredAgentSessionLogger } from './structured-agent-session-logger.test-fixture'
import type { StructuredAgentSessionAdapter } from '../../providers/structured-agent-session-adapter'
import type { AgentSessionTurnCompletionEvent } from '#shared/agent-session/view/agent-session-turn-completion-wire'

export type SetupOptions = {
  thresholdTokens?: number
  minIntervalMs?: number
  omitThresholdSetting?: boolean
  asleep?: boolean
  enabled?: boolean
  idleFallbackMinutes?: number
  idleMinContextTokens?: number
  thresholdCompactionDelayMinutes?: number
  compactionRetryDelayMs?: number
  promptCacheClock?: () => AgentSessionPromptCacheClock | null
}

export async function setupContextCompaction(options: SetupOptions = {}) {
  const clock = { now: NOW }
  const logging = recordingStructuredAgentSessionLogger()
  const rig = await createQueuedMessageTestRig({
    now: () => clock.now,
    ...(options.promptCacheClock
      ? {
          wrapAdapter: (scripted: StructuredAgentSessionAdapter) => ({
            ...scripted,
            promptCacheClock: () => options.promptCacheClock?.() ?? null
          })
        }
      : {}),
    hostDeps: {
      logger: logging.logger,
      idleCompaction: {
        enabled: () => options.enabled ?? true,
        ...(options.omitThresholdSetting
          ? {}
          : {
              contextThresholdTokens: () =>
                options.thresholdTokens ?? DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS
            }),
        ...(options.minIntervalMs !== undefined
          ? { contextThresholdMinIntervalMs: () => options.minIntervalMs! }
          : {}),
        ...(options.idleFallbackMinutes !== undefined
          ? { idleFallbackMinutes: () => options.idleFallbackMinutes! }
          : {}),
        ...(options.idleMinContextTokens !== undefined
          ? { idleMinContextTokens: () => options.idleMinContextTokens! }
          : {}),
        ...(options.thresholdCompactionDelayMinutes !== undefined
          ? { thresholdCompactionDelayMinutes: () => options.thresholdCompactionDelayMinutes! }
          : {}),
        ...(options.compactionRetryDelayMs !== undefined
          ? { compactionRetryDelayMs: () => options.compactionRetryDelayMs! }
          : {})
      },
      ...(options.asleep
        ? {
            usageLimitAutoContinue: {
              isEnabled: () => true,
              isWorkspaceAsleep: () => true,
              subscribe: () => () => {}
            }
          }
        : {})
    }
  })
  await eventually(() =>
    expect(rig.host.collaboratorsForTests().sessions.get(SESSION)?.child?.phase).toBe('ready')
  )
  await rig.host.tabs.setSessionTabVisibility(SESSION, true)
  const completions: string[] = []
  const completionEvents: AgentSessionTurnCompletionEvent[] = []
  rig.host.subscribeTurnCompletions({
    id: 'test-observer',
    emit: (event: AgentSessionTurnCompletionEvent) => {
      if (event.type === 'completion') {
        completions.push(event.completion.turnId)
        completionEvents.push(event)
      }
    }
  })
  const fence = () => rig.store.getRecord(SESSION)!.lease.runtimeFence
  const publish = async (journal: ReturnType<typeof rig.journal>) => {
    rig.host.collaboratorsForTests().clientDelivery.publishJournal(SESSION, journal)
    await rig.host.collaboratorsForTests().clientDelivery.drainStatusWrites()
  }
  const reportUsage = (usedTokens: number, autoCompact: boolean) => ({
    window: { tokens: 1_000_000, capturedAt: clock.now },
    used: {
      kind: 'report' as const,
      model: 'claude',
      usedTokens,
      windowTokens: 1_000_000,
      percentage: Math.round(usedTokens / 10_000),
      ...(autoCompact ? { autoCompactAtTokens: 900_000 } : {}),
      categories: [],
      capturedAt: clock.now
    }
  })
  const estimateUsage = (usedTokens: number) => ({
    window: { tokens: 1_000_000, capturedAt: clock.now },
    used: {
      kind: 'estimate' as const,
      usage: {
        inputTokens: usedTokens,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        outputTokens: 0
      },
      capturedAt: clock.now
    }
  })
  const startTurn = async (name: string) => {
    const journal = rig.journal()
    await journal.appendItem(
      { provider: 'orca', clientMessageId: name },
      { kind: 'turn', turnId: name, providerTurnId: name, state: 'running', startedAt: clock.now },
      { fence: fence(), turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish(journal)
  }
  const completeTurn = async (
    name: string,
    usedTokens: number,
    options: {
      autoCompact?: boolean
      usedKind?: 'report' | 'estimate'
      completedAt?: number | null
      startedAt?: number
    } = {}
  ) => {
    const journal = rig.journal()
    const completedAt =
      options.completedAt === null ? undefined : (options.completedAt ?? clock.now)
    await journal.appendItem(
      { provider: 'orca', clientMessageId: name },
      {
        kind: 'turn',
        turnId: name,
        providerTurnId: name,
        state: 'completed',
        outcome: 'success',
        startedAt: options.startedAt ?? clock.now,
        ...(completedAt !== undefined ? { completedAt } : {}),
        contextUsage:
          options.usedKind === 'estimate'
            ? estimateUsage(usedTokens)
            : reportUsage(usedTokens, options.autoCompact !== false)
      },
      { fence: fence(), turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish(journal)
  }
  const writeReport = async (name: string, usedTokens: number, autoCompact: boolean) => {
    const journal = rig.journal()
    await journal.appendItem(
      { provider: 'orca', clientMessageId: name },
      {
        kind: 'turn',
        turnId: name,
        providerTurnId: name,
        state: 'completed',
        outcome: 'success',
        startedAt: clock.now,
        completedAt: clock.now,
        contextUsage: reportUsage(usedTokens, autoCompact)
      },
      { fence: fence(), turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish(journal)
  }
  const waitForCompletion = async (turnId: string) => {
    await eventually(() => expect(completions).toContain(turnId))
  }
  const waitForSkip = async (reason: string) => {
    await eventually(() =>
      expect(
        logging.entries.some(
          (entry) =>
            entry.fields.scope === 'compaction-audit' &&
            entry.message === 'compaction skipped' &&
            entry.fields.reason === reason
        )
      ).toBe(true)
    )
  }
  const finishCompaction = async (
    outcome: 'success' | 'failure' | 'cancellation' = 'success',
    failure?: AgentSessionFailureFact
  ) => {
    const command = rig.finishCompact(outcome, failure)
    const turnItemId = agentJournalItemKey(command.identity)
    const resultItemId = agentJournalItemKey(command.resultIdentity)
    // A retry may open its own command turn before this one's row is read; wait for this turn only.
    await eventually(async () => {
      const turn = readAgentJournalTurn(
        (await rig.journal().reads.itemBody(turnItemId)) ?? undefined
      )
      expect(turn?.state).toBe('completed')
      expect(readAgentJournalTurnOutcome(turn)).toBe(outcome)
      if (failure) {
        const result = await rig.journal().reads.itemBody(resultItemId)
        expect(result?.kind === 'status' ? result.failure?.kind : undefined).toBe(failure.kind)
      }
    })
  }
  const addPendingQuestion = async (name: string) => {
    const journal = rig.journal()
    await journal.appendItem(
      { provider: 'orca', clientMessageId: `question-${name}` },
      {
        kind: 'question',
        question: 'Continue?',
        options: [{ id: 'yes', label: 'Yes' }],
        resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
      },
      { fence: fence(), turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish(journal)
  }
  return {
    rig,
    clock,
    logging,
    completions,
    completionEvents,
    startTurn,
    completeTurn,
    addPendingQuestion,
    writeReport,
    waitForCompletion,
    waitForSkip,
    finishCompaction,
    publish,
    fence,
    audit: (message: string) =>
      logging.entries.filter(
        (entry) => entry.fields.scope === 'compaction-audit' && entry.message === message
      )
  }
}
