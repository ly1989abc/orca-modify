import { expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { structuredAgentSessionCommandTurn } from '../../../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import type { AgentSessionPromptCacheClock } from '../../recovery/structured-agent-session-idle-compaction'
import type { AgentSessionCompactionResult } from '../../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import { DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS } from '../../recovery/structured-agent-session-compaction-policy'
import {
  HOST_TEST_NOW as NOW,
  HOST_TEST_SESSION as SESSION
} from './structured-agent-session-host-test-data.test-fixture'
import { createQueuedMessageTestRig } from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'
import { recordingStructuredAgentSessionLogger } from './structured-agent-session-logger.test-fixture'
import type { StructuredAgentSessionAdapter } from '../../providers/structured-agent-session-adapter'
import type { AgentSessionTurnCompletionEvent } from '../../../../../shared/agent-session/view/agent-session-turn-completion-wire'
import { structuredAgentsDeclaringNothing } from '../../providers/testing/structured-agent-session-adapter-router.test-fixture'
import { CLAUDE_STRUCTURED_AGENT } from '../../../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../../../codex/structured/launch/codex-structured-agent-definition'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

type SetupOptions = {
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

async function setup(options: SetupOptions = {}) {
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
  const finishCompaction = async (outcome: 'success' | 'failure' = 'success') => {
    rig.finishCompact(outcome)
    await eventually(async () => {
      await rig.host.collaboratorsForTests().clientDelivery.drainStatusWrites()
      const newest = await rig.journal().reads.newestTurn()
      expect(newest?.turnId.startsWith('compact:')).toBe(true)
      expect(newest?.state).toBe('completed')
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

it('compacts an idle chat once its context reaches the threshold and audits the trigger', async () => {
  const ctx = await setup({ thresholdTokens: 250_000 })
  try {
    await ctx.startTurn('turn-high')
    await ctx.completeTurn('turn-high', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    await eventually(() => expect(ctx.audit('compaction requested')).toHaveLength(1))
    expect(ctx.audit('compaction requested')[0]?.fields).toMatchObject({
      source: 'context-threshold',
      usedTokens: 300_000,
      thresholdTokens: 250_000
    })
    await eventually(() => expect(ctx.audit('compaction request completed')).toHaveLength(1))
  } finally {
    await ctx.rig.dispose()
  }
})

it('defaults the threshold to 250k tokens and the cooldown to two hours', async () => {
  const ctx = await setup({ omitThresholdSetting: true })
  try {
    await ctx.startTurn('turn-default-below')
    await ctx.completeTurn('turn-default-below', 200_000)
    await ctx.waitForSkip('belowThreshold')
    await ctx.startTurn('turn-default-high')
    await ctx.completeTurn('turn-default-high', 250_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    ctx.clock.now = NOW + HOUR
    await ctx.startTurn('turn-default-cooldown')
    await ctx.completeTurn('turn-default-cooldown', 300_000)
    await ctx.waitForSkip('cooldown')
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)
  } finally {
    await ctx.rig.dispose()
  }
})

it('audits the provider compaction row size after an idle compaction', async () => {
  const ctx = await setup({ thresholdTokens: 250_000 })
  try {
    await ctx.startTurn('turn-audit')
    await ctx.completeTurn('turn-audit', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    const command = ctx.rig.compact.mock.calls[0]![0].command
    const journal = ctx.rig.journal()
    await journal.appendItem(
      structuredAgentSessionCommandTurn(command.clientMessageId).resultIdentity,
      {
        kind: 'status',
        text: 'Context compacted',
        presentation: 'compaction',
        compaction: { tokensBefore: 300_000, tokensAfter: 12_000 }
      },
      {
        fence: ctx.fence(),
        turnScope: { kind: 'turn', turnItemId: agentJournalItemKey(command.identity) }
      }
    )
    await ctx.publish(journal)
    await ctx.finishCompaction()
    await eventually(() => expect(ctx.audit('compaction completed')).toHaveLength(1))
    expect(ctx.audit('compaction completed')[0]?.fields).toMatchObject({
      source: 'context-threshold',
      usedTokensAfter: 12_000
    })
  } finally {
    await ctx.rig.dispose()
  }
})

it('leaves context below the threshold, disabled thresholds and non-idle chats alone', async () => {
  const below = await setup({ thresholdTokens: 250_000 })
  try {
    await below.startTurn('turn-below')
    await below.completeTurn('turn-below', 200_000)
    await below.waitForSkip('belowThreshold')
    expect(below.rig.compact).not.toHaveBeenCalled()
    expect(below.audit('compaction requested')).toEqual([])
  } finally {
    await below.rig.dispose()
  }

  const disabled = await setup({ thresholdTokens: 0 })
  try {
    await disabled.startTurn('turn-disabled')
    await disabled.completeTurn('turn-disabled', 900_000)
    await disabled.waitForCompletion('turn-disabled')
    expect(disabled.rig.compact).not.toHaveBeenCalled()
  } finally {
    await disabled.rig.dispose()
  }

  const asleep = await setup({ thresholdTokens: 250_000, asleep: true })
  try {
    await asleep.startTurn('turn-asleep')
    await asleep.completeTurn('turn-asleep', 900_000)
    await asleep.waitForSkip('asleep')
    expect(asleep.rig.compact).not.toHaveBeenCalled()
  } finally {
    await asleep.rig.dispose()
  }

  const autoCompactOff = await setup({ thresholdTokens: 250_000 })
  try {
    await autoCompactOff.startTurn('turn-no-auto-compact')
    await autoCompactOff.completeTurn('turn-no-auto-compact', 900_000, { autoCompact: false })
    await autoCompactOff.waitForSkip('autoCompactOff')
    expect(autoCompactOff.rig.compact).not.toHaveBeenCalled()
  } finally {
    await autoCompactOff.rig.dispose()
  }
})

it('waits for a context report before threshold compaction and skips when Claude auto-compact is off', async () => {
  const estimateOff = await setup({ thresholdTokens: 250_000 })
  try {
    await estimateOff.startTurn('turn-estimate-off')
    await estimateOff.completeTurn('turn-estimate-off', 300_000, { usedKind: 'estimate' })
    await eventually(() => expect(estimateOff.audit('compaction deferred')).toHaveLength(1))
    expect(estimateOff.rig.compact).not.toHaveBeenCalled()
    await estimateOff.writeReport('turn-estimate-off', 300_000, false)
    await estimateOff.waitForSkip('autoCompactOff')
    expect(estimateOff.rig.compact).not.toHaveBeenCalled()
  } finally {
    await estimateOff.rig.dispose()
  }

  const estimateOn = await setup({ thresholdTokens: 250_000 })
  try {
    await estimateOn.startTurn('turn-estimate-on')
    await estimateOn.completeTurn('turn-estimate-on', 300_000, { usedKind: 'estimate' })
    await eventually(() => expect(estimateOn.audit('compaction deferred')).toHaveLength(1))
    expect(estimateOn.rig.compact).not.toHaveBeenCalled()
    await estimateOn.writeReport('turn-estimate-on', 300_000, true)
    await eventually(() => expect(estimateOn.rig.compact).toHaveBeenCalledTimes(1))
    expect(estimateOn.audit('compaction requested')[0]?.fields).toMatchObject({
      source: 'context-threshold',
      usedTokens: 300_000
    })
  } finally {
    await estimateOn.rig.dispose()
  }
})

it('does not compact the compaction command turn again and respects the minimum interval', async () => {
  const ctx = await setup({ thresholdTokens: 250_000 })
  try {
    await ctx.startTurn('turn-1')
    await ctx.completeTurn('turn-1', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    await ctx.finishCompaction()
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)

    ctx.clock.now = NOW + HOUR
    await ctx.startTurn('turn-2')
    await ctx.completeTurn('turn-2', 300_000)
    await ctx.waitForSkip('cooldown')
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)

    ctx.clock.now = NOW + 3 * HOUR
    await ctx.startTurn('turn-3')
    await ctx.completeTurn('turn-3', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(2))
  } finally {
    await ctx.rig.dispose()
  }
})

it('records a failed threshold compaction and waits before retrying', async () => {
  const ctx = await setup({ thresholdTokens: 250_000 })
  try {
    const spy = vi
      .spyOn(ctx.rig.host, 'conversationCommand')
      .mockRejectedValueOnce(new Error('compaction unavailable'))
    await ctx.startTurn('turn-fail')
    await ctx.completeTurn('turn-fail', 300_000)
    await eventually(() => expect(spy).toHaveBeenCalledTimes(1))
    await eventually(() => expect(ctx.audit('compaction request failed')).toHaveLength(1))

    ctx.clock.now = NOW + HOUR
    await ctx.startTurn('turn-cooldown')
    await ctx.completeTurn('turn-cooldown', 300_000)
    await ctx.waitForSkip('cooldown')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(ctx.rig.compact).not.toHaveBeenCalled()

    ctx.clock.now = NOW + 3 * HOUR
    await ctx.startTurn('turn-retry')
    await ctx.completeTurn('turn-retry', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    spy.mockRestore()
  } finally {
    await ctx.rig.dispose()
  }
})

it('still runs the one-hour idle compaction when the context threshold is off', async () => {
  const requestedAt = NOW - 0.9 * HOUR + 50
  const ctx = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => ({
      requestedAt,
      ttlMs: HOUR,
      contextTokens: 300_000
    })
  })
  try {
    await ctx.startTurn('turn-idle-ttl')
    await ctx.completeTurn('turn-idle-ttl', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    expect(ctx.rig.compact.mock.calls[0]?.[0].command.idle).toBe(true)
    await eventually(() => expect(ctx.audit('compaction requested')).toHaveLength(1))
    expect(ctx.audit('compaction requested')[0]?.fields).toMatchObject({
      source: 'idle-ttl',
      branch: 'known-ttl-90%'
    })
  } finally {
    await ctx.rig.dispose()
  }
})

it('keeps the agent release after an unconfirmed idle compaction and releases it when work stops', async () => {
  const requestedAt = NOW - 0.9 * HOUR + 150
  const ctx = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => ({ requestedAt, ttlMs: HOUR, contextTokens: 300_000 })
  })
  try {
    const release = vi.spyOn(ctx.rig.host, 'releaseIdleSession').mockResolvedValue(undefined)
    await ctx.startTurn('turn-idle-unknown')
    await ctx.completeTurn('turn-idle-unknown', 300_000)
    await ctx.waitForCompletion('turn-idle-unknown')
    // Idle compaction starts an agent only when none is running.
    ctx.rig.host.collaboratorsForTests().sessions.get(SESSION)!.child = null
    const command = vi.spyOn(ctx.rig.host, 'conversationCommand').mockResolvedValueOnce({
      ok: true,
      replayed: false,
      fence: 1,
      cursor: { epoch: 'epoch-1', sequence: 0 },
      value: { command: 'compact', state: 'unknown', error: 'The command may not have run.' }
    })
    await eventually(() => expect(command).toHaveBeenCalledTimes(1))
    await eventually(() => expect(ctx.audit('compaction request unconfirmed')).toHaveLength(1))
    expect(ctx.logging.entries.some((e) => e.message === 'idle compaction was not sent')).toBe(
      false
    )

    await ctx.startTurn('turn-observed')
    await eventually(() => expect(ctx.rig.host.readStatusSummary(SESSION)?.status).toBe('working'))
    await ctx.completeTurn('turn-observed', 100_000)
    await eventually(() => expect(release).toHaveBeenCalledWith(SESSION))
    command.mockRestore()
  } finally {
    await ctx.rig.dispose()
  }
})

it('compacts once per turn from a CLI request and reports an already compacted chat', async () => {
  const ctx = await setup({ thresholdTokens: 0 })
  try {
    await ctx.startTurn('turn-cli')
    const running = await ctx.rig.host.requestCompaction(SESSION)
    expect(running).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'skipped',
      started: false,
      reason: 'turnActive'
    })

    await ctx.completeTurn('turn-cli', 100_000)
    await ctx.waitForCompletion('turn-cli')
    const first: AgentSessionCompactionResult = await ctx.rig.host.requestCompaction(SESSION, {
      idle: true
    })
    expect(first).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'completed',
      started: true
    })
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    expect(ctx.rig.compact.mock.calls[0]?.[0].command.idle).toBe(true)

    const whileRunning = await ctx.rig.host.requestCompaction(SESSION, { idle: true })
    expect(whileRunning).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'skipped',
      started: false,
      reason: 'turnActive'
    })
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)

    await ctx.finishCompaction()
    const afterDone = await ctx.rig.host.requestCompaction(SESSION)
    expect(afterDone).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'skipped',
      started: false,
      alreadyCompacted: true,
      reason: 'alreadyCompacted'
    })
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)
  } finally {
    await ctx.rig.dispose()
  }
})

