import { type Dispatch, type SetStateAction, useEffect } from 'react'
import type { BotItemCommentDelivery } from '../../../../../shared/bots/bot-item-comment-delivery'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import { mergeBotItemEvents } from '../../../../../shared/bots/items/bot-item-merge'

export function mergeBotItemCommentDelivery(
  previous: Readonly<Record<string, BotItemCommentDelivery>>,
  incoming: Readonly<Record<string, BotItemCommentDelivery>> | undefined
): Readonly<Record<string, BotItemCommentDelivery>> {
  return incoming ? { ...previous, ...incoming } : previous
}

/** Polls while any owner comment's delivery is not terminal (replied). */
export function useBotItemCommentDeliveryPolling(
  commentDelivery: Readonly<Record<string, BotItemCommentDelivery>> | undefined,
  attempt: number,
  bumpAttempt: Dispatch<SetStateAction<number>>
): void {
  const pending = Object.values(commentDelivery ?? {}).some(
    (delivery) => delivery.state !== 'replied'
  )
  useEffect(() => {
    if (!pending) {
      return
    }
    const timer = setTimeout(() => bumpAttempt((value) => value + 1), 4_000)
    return () => clearTimeout(timer)
  }, [attempt, bumpAttempt, pending])
}

export type BotItemViewLoaded = {
  item: BotItem
  events: BotItemEvent[]
  earlierCursor: string | null
  eventsRead: boolean
  commentDelivery: Readonly<Record<string, BotItemCommentDelivery>>
}

/** A re-read that changed nothing keeps the shown state, so the open item doesn't redraw. */
export function withBotItemChanges(
  prev: BotItemViewLoaded | null,
  item: BotItem,
  added: BotItemEvent[],
  commentDelivery: Readonly<Record<string, BotItemCommentDelivery>>
): BotItemViewLoaded | null {
  if (!prev) {
    return prev
  }
  const events = added.length > 0 ? mergeBotItemEvents(prev.events, added) : prev.events
  const sameItem = JSON.stringify(item) === JSON.stringify(prev.item)
  const sameDelivery = JSON.stringify(commentDelivery) === JSON.stringify(prev.commentDelivery)
  if (sameItem && events.length === prev.events.length && sameDelivery) {
    return prev
  }
  return {
    ...prev,
    item: sameItem ? prev.item : item,
    events,
    commentDelivery: sameDelivery ? prev.commentDelivery : commentDelivery
  }
}
