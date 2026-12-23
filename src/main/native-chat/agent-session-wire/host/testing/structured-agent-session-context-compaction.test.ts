import { expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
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

const MINUTE = 60_000
const HOUR = 60 * MINUTE

type SetupOptions = {
  thresholdTokens?: number
  minIntervalMs?: number
  asleep?: boolean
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
        enabled: () => true,
        contextThresholdTokens: () =>
          options.thresholdTokens ?? DEFAULT_CONTEXT_THRESHOLD_COMPACTION_TOKENS,
        ...(options.minIntervalMs !== undefined
          ? { contextThresholdMinIntervalMs: () => options.minIntervalMs! }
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
  await rig.host.setSessionTabVisibility(SESSION, true)
  const completions: string[] = []
  rig.host.subscribeTurnCompletions({
    id: 'test-observer',
    emit: (event: AgentSessionTurnCompletionEvent) => {
      if (event.type === 'completion') {
        completions.push(event.completion.turnId)
      }
    }
  })
  const fence = () => rig.store.getRecord(SESSION)!.lease.runtimeFence
  const publish = async (journal: ReturnType<typeof rig.journal>) => {
    rig.host.collaboratorsForTests().clientDelivery.publishJournal(SESSION, journal)
    await rig.host.collaboratorsForTests().clientDelivery.drainStatusWrites()
  }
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
    options: { autoCompact?: boolean } = {}
  ) => {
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
        contextUsage: {
          window: { tokens: 1_000_000, capturedAt: clock.now },
          used: {
            kind: 'report',
            model: 'claude',
            usedTokens,
            windowTokens: 1_000_000,
            percentage: Math.round(usedTokens / 10_000),
            ...(options.autoCompact === false ? {} : { autoCompactAtTokens: 900_000 }),
            categories: [],
            capturedAt: clock.now
          }
        }
      },
      { fence: fence(), turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await publish(journal)
  }
  const waitForCompletion = async (turnId: string) => {
    await eventually(() => expect(completions).toContain(turnId))
    // The threshold check runs asynchronously after completion fans out.
    await new Promise((resolve) => setTimeout(resolve, 75))
  }
  const finishCompaction = async () => {
    rig.finishCompact()
    await eventually(async () => {
      await rig.host.collaboratorsForTests().clientDelivery.drainStatusWrites()
      const newest = await rig.journal().reads.newestTurn()
      expect(newest?.turnId.startsWith('compact:')).toBe(true)
      expect(newest?.state).toBe('completed')
    })
  }
  return {
    rig,
    clock,
    logging,
    completions,
    startTurn,
    completeTurn,
    waitForCompletion,
    finishCompaction,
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
    expect(ctx.rig.compact.mock.calls[0]?.[0].command.idle).toBe(true)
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

it('leaves context below the threshold, disabled thresholds and non-idle chats alone', async () => {
  const below = await setup({ thresholdTokens: 250_000 })
  try {
    await below.startTurn('turn-below')
    await below.completeTurn('turn-below', 200_000)
    await below.waitForCompletion('turn-below')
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
    await asleep.waitForCompletion('turn-asleep')
    expect(asleep.rig.compact).not.toHaveBeenCalled()
  } finally {
    await asleep.rig.dispose()
  }

  const autoCompactOff = await setup({ thresholdTokens: 250_000 })
  try {
    await autoCompactOff.startTurn('turn-no-auto-compact')
    await autoCompactOff.completeTurn('turn-no-auto-compact', 900_000, { autoCompact: false })
    await autoCompactOff.waitForCompletion('turn-no-auto-compact')
    expect(autoCompactOff.rig.compact).not.toHaveBeenCalled()
  } finally {
    await autoCompactOff.rig.dispose()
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
    await ctx.waitForCompletion('turn-2')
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
    await ctx.waitForCompletion('turn-cooldown')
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
    expect(ctx.audit('compaction requested')[0]?.fields).toMatchObject({ source: 'idle-ttl' })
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

    const second = await ctx.rig.host.requestCompaction(SESSION, { idle: true })
    expect(second).toMatchObject({
      command: 'compact',
      source: 'cli',
      state: 'skipped',
      started: false,
      alreadyCompacted: true,
      reason: 'alreadyCompacted'
    })
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)

    await ctx.finishCompaction()
    const third = await ctx.rig.host.requestCompaction(SESSION)
    expect(third).toMatchObject({ state: 'skipped', alreadyCompacted: true })
    expect(ctx.rig.compact).toHaveBeenCalledTimes(1)
  } finally {
    await ctx.rig.dispose()
  }
})