it('retries a failed compaction command turn instead of reporting it already compacted', async () => {
  const ctx = await setup({ thresholdTokens: 0 })
  try {
    await ctx.startTurn('turn-failed-command')
    await ctx.completeTurn('turn-failed-command', 100_000)
    await ctx.waitForCompletion('turn-failed-command')
    const first = await ctx.rig.host.requestCompaction(SESSION)
    expect(first).toMatchObject({ state: 'completed', started: true })
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))

    await ctx.finishCompaction('failure')
    const retry = await ctx.rig.host.requestCompaction(SESSION)
    expect(retry).toMatchObject({ state: 'completed', started: true })
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(2))
  } finally {
    await ctx.rig.dispose()
  }
})

it('reports a provider without compact capability as refused', async () => {
  const logging = recordingStructuredAgentSessionLogger()
  const rig = await createQueuedMessageTestRig({
    agent: 'claude',
    hostDeps: {
      logger: logging.logger,
      agents: structuredAgentsDeclaringNothing([CLAUDE_STRUCTURED_AGENT, CODEX_STRUCTURED_AGENT])
    }
  })
  try {
    await eventually(() =>
      expect(rig.host.collaboratorsForTests().sessions.get(SESSION)?.child?.phase).toBe('ready')
    )
    await rig.host.tabs.setSessionTabVisibility(SESSION, true)
    const journal = rig.journal()
    const fence = rig.store.getRecord(SESSION)!.lease.runtimeFence
    const publish = async () => {
      rig.host.collaboratorsForTests().clientDelivery.publishJournal(SESSION, journal)
      await rig.host.collaboratorsForTests().clientDelivery.drainStatusWrites()
    }
    await journal.appendItem(
      { provider: 'orca', clientMessageId: 'turn-refused' },
      {
        kind: 'turn',
        turnId: 'turn-refused',
        providerTurnId: 'turn-refused',
        state: 'running',
        startedAt: NOW
      },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish()
    await journal.appendItem(
      { provider: 'orca', clientMessageId: 'turn-refused' },
      {
        kind: 'turn',
        turnId: 'turn-refused',
        providerTurnId: 'turn-refused',
        state: 'completed',
        outcome: 'success',
        startedAt: NOW,
        completedAt: NOW
      },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish()
    const result = await rig.host.requestCompaction(SESSION)
    expect(result).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'skipped',
      started: false,
      reason: 'refused'
    })
    expect(result.message).toBeTruthy()
    expect(
      logging.entries.filter(
        (entry) =>
          entry.fields.scope === 'compaction-audit' &&
          entry.message === 'compaction request refused'
      )
    ).toHaveLength(1)
  } finally {
    await rig.dispose()
  }
})

