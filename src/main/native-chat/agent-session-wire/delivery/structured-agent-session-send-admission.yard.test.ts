// A send whose caller withdrew it while the journal was busy must not be admitted, and the caller's
// own error must come back, not a journal write failure.
import { describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { admitStructuredAgentSessionSend } from './structured-agent-session-send-admission'

type Context = Parameters<typeof admitStructuredAgentSessionSend>[0]
type SendContext = Parameters<typeof admitStructuredAgentSessionSend>[1]

describe('send admission', () => {
  it('refuses inside the admission write when the caller withdrew the send', async () => {
    const committed: unknown[] = []
    const withdrawn = new Error('withdrawn')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: admission reads only these; the write runs its preparation before committing, as the SQL journal does
    const ctx = {
      sessionId: 's1',
      logger: { warn: () => {} },
      fence: 1,
      agent: 'claude',
      agents: { definition: () => undefined },
      journal: {
        write: async (operation: unknown, prepare: () => unknown) => {
          await prepare()
          committed.push(operation)
          return { value: { kind: 'admitted', value: { clientMessageId: 'm1' } } }
        }
      }
    } as unknown as SendContext
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: preparation past the caller's check reads the live session, which this chat no longer has
    const context = { deps: { store: {} }, sessions: new Map() } as unknown as Context

    await expect(
      admitStructuredAgentSessionSend(context, ctx, {
        envelope: { clientOperationId: 'm1' },
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Check' }] },
        admitting: () => {
          throw withdrawn
        }
      })
    ).rejects.toBe(withdrawn)
    expect(committed).toEqual([])
  })

  it('marks owner item comment mail to enter at the queue front, leaving other mail in order', async () => {
    const committed: unknown[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: admission reads only the journal write and these stubs.
    const ctx = {
      sessionId: 's1',
      logger: { warn: () => {} },
      fence: 1,
      agent: 'claude',
      agents: { definition: () => undefined },
      journal: {
        write: async (operation: unknown) => {
          committed.push(operation)
          return { value: { kind: 'admitted', value: { clientMessageId: 'm1' } } }
        }
      }
    } as unknown as SendContext
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the admission only reads the store record and live sessions.
    const context = { deps: { store: {} }, sessions: new Map() } as unknown as Context
    const mail = (ownerComment: boolean): AgentJournalMessageItem => ({
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Item changed.' }],
      from: {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: 'orca_session_id:s1',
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
    })
    const admit = async (body: AgentJournalMessageItem) => {
      committed.length = 0
      await admitStructuredAgentSessionSend(context, ctx, {
        envelope: { clientOperationId: 'op-1' },
        body
      })
      return committed[0]
    }

    expect(await admit(mail(true))).toMatchObject({ frontOfQueue: true })
    expect(await admit(mail(false))).not.toHaveProperty('frontOfQueue')
  })
})
