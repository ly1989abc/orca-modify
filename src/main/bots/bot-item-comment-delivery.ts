// How far an owner's item comment has travelled: owed mail, the chat's queue, the agent, or a bot reply.
import { botItemEventId } from '../../shared/bots/items/bot-items'
import type { BotItemCommentDelivery } from '../../shared/bots/bot-item-comment-delivery'
import { botItemMailIdForEvent } from '../../shared/bots/items/bot-item-note-runs'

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