it('compacts a TTL-unknown chat after the idle fallback floor and records the branch and dueAt', async () => {
  const ctx = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    idleFallbackMinutes: 0.001,
    idleMinContextTokens: 250_000
  })
  try {
    await ctx.startTurn('turn-unknown')
    await ctx.completeTurn('turn-unknown', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    expect(ctx.rig.compact.mock.calls[0]?.[0].command.idle).toBe(true)
    await eventually(() => expect(ctx.audit('compaction armed')).toHaveLength(1))
    expect(ctx.audit('compaction armed')[0]?.fields).toMatchObject({
      source: 'idle-ttl',
      branch: 'unknown-ttl-floor'
    })
    await eventually(() => expect(ctx.audit('compaction requested')).toHaveLength(1))
    expect(ctx.audit('compaction requested')[0]?.fields).toMatchObject({
      source: 'idle-ttl',
      branch: 'unknown-ttl-floor',
      usedTokens: 300_000
    })
    expect(typeof ctx.audit('compaction requested')[0]?.fields.dueAt).toBe('number')
  } finally {
    await ctx.rig.dispose()
  }
})

it('leaves the idle fallback off at 0 and below the minimum context floor', async () => {
  const off = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    idleFallbackMinutes: 0,
    idleMinContextTokens: 250_000
  })
  try {
    await off.startTurn('turn-fallback-off')
    await off.completeTurn('turn-fallback-off', 900_000)
    await off.waitForSkip('fallbackOff')
    expect(off.rig.compact).not.toHaveBeenCalled()
  } finally {
    await off.rig.dispose()
  }
  const below = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    idleFallbackMinutes: 0.001,
    idleMinContextTokens: 400_000
  })
  try {
    await below.startTurn('turn-fallback-below')
    await below.completeTurn('turn-fallback-below', 300_000)
    await below.waitForSkip('belowThreshold')
    expect(below.rig.compact).not.toHaveBeenCalled()
  } finally {
    await below.rig.dispose()
  }
})

