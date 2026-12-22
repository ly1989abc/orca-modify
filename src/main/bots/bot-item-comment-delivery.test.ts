import { expect, it } from 'vitest'
import { ownerCommentDeliveryState } from './bot-item-comment-delivery'

const fact = (mail: 'owed' | 'sent' | null, repliedBy: number | null) => ({
  eventId: 1,
  action: 1,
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
