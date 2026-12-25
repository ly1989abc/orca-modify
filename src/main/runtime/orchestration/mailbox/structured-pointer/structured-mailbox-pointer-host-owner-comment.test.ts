import { afterEach, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createStructuredMailboxPointerHost } from './structured-mailbox-pointer-host'

afterEach(() => setStructuredAgentSessionHost(null))

function body(ownerComment: boolean): AgentJournalMessageItem {
  return {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Item changed.' }],
    from: {
      kind: 'agent',
      senders: [],
      orchestration: {
        message: 'mail-notice',
        mailbox: 'orca_session_id:s',
        dispatchId: null,
        messages: [
          {
            messageId: 'msg_item_e1',
            runId: '',
            from: 'orca:items',
            ownerSourced: true,
            ...(ownerComment ? { ownerComment: true as const } : {})
          }
        ]
      }
    }
  }
}

it('sends owner item comments as steer while other mail stays queued', async () => {
  const sent: { delivery?: string }[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sendAgentTurn calls only send and reads its ok/value.
  setStructuredAgentSessionHost({
    deps: { store: { getRecord: () => null } },
    agentRunning: () => false,
    send: async (
      _caller: unknown,
      request: { delivery?: string; envelope: { clientOperationId: string } }
    ) => {
      sent.push(request)
      return { ok: true, value: { clientMessageId: request.envelope.clientOperationId } }
    }
  } as never)
  const host = createStructuredMailboxPointerHost()
  const send = (ownerComment: boolean) =>
    host.send({
      sessionId: 's',
      dispatchId: null,
      operationId: 'op',
      expectedRuntimeFence: 1,
      body: body(ownerComment),
      stillOwed: () => true
    })
  await send(true)
  await send(false)
  expect(sent[0]).not.toHaveProperty('delivery')
  expect(sent[1]).toHaveProperty('delivery', 'queue-if-active')
})