it('applies the minimum interval setting to idle compaction', async () => {
  let requestedAt = NOW - 0.9 * HOUR + 50
  const ctx = await setup({
    thresholdTokens: 0,
    minIntervalMs: 2 * HOUR,
    promptCacheClock: () => ({ requestedAt, ttlMs: HOUR, contextTokens: 300_000 })
  })
  try {
    await ctx.startTurn('turn-idle-1')
    await ctx.completeTurn('turn-idle-1', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    await ctx.finishCompaction()
    await ctx.startTurn('turn-idle-2')
    await ctx.completeTurn('turn-idle-2', 300_000)
    await eventually(() =>
      expect(
        ctx
          .audit('compaction skipped')
          .some(
            (entry) => entry.fields.reason === 'cooldown' && entry.fields.branch === 'known-ttl-90%'
          )
      ).toBe(true)
    )
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)
    ctx.clock.now = NOW + 3 * HOUR
    requestedAt = ctx.clock.now - 0.9 * HOUR + 50
    await ctx.startTurn('turn-idle-3')
    await ctx.completeTurn('turn-idle-3', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(2))
  } finally {
    await ctx.rig.dispose()
  }
})

it('backstops an awaiting-user chat over the model auto-compact threshold after the configured delay', async () => {
  const ctx = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    thresholdCompactionDelayMinutes: 0.001
  })
  try {
    await ctx.startTurn('turn-awaiting')
    await ctx.addPendingQuestion('turn-awaiting')
    await ctx.completeTurn('turn-awaiting', 950_000)
    await ctx.waitForCompletion('turn-awaiting')
    expect(ctx.completionEvents.at(-1)).toMatchObject({
      type: 'completion',
      completion: { awaitingUser: true }
    })
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    expect(ctx.rig.compact.mock.calls[0]?.[0].command.idle).toBe(true)
    const armed = ctx
      .audit('compaction armed')
      .find((entry) => entry.fields.branch === 'threshold-backstop')
    expect(armed?.fields).toMatchObject({
      source: 'context-threshold',
      branch: 'threshold-backstop',
      usedTokens: 950_000,
      thresholdTokens: 900_000
    })
    expect(armed?.fields.dueAt).toBe(NOW + 0.001 * MINUTE)
    await eventually(() => expect(ctx.audit('compaction requested')).toHaveLength(1))
    expect(ctx.audit('compaction requested')[0]?.fields).toMatchObject({
      source: 'context-threshold',
      branch: 'threshold-backstop',
      usedTokens: 950_000,
      thresholdTokens: 900_000
    })
  } finally {
    await ctx.rig.dispose()
  }
})

