import { describe, expect, it } from 'vitest'
import type { BotItemActivityEntry } from '../../../../../shared/bots/items/bot-item-activity'
import type { BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import {
  botItemActivityRows,
  botItemActivitySlots,
  compareBotItemActivitySlots
} from './bot-item-activity-slots'

const ownerComment = (id: string, at: number): BotItemActivityEntry => {
  const event: BotItemEvent = {
    id,
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: id },
    at
  }
  return { kind: 'comment', key: `comment:${id}`, at, event, waiting: false }
}

describe('compareBotItemActivitySlots', () => {
  it('orders by time and puts the Waiting card after entries written at the same time', () => {
    const wait = { kind: 'wait', key: 'wait:item', at: 20, text: 'Waiting' } as const
    const entry = { kind: 'entry', key: 'comment:a', at: 20, entry: ownerComment('a', 20) } as const
    expect(compareBotItemActivitySlots(wait, entry)).toBe(1)
    expect(compareBotItemActivitySlots(entry, wait)).toBe(-1)
    expect(compareBotItemActivitySlots({ ...wait, at: 10 }, entry)).toBeLessThan(0)
    expect(compareBotItemActivitySlots({ ...wait, at: 30 }, entry)).toBeGreaterThan(0)
  })
})

describe('botItemActivitySlots', () => {
  it('places the Waiting card in time order rather than after later comments', () => {
    const entries = [ownerComment('a', 10), ownerComment('b', 40)]
    const slots = botItemActivitySlots(
      entries,
      { text: 'Waiting on CI', at: 20 },
      null,
      'wait:item'
    )
    expect(slots.map((slot) => slot.key)).toEqual(['comment:a', 'wait:item', 'comment:b'])
    expect(slots[1]).toMatchObject({ kind: 'wait', at: 20, text: 'Waiting on CI' })
  })

  it('puts the Waiting card after an entry at the same time', () => {
    const entries = [ownerComment('a', 10), ownerComment('b', 30)]
    const slots = botItemActivitySlots(entries, { text: 'Waiting', at: 10 }, null, 'wait:item')
    expect(slots.map((slot) => slot.key)).toEqual(['comment:a', 'wait:item', 'comment:b'])
  })

  it('replaces the waiting entry where its move is loaded', () => {
    const entries = [ownerComment('a', 10), ownerComment('b', 30)]
    const slots = botItemActivitySlots(
      entries,
      { text: 'Waiting', at: 10 },
      'comment:a',
      'wait:item'
    )
    expect(slots.map((slot) => slot.key)).toEqual(['comment:a', 'comment:b'])
    expect(slots[0]).toMatchObject({ kind: 'wait', at: 10 })
  })

  it('keeps the Waiting card last when it is later than every entry', () => {
    const entries = [ownerComment('a', 10), ownerComment('b', 30)]
    const slots = botItemActivitySlots(entries, { text: 'Waiting', at: 50 }, null, 'wait:item')
    expect(slots.map((slot) => slot.key)).toEqual(['comment:a', 'comment:b', 'wait:item'])
  })

  it('leaves entries alone without a Waiting card', () => {
    const entries = [ownerComment('a', 10), ownerComment('b', 30)]
    const slots = botItemActivitySlots(entries, null, null, 'wait:item')
    expect(slots.map((slot) => slot.key)).toEqual(['comment:a', 'comment:b'])
  })
})

describe('botItemActivityRows', () => {
  it('keeps the Waiting row drawn and keeps the opened and answered comments drawn', () => {
    const slots = botItemActivitySlots(
      [ownerComment('a', 10), ownerComment('b', 30)],
      { text: 'Waiting', at: 20 },
      null,
      'wait:item'
    )
    const rows = botItemActivityRows(slots, {
      askId: 'b',
      liveAskId: null,
      quickReplyAskId: undefined
    })
    expect(rows.map((row) => row.key)).toEqual(['comment:a', 'wait:item', 'comment:b'])
    expect(rows[0]).toMatchObject({ estimate: 150, keep: false })
    expect(rows[1]).toMatchObject({ estimate: 64, keep: true })
    expect(rows[2]).toMatchObject({ estimate: 150, keep: true })
  })
})
