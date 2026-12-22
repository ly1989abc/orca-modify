import { expect, it } from 'vitest'
import { ownerCommentDeliveryMap, ownerCommentDeliveryState } from './bot-item-comment-delivery'

const fact = (mail: 'owed' | 'sent' | null, repliedBy: number | null) => ({
  eventId: 1,
  mailEventId: 1,
  mail,
  repliedBy
})

it('reports replied first, then handled, delivered, queued and owed from durable mail state', () => {
  expect(ownerCommentDeliveryState(fact('sent', 5), undefined)).toEqual({
    state: 'replied',
    replyEventId: 'e5'
  })
  expect(ownerCommentDeliveryState(fact('sent', null), { read: 1, delivered_at: 'now' })).toEqual({
    state: 'handled'
  })
  expect(ownerCommentDeliveryState(fact('sent', null), { read: 0, delivered_at: 'now' })).toEqual({
    state: 'delivered'
  })
  expect(ownerCommentDeliveryState(fact('sent', null), { read: 0, delivered_at: null })).toEqual({
    state: 'queued'
  })
  expect(ownerCommentDeliveryState(fact('owed', null), undefined)).toEqual({ state: 'owed' })
  expect(ownerCommentDeliveryState(fact('sent', null), undefined)).toEqual({ state: 'queued' })
})

it('keys delivery lookup by the chat mail event id, not the comment event id', () => {
  const seen: string[] = []
  const map = ownerCommentDeliveryMap(
    [{ eventId: 2, mailEventId: 5, mail: 'sent', repliedBy: null }],
    (messageId) => {
      seen.push(messageId)
      return { read: 0, delivered_at: 'now' }
    }
  )
  expect(seen).toEqual(['msg_item_e5'])
  expect(map).toEqual({ e2: { state: 'delivered' } })
})