it('does not run the threshold backstop when model auto-compaction is off or context is below it', async () => {
  const off = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    thresholdCompactionDelayMinutes: 0.001
  })
  try {
    await off.startTurn('turn-backstop-off')
    await off.addPendingQuestion('turn-backstop-off')
    await off.completeTurn('turn-backstop-off', 950_000, { autoCompact: false })
    await off.waitForSkip('autoCompactOff')
    expect(off.rig.compact).not.toHaveBeenCalled()
  } finally {
    await off.rig.dispose()
  }
  const below = await setup({
    thresholdTokens: 0,
    promptCacheClock: () => null,
    thresholdCompactionDelayMinutes: 0.001
  })
  try {
    await below.startTurn('turn-backstop-below')
    await below.addPendingQuestion('turn-backstop-below')
    await below.completeTurn('turn-backstop-below', 500_000)
    await below.waitForSkip('belowThreshold')
    expect(below.rig.compact).not.toHaveBeenCalled()
  } finally {
    await below.rig.dispose()
  }
})

it('retries a failed automatic compaction with a fresh operation until attempts run out', async () => {
  const ctx = await setup({ thresholdTokens: 250_000, compactionRetryDelayMs: 20 })
  try {
    await ctx.startTurn('turn-retry')
    await ctx.completeTurn('turn-retry', 300_000)
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(1))
    await ctx.finishCompaction('failure')
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(2))
    await eventually(() => expect(ctx.audit('compaction retry scheduled')).toHaveLength(1))
    await ctx.finishCompaction('failure')
    await eventually(() => expect(ctx.rig.compact).toHaveBeenCalledTimes(3))
    await ctx.finishCompaction('failure')
    await eventually(() => expect(ctx.audit('compaction retries exhausted')).toHaveLength(1))
    expect(ctx.rig.compact).toHaveBeenCalledTimes(3)
  } finally {
    await ctx.rig.dispose()
  }
})
