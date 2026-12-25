import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  call,
  clearStructuredHostStub,
  hostCalls,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import {
  SESSION,
  STRUCTURED_CLIENT
} from '../protocol/structured-agent-session-rpc-client.test-fixture'

beforeEach(() => {
  setStructuredAgentSessionHost(hostStub())
})

afterEach(() => {
  clearStructuredHostStub()
})

it('compacts the named chat and forwards the idle flag', async () => {
  hostCalls.requestCompaction = vi.fn(async () => ({
    command: 'compact',
    source: 'cli',
    state: 'completed',
    started: true
  }))

  await expect(
    call('agentSession.compact', { sessionId: SESSION, idle: true }, STRUCTURED_CLIENT)
  ).resolves.toMatchObject({
    ok: true,
    result: { command: 'compact', source: 'cli', state: 'completed', started: true }
  })
  expect(hostCalls.requestCompaction).toHaveBeenCalledWith(SESSION, { idle: true })
})

it('requires a structured-session capable client', async () => {
  await expect(
    call(
      'agentSession.compact',
      { sessionId: SESSION },
      { clientKind: 'runtime', clientCapabilities: [] }
    )
  ).resolves.toMatchObject({
    ok: false,
    error: {
      message: 'structured_agent_session_unsupported',
      data: { refusal: { code: 'structured_agent_session_unsupported' } }
    }
  })
  expect(hostCalls.requestCompaction).not.toHaveBeenCalled()
})
