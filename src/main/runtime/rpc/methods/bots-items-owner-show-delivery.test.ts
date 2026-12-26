import { afterEach, expect, it } from 'vitest'
import { makeTestBot } from '../../../bots/core/bot.test-fixture'
import { BotItemsStore } from '../../../bots/items/bot-items-store'
import type { BotItemBotActor } from '../../../bots/items/bot-items-input'
import type { BotItemRecord } from '../../../bots/items/bot-items-schema'
import { eventViewOf } from '../../../bots/items/bot-items-rows'
import { botItemMailIdForEvent } from '../../../../shared/bots/items/bot-item-note-runs'
import { botItemEventId } from '../../../../shared/bots/items/bot-items'
import { OrchestrationDb } from '../../../runtime/orchestration/db/orchestration-db'
import { BOT_ITEMS_OWNER_METHODS } from './bots-items-owner-methods'
import type { RpcContext } from '../core'

const AGENT: BotItemBotActor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' }
const OWNER = { kind: 'owner' } as const
const BOT = makeTestBot({ id: 'bot-1' })

const stores: BotItemsStore[] = []
const dbs: OrchestrationDb[] = []
afterEach(() => {
  stores.splice(0).forEach((store) => store.dispose())
  dbs.splice(0).forEach((db) => db.close())
})

it('reports each owner comment delivery state from the item events and orchestration message', async () => {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const db = new OrchestrationDb(':memory:')
  dbs.push(db)
  const { uid } = store.add(
    {
      ownerBotId: BOT.id,
      chatId: 'chat-1',
      source: { kind: 'home', title: null },
      title: 'Check progress',
      status: 'working',
      links: []
    },
    AGENT
  )
  const comment = store.ownerComment(uid, 'How is it going?', OWNER)
  const eventId = comment.eventId!
  const view = (record: BotItemRecord) => ({ ...record, number: record.number })
  const runtime = {
    bots: { assertEnabled: () => {}, list: () => [BOT] },
    botItems: {
      store: () => store,
      views: async (records: readonly BotItemRecord[]) => records.map(view),
      events: async (itemUid: string, after: number, limit: number) =>
        store.events(itemUid, after, limit).map(eventViewOf),
      eventsBefore: async (itemUid: string, before: number, limit: number) =>
        store.eventsBefore(itemUid, before, limit).map(eventViewOf)
    },
    getOrchestrationDb: () => db,
    getExistingOrchestrationDb: () => db
  }
  const show = BOT_ITEMS_OWNER_METHODS.find((entry) => entry.name === 'bots.items.owner.show')!
  const params = show.params.parse({ botId: BOT.id, item: '1', newest: true })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these runtime parts.
  const context = { runtime } as unknown as RpcContext
  const key = botItemEventId(eventId)

  expect((await show.handler(params, context)).commentDelivery).toEqual({
    [key]: { state: 'owed' }
  })

  store.markMailSent(
    store.owedMail(0).mails.flatMap((mail) => mail.changes.map(({ event }) => event.id))
  )
  db.messages.insertMessage({
    id: botItemMailIdForEvent(eventId),
    from: 'orca:items',
    to: 'orca_session_id:chat-1',
    subject: 'owner commented',
    orcaAuthored: 'item-mail'
  })
  expect((await show.handler(params, context)).commentDelivery).toEqual({
    [key]: { state: 'queued' }
  })

  db.db
    .prepare(`UPDATE messages SET delivered_at = datetime('now') WHERE id = ?`)
    .run(botItemMailIdForEvent(eventId))
  expect((await show.handler(params, context)).commentDelivery).toEqual({
    [key]: { state: 'delivered' }
  })

  db.db.prepare(`UPDATE messages SET read = 1 WHERE id = ?`).run(botItemMailIdForEvent(eventId))
  expect((await show.handler(params, context)).commentDelivery).toEqual({
    [key]: { state: 'handled' }
  })

  const reply = store.comment(uid, 'On it.', AGENT)
  expect((await show.handler(params, context)).commentDelivery).toEqual({
    [key]: { state: 'replied', replyEventId: botItemEventId(reply.eventId!) }
  })
})
