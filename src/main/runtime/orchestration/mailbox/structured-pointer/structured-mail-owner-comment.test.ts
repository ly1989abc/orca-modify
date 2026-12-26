import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { orchestrationMailNotice } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import { testOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/items/bot-item-mail-sender'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import type { StructuredMailboxPointerHost } from './structured-mailbox-pointer-host-contract'
import { OrchestrationStructuredMailboxPointerDelivery } from './structured-mailbox-pointer-delivery'

const SESSION = testOrcaSessionId('00000000-0000-4000-8000-000000000011')
const MAILBOX = `orca_session_id:${SESSION}`

type Card = {
  operationId: string
  body: AgentJournalMessageItem
  state: 'waiting' | 'accepted'
}

describe('structured mail: owner item comments', () => {
  let db: OrchestrationDb
  let cards: Card[]
  let queues: boolean

  const insert = (from: string, payload?: string, subject = 'mail') =>
    db.messages.insertMessage({
      from,
      to: MAILBOX,
      subject,
      type: 'status',
      ...(payload ? { payload, orcaAuthored: 'item-mail' as const } : {})
    }).id
  const ownerCommentMail = () =>
    insert(
      BOT_ITEM_MAIL_SENDER,
      JSON.stringify({
        ownerSourced: true,
        ownerComment: true,
        itemOwner: { botId: 'bot-1', name: 'Bot' },
        botItems: [{ uid: 'item-1', number: 1, eventId: 'e1', kind: 'commented' }]
      }),
      'owner commented'
    )
  const itemMail = () =>
    insert(
      BOT_ITEM_MAIL_SENDER,
      JSON.stringify({
        itemOwner: { botId: 'bot-1', name: 'Bot' },
        botItems: [{ uid: 'item-1', number: 1, eventId: 'e2', kind: 'status' }]
      }),
      'item changed'
    )
  const handed = () =>
    cards.map(
      ({ body }) =>
        orchestrationMailNotice(body.from)?.messages.map(({ messageId }) => messageId) ?? []
    )
  const host = (): StructuredMailboxPointerHost => ({
    send: async (input) => {
      const state = queues ? 'waiting' : 'accepted'
      cards.push({ operationId: input.operationId, body: input.body, state })
      input.admitted?.()
      return queues ? { kind: 'queued' } : { kind: 'sent', state: 'accepted' }
    },
    observe: async (_sessionId, operationId) => {
      const state = cards.find((card) => card.operationId === operationId)?.state
      return state === 'waiting' ? { kind: 'waiting' } : { kind: 'accepted' }
    },
    observeMail: async (attempt) => {
      const state = cards.find((card) => card.operationId === attempt.operation_id)?.state
      return {
        epoch: 'epoch-1',
        state: state === 'waiting' ? { kind: 'waiting' } : { kind: 'accepted' },
        body: null,
        withdrawal: 'unknown'
      }
    },
    wakeQueue: () => undefined,
    waitingCard: async (_sessionId, operationId) =>
      cards.some((card) => card.operationId === operationId && card.state === 'waiting'),
    withdraw: async () => ({ kind: 'accepted' }),
    idle: async () => false,
    currentFence: () => 1,
    watchJournal: () => () => undefined
  })
  const drain = async () => {
    await vi.advanceTimersByTimeAsync(0)
    for (let turn = 0; turn < 10; turn++) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(0)
    }
  }
  const delivery = () =>
    new OrchestrationStructuredMailboxPointerDelivery({
      getDb: () => db,
      getMessageWaiters: () => undefined,
      resolveStructuredTarget: (handle) =>
        handle === MAILBOX ? { sessionId: SESSION, dispatchId: null } : null,
      mailboxEnded: () => false,
      unresolvedCustody: () => 'elsewhere',
      getCliCommand: () => 'orca',
      senderSnapshot: () => ({ name: 'peer', agent: null }),
      host: host()
    })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    db = new OrchestrationDb(':memory:')
    cards = []
    queues = true
  })
  afterEach(() => {
    db.close()
    vi.useRealTimers()
  })

  it('admits an owner comment as its own card past a waiting card while other mail stays held', async () => {
    const lane = delivery()
    const first = insert('orca_session_id:peer', undefined, 'first')
    lane.deliverForHandle(MAILBOX)
    await drain()
    expect(handed()).toEqual([[first]])

    const owner = ownerCommentMail()
    lane.deliverForHandle(MAILBOX)
    await drain()
    expect(handed()).toEqual([[first], [owner]])

    const later = insert('orca_session_id:peer', undefined, 'later')
    lane.deliverForHandle(MAILBOX)
    await drain()
    expect(handed()).toEqual([[first], [owner]])
    expect(db.inbox.getMessageById(later)?.delivered_at).toBeNull()
  })

  it('puts the owner comment card ahead of ordinary item mail in the same batch', async () => {
    const lane = delivery()
    const ordinary = itemMail()
    const owner = ownerCommentMail()
    lane.deliverForHandle(MAILBOX)
    await drain()
    expect(handed()).toEqual([[owner]])
    expect(db.inbox.getMessageById(ordinary)?.delivered_at).toBeNull()
  })
})
