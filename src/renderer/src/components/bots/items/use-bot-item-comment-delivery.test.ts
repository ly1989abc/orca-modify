import { describe, expect, it } from 'vitest'
import { makeTestBotItem } from '../../../../../shared/bots/items/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import type { BotItemShow } from './list/use-bot-items'
import {
  merge,
  mergeEarlier,
  withDelivery,
  type BotItemViewLoaded
} from './use-bot-item-comment-delivery'

const ownerEvent = (id: string): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text: id },
  at: 0
})

const loaded = (overrides: Partial<BotItemViewLoaded> = {}): BotItemViewLoaded => ({
  item: makeTestBotItem(1, { uid: 'item-1' }),
  events: [ownerEvent('e1')],
  earlierCursor: 'e1',
  eventsRead: true,
  commentDelivery: { e1: { state: 'delivered' } },
  ...overrides
})

describe('merge', () => {
  it('keeps the shown state when a page has no delivery and overlays the states it brings', () => {
    const previous = { e1: { state: 'delivered' as const } }
    expect(merge(previous, undefined)).toBe(previous)
    expect(merge(previous, { e2: { state: 'queued' as const } })).toEqual({
      e1: { state: 'delivered' },
      e2: { state: 'queued' }
    })
  })
})

describe('withDelivery', () => {
  it('updates only the comment delivery when the events did not change', () => {
    const prev = loaded()
    const next = withDelivery(prev, { e1: { state: 'replied', replyEventId: 'b1' } })
    expect(next).toEqual({
      ...prev,
      commentDelivery: { e1: { state: 'replied', replyEventId: 'b1' } }
    })
    expect(prev.commentDelivery).toEqual({ e1: { state: 'delivered' } })
  })

  it('keeps the shown load when the delivery did not change', () => {
    const prev = loaded()
    expect(withDelivery(prev, { e1: { state: 'delivered' } })).toBe(prev)
    expect(withDelivery(null, {})).toBeNull()
  })
})

describe('mergeEarlier', () => {
  it('adds the earlier page delivery onto the shown owner comment states', () => {
    const prev = loaded()
    const page: BotItemShow = {
      item: prev.item,
      events: [ownerEvent('e0')],
      commentDelivery: { e1: { state: 'replied', replyEventId: 'b1' } }
    }
    expect(mergeEarlier(prev, page)).toEqual({ e1: { state: 'replied', replyEventId: 'b1' } })
  })
})
