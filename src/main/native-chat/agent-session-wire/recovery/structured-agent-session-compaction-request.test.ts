import { describe, expect, it, vi } from 'vitest'
import { parseAgentSessionOperationTimestamp } from '../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import {
  sendStructuredAgentSessionCompaction,
  structuredCompactionOperationId,
  type StructuredCompactionRuntime
} from './structured-agent-session-compaction-request'
import { recordingStructuredAgentSessionLogger } from '../host/testing/structured-agent-session-logger.test-fixture'
import { HOST_TEST_NOW as NOW } from '../host/testing/structured-agent-session-host-test-data.test-fixture'

function sendRuntime(commandResult: unknown) {
  const logging = recordingStructuredAgentSessionLogger()
  const conversationCommand = vi.fn(async () => commandResult)
  const context = {
    now: () => NOW,
    deps: {
      logger: logging.logger,
      store: { getConversation: () => undefined }
    },
    sessions: new Map()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: send reads only ctx.now, logger, store.getConversation and sessions from this host double
  const runtime = {
    ctx: () => context,
    host: { conversationCommand, observeJournalPublications: () => () => {} },
    releaseAfter: new Map<string, 'sent' | 'running'>(),
    lastTriggerSource: new Map(),
    operationIds: new Map(),
    completionWaiters: new Map<string, () => void>(),
    cancel: vi.fn(),
    cancelReportWait: vi.fn(),
    cancelCompletionWait: vi.fn(),
    isDisposed: () => false
  } as unknown as StructuredCompactionRuntime
  return { runtime, logging }
}

describe('context-threshold compaction operation ids', () => {
  it('reuses one operation id for a turn without a timestamp and changes it for another turn', () => {
    const clock = { now: 1_766_000_000_000 }
    const runtime = {
      ctx: () => ({ now: () => clock.now }),
      operationIds: new Map<string, { turnId: string; operationId: string }>()
    }
    const first = structuredCompactionOperationId(runtime, {
      sessionId: 'session-a',
      turnId: 'turn-1'
    })
    clock.now += 60_000
    expect(
      structuredCompactionOperationId(runtime, { sessionId: 'session-a', turnId: 'turn-1' })
    ).toBe(first)
    expect(parseAgentSessionOperationTimestamp(first)).toBe(1_766_000_000_000)
    expect(
      structuredCompactionOperationId(runtime, { sessionId: 'session-a', turnId: 'turn-2' })
    ).not.toBe(first)
  })
})

describe('compaction send results', () => {
  it('keeps releaseAfter when the handover is unconfirmed', async () => {
    const { runtime, logging } = sendRuntime({
      ok: true,
      value: { command: 'compact', state: 'unknown', error: 'The command may not have run.' }
    })
    const result = await sendStructuredAgentSessionCompaction(runtime, 'session-a', {
      source: 'idle-ttl',
      idle: true,
      userSend: false,
      turnId: 'turn-1'
    })
    expect(result).toMatchObject({
      source: 'idle-ttl',
      state: 'unknown',
      started: true,
      error: 'The command may not have run.'
    })
    expect(runtime.releaseAfter.get('session-a')).toBe('sent')
    expect(runtime.lastTriggerSource.get('session-a')).toBe('idle-ttl')
    expect(
      logging.entries.some(
        (entry) =>
          entry.fields.scope === 'compaction-audit' &&
          entry.message === 'compaction request unconfirmed'
      )
    ).toBe(true)
  })

  it('uses the turn start time when the turn has no completion time', async () => {
    const { runtime } = sendRuntime({
      ok: true,
      value: { command: 'compact', state: 'completed' }
    })
    await sendStructuredAgentSessionCompaction(runtime, 'session-a', {
      source: 'cli',
      idle: false,
      userSend: true,
      turnId: 'turn-1',
      startedAt: NOW - 5 * 60_000
    })
    const params = vi.mocked(runtime.host.conversationCommand).mock.calls[0]?.[1]
    expect(parseAgentSessionOperationTimestamp(params!.envelope.clientOperationId)).toBe(
      NOW - 5 * 60_000
    )
  })

  it('treats a rejected command as a refusal and releases the idle agent', async () => {
    const { runtime, logging } = sendRuntime({
      ok: true,
      value: { command: 'compact', state: 'completed', error: "This command didn't run." }
    })
    const result = await sendStructuredAgentSessionCompaction(runtime, 'session-a', {
      source: 'cli',
      idle: false,
      userSend: true,
      turnId: 'turn-1'
    })
    expect(result).toMatchObject({
      source: 'cli',
      state: 'skipped',
      started: false,
      reason: 'refused',
      message: "This command didn't run."
    })
    expect(runtime.releaseAfter.has('session-a')).toBe(false)
    expect(runtime.lastTriggerSource.has('session-a')).toBe(false)
    expect(
      logging.entries.some(
        (entry) =>
          entry.fields.scope === 'compaction-audit' &&
          entry.message === 'compaction request refused'
      )
    ).toBe(true)
  })

  it('treats an RPC refusal as a refusal', async () => {
    const { runtime } = sendRuntime({
      ok: false,
      refusal: { code: 'agent_session_conflict', message: 'Another operation is running.' }
    })
    const result = await sendStructuredAgentSessionCompaction(runtime, 'session-a', {
      source: 'context-threshold',
      idle: true,
      userSend: false,
      turnId: 'turn-1'
    })
    expect(result).toMatchObject({
      source: 'context-threshold',
      state: 'skipped',
      started: false,
      reason: 'refused',
      message: 'Another operation is running.'
    })
    expect(runtime.releaseAfter.has('session-a')).toBe(false)
    expect(runtime.lastTriggerSource.has('session-a')).toBe(false)
  })
})
