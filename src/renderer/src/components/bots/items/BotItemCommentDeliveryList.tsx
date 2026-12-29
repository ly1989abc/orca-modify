import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import type { BotItemActivityEntry } from '../../../../../shared/bots/items/bot-item-activity'
import { BOT_ITEM_RAIL_GAP } from './activity/bot-item-activity-rail'
import type { BotItemActivitySlot } from './bot-item-activity-slots'
import { BotItemWaitCard } from './activity/BotItemWaitCard'
import {
  BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE,
  BOT_ITEM_COMMENT_SLOT_ATTRIBUTE,
  type BotItemActivityWindowRow
} from './activity/use-bot-item-activity-window'

/** The Activity's rows in time order: the Waiting card takes its own slot, and comments carry their delivery. */
export function BotItemCommentDeliveryList({
  bot,
  item,
  waitEvent,
  slots,
  rows,
  isDrawn,
  gapHeight,
  rail,
  renderEntry
}: {
  bot: Bot
  item: BotItem
  /** The loaded Waiting move, shown as the Waiting card's sender when present. */
  waitEvent?: BotItemEvent
  slots: readonly BotItemActivitySlot[]
  rows: readonly BotItemActivityWindowRow[]
  isDrawn: (row: BotItemActivityWindowRow, index: number) => boolean
  gapHeight: (row: BotItemActivityWindowRow) => number
  /** The rail at a row's index. */
  rail: (at: number) => string
  renderEntry: (entry: BotItemActivityEntry) => React.JSX.Element
}): React.JSX.Element {
  return (
    <>
      {slots.map((slot, index) => {
        const row = rows[index]!
        const drawn = isDrawn(row, index)
        return (
          <div
            key={slot.key}
            {...{ [BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE]: slot.key }}
            {...(slot.kind === 'entry' && slot.entry.kind === 'comment'
              ? { [BOT_ITEM_COMMENT_SLOT_ATTRIBUTE]: slot.entry.event.id }
              : null)}
            // Not drawn: the slot itself is the gap, so the reader anchor holds a node that stays.
            style={drawn ? undefined : { height: gapHeight(row) }}
            className={cn(rail(index), !drawn && BOT_ITEM_RAIL_GAP)}
          >
            {drawn ? (
              slot.kind === 'wait' ? (
                <BotItemWaitCard
                  bot={bot}
                  item={item}
                  event={waitEvent}
                  text={slot.text}
                  at={slot.at}
                />
              ) : (
                renderEntry(slot.entry)
              )
            ) : null}
          </div>
        )
      })}
    </>
  )
}
