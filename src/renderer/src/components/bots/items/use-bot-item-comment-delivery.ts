import { type Dispatch, type SetStateAction, useEffect } from 'react'
import type { BotItemCommentDelivery } from '../../../../../shared/bots/bot-item-comment-delivery'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/items/bot-items'

export type BotItemViewLoaded = {
  item: BotItem
  events: BotItemEvent[]
  earlierCursor: string | null
  eventsRead: boolean
  commentDelivery?: Readonly<Record<string, BotItemCommentDelivery>>
}

export function merge(
  previous: Readonly<Record<string, BotItemCommentDelivery>>,
  incoming: Readonly<Record<string, BotItemCommentDelivery>> | undefined
): Readonly<Record<string, BotItemCommentDelivery>> {
  return incoming ? { ...previous, ...incoming } : previous
}

/** Polls while any owner comment's delivery is not terminal (replied). */
export function usePolling(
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

/** Adds the latest delivery state to a shown load, keeping it when neither delivery nor load changed. */
export function withDelivery(
  loaded: BotItemViewLoaded | null,
  commentDelivery: Readonly<Record<string, BotItemCommentDelivery>>
): BotItemViewLoaded | null {
  if (!loaded) {
    return loaded
  }
  if (JSON.stringify(commentDelivery) === JSON.stringify(loaded.commentDelivery)) {
    return loaded
  }
  return { ...loaded, commentDelivery }
}

/** The delivery state an earlier page adds to the shown owner comment states. */
export function mergeEarlier(
  prev: BotItemViewLoaded,
  page: { commentDelivery?: Readonly<Record<string, BotItemCommentDelivery>> }
): Readonly<Record<string, BotItemCommentDelivery>> {
  return merge(prev.commentDelivery ?? {}, page.commentDelivery)
}
