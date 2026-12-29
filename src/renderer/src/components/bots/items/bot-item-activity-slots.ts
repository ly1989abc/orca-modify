import { showsBotItemSenderHeader } from '../../../../../shared/bots/items/bot-item-actor-name'
import type { BotItemActivityEntry } from '../../../../../shared/bots/items/bot-item-activity'
import type { BotItemActivityWindowRow } from './activity/use-bot-item-activity-window'

export type BotItemActivitySlot =
  | { kind: 'entry'; key: string; at: number; entry: BotItemActivityEntry }
  | { kind: 'wait'; key: string; at: number; text: string }

/** Orders slots by time; a Waiting card comes after entries written at the same time. */
export function compareBotItemActivitySlots(
  a: BotItemActivitySlot,
  b: BotItemActivitySlot
): number {
  if (a.at !== b.at) {
    return a.at - b.at
  }
  if (a.kind === b.kind) {
    return 0
  }
  return a.kind === 'entry' ? -1 : 1
}

/** The Waiting card takes its own place in time rather than trailing later comments. */
export function botItemActivitySlots(
  entries: readonly BotItemActivityEntry[],
  wait: { text: string; at: number } | null,
  waitKey: string | null,
  waitFallbackKey: string
): BotItemActivitySlot[] {
  const slots: BotItemActivitySlot[] = entries
    .filter((entry) => !wait || entry.key !== waitKey)
    .map((entry) => ({ kind: 'entry', key: entry.key, at: entry.at, entry }))
  if (wait) {
    const waitSlot: BotItemActivitySlot = {
      kind: 'wait',
      key: waitKey ?? waitFallbackKey,
      at: wait.at,
      text: wait.text
    }
    const index = slots.findIndex((slot) => compareBotItemActivitySlots(waitSlot, slot) < 0)
    slots.splice(index === -1 ? slots.length : index, 0, waitSlot)
  }
  return slots
}

// Guessed heights of rows not drawn yet: a clamped comment, a one-line row, an event's card.
const COMMENT_HEIGHT = 150
const LINE_HEIGHT = 28
const EVENT_HEIGHT = 64

export function botItemActivityRows(
  slots: readonly BotItemActivitySlot[],
  hold: {
    askId: string | undefined
    liveAskId: string | null
    quickReplyAskId: string | undefined
  }
): BotItemActivityWindowRow[] {
  return slots.map((slot) => {
    if (slot.kind === 'wait') {
      return { key: slot.key, estimate: EVENT_HEIGHT, keep: true }
    }
    const entry = slot.entry
    return {
      key: slot.key,
      estimate:
        entry.kind === 'comment'
          ? COMMENT_HEIGHT
          : (entry.kind === 'worker' && entry.phase === 'started') ||
              (entry.kind === 'event' && !showsBotItemSenderHeader(entry.event.actor))
            ? LINE_HEIGHT
            : EVENT_HEIGHT,
      // The ask the item opens on and the one being answered hold what the owner picked.
      keep:
        entry.kind === 'comment' &&
        (entry.waiting ||
          entry.event.id === hold.askId ||
          entry.event.id === hold.liveAskId ||
          entry.event.id === hold.quickReplyAskId)
    }
  })
}
