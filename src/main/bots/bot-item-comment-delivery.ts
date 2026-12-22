// How far an owner's item comment has travelled: owed mail, the chat's queue, the agent, or a bot reply.
import { botItemEventId } from '../../shared/bots/bot-items'
import type { BotItemCommentDelivery } from '../../shared/bots/bot-item-comment-delivery'
import { botItemMailIdForEvent } from '../../shared/bots/bot-item-note-runs'
import type SyncDatabase from '../sqlite/sync-database'
import { integer, optionalInteger, text } from './bot-items-rows'

export type BotItemOwnerCommentFact = {
  eventId: number
  /** The first mailed event id of this item's chat group: its mail id is named by this. */
  mailEventId: number
  mail: 'owed' | 'sent' | null
  /** The nearest later bot comment with no other owner comment between, if any. */
  repliedBy: number | null
}

export type BotItemCommentMessageState = {
  read: number | boolean
  delivered_at: string | null
}

export function ownerCommentDeliveryState(
  fact: Pick<BotItemOwnerCommentFact, 'mail' | 'repliedBy'>,
  message: BotItemCommentMessageState | null | undefined
): BotItemCommentDelivery {
  if (fact.repliedBy !== null) {
    return { state: 'replied', replyEventId: botItemEventId(fact.repliedBy) }
  }
  if (!message) {
    return { state: fact.mail === 'sent' ? 'queued' : 'owed' }
  }
  if (Number(message.read) === 1) {
    return { state: 'handled' }
  }
  return { state: message.delivered_at ? 'delivered' : 'queued' }
}

export function ownerCommentDeliveryMap(
  facts: readonly BotItemOwnerCommentFact[],
  messageOf: (messageId: string) => BotItemCommentMessageState | null | undefined
): Record<string, BotItemCommentDelivery> {
  return Object.fromEntries(
    facts.map((fact) => [
      botItemEventId(fact.eventId),
      ownerCommentDeliveryState(fact, messageOf(botItemMailIdForEvent(fact.mailEventId)))
    ])
  )
}

export function readOwnerCommentDeliveries(
  db: SyncDatabase,
  uid: string
): BotItemOwnerCommentFact[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.mail,
         (SELECT MIN(m.id) FROM item_events m
            JOIN items im ON im.uid = m.item_uid
           WHERE m.action = e.action AND im.chat_id = i.chat_id
             AND im.owner_bot_id = i.owner_bot_id AND m.mail IS NOT NULL) AS mail_event,
         (SELECT MIN(r.id) FROM item_events r
           WHERE r.item_uid = e.item_uid AND r.id > e.id AND r.kind = 'commented'
             AND json_extract(r.actor, '$.kind') = 'bot'
             AND NOT EXISTS (
               SELECT 1 FROM item_events o
                WHERE o.item_uid = e.item_uid AND o.id > e.id AND o.id < r.id
                  AND o.kind = 'commented'
                  AND json_extract(o.actor, '$.kind') = 'owner'
                  AND json_extract(o.actor, '$.person') IS NULL)) AS replied_by
       FROM item_events e JOIN items i ON i.uid = e.item_uid
       WHERE e.item_uid = ? AND e.kind = 'commented'
         AND json_extract(e.actor, '$.kind') = 'owner'
         AND json_extract(e.actor, '$.person') IS NULL
       ORDER BY e.id`
    )
    .all(uid)
  return rows.map((row) => {
    const eventId = integer(row, 'id')
    return {
      eventId,
      mailEventId: optionalInteger(row, 'mail_event') ?? eventId,
      mail: text(row, 'mail') === 'owed' ? 'owed' : text(row, 'mail') === 'sent' ? 'sent' : null,
      repliedBy: optionalInteger(row, 'replied_by')
    }
  })
}
