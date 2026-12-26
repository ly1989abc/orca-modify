// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBotItem } from '../../../../../shared/bots/items/bot-item.test-fixture'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import { rereadBotItemView, useBotItemView } from './use-bot-item-view'

type Page = {
  item: BotItem
  events: BotItemEvent[]
  earlierCursor: string | null
  commentDelivery?: Record<
    string,
    { state: 'owed' | 'queued' | 'delivered' | 'handled' | 'replied'; replyEventId?: string }
  >
}
const showBotItem = vi.hoisted(() =>
  vi.fn<(bot: { id: string }, uid: string, page: { before?: string }) => Promise<Page>>()
)
vi.mock('./use-bot-items', () => ({ showBotItem }))

afterEach(cleanup)

const bot = { id: 'agent', hostId: 'local' } as const

it('stays unrefreshed while a change that arrived during the first read is still being read', async () => {
  const reads: ((page: Page) => void)[] = []
  showBotItem.mockImplementation(() => new Promise((resolve) => reads.push(resolve)))
  const page = (title: string): Page => ({
    item: makeTestBotItem(1, { uid: 'queued-read', title }),
    events: [],
    earlierCursor: null
  })
  const { result } = renderHook(() => useBotItemView(bot, 'queued-read'))
  expect(reads).toHaveLength(1)
  // A new ask lands on the host while the first read is out.
  rereadBotItemView(bot, 'queued-read')
  await act(async () => reads[0]!(page('Before the ask')))
  expect(result.current.item?.title).toBe('Before the ask')
  expect(result.current.refreshed).toBe(false)
  expect(reads).toHaveLength(2)
  await act(async () => reads[1]!(page('After the ask')))
  expect(result.current.item?.title).toBe('After the ask')
  expect(result.current.refreshed).toBe(true)
})

async function startEarlierRead(number: number) {
  const item = makeTestBotItem(number, {
    owner: { botId: bot.id, name: null },
    description: 'Description',
    doneMeans: 'Reviewed',
    closeNote: 'Delivered'
  })
  const listed = makeTestBotItem(number, { owner: { botId: 'next', name: 'Next' } })
  const event = (id: string): BotItemEvent => ({
    id,
    kind: 'commented',
    actor: { kind: 'owner' },
    data: {},
    at: 0
  })
  const first = Promise.withResolvers<Page>()
  const earlier = Promise.withResolvers<Page>()
  const refresh = Promise.withResolvers<Page>()
  showBotItem
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(earlier.promise)
    .mockReturnValueOnce(refresh.promise)
  const { result, rerender } = renderHook(
    (row) => useBotItemView({ ...bot, id: row.owner.botId }, row.uid, row),
    { initialProps: makeTestBotItem(number, { owner: item.owner }) }
  )
  await act(async () => first.resolve({ item, events: [event('e2')], earlierCursor: 'e2' }))
  act(() => result.current.loadEarlier())
  return { item, listed, event, earlier, refresh, result, reassign: () => rerender(listed) }
}

it('keeps detail and merges an earlier page that lands during reassignment', async () => {
  const { item, listed, event, earlier, refresh, result, reassign } = await startEarlierRead(2)
  reassign()
  await act(async () => earlier.resolve({ item, events: [event('e1')], earlierCursor: null }))
  expect(result.current.item).toEqual({ ...item, owner: listed.owner })
  expect(result.current.hasEarlier).toBe(false)
  await act(async () =>
    refresh.resolve({ item: listed, events: [event('e3')], earlierCursor: null })
  )
  expect(result.current.item).toEqual(listed)
  expect(result.current.events.map((entry) => entry.id)).toEqual(['e1', 'e2', 'e3'])
})

it.each([
  [3, 'before', true],
  [4, 'before', false],
  [5, 'after', true],
  [6, 'after', false]
] as const)(
  'retries earlier activity for item %i rejected %s reassignment (retry fails: %s)',
  async (number, when, fails) => {
    const { listed, event, earlier, refresh, result, reassign } = await startEarlierRead(number)
    if (fails) {
      showBotItem.mockRejectedValueOnce(new Error('Earlier activity unavailable'))
    }
    showBotItem.mockImplementationOnce(async ({ id }, uid, { before }) => {
      if (id !== 'next' || uid !== listed.uid || before !== 'e2') {
        throw new Error('Wrong owner or cursor')
      }
      return { item: listed, events: [event('e1')], earlierCursor: null }
    })
    if (when === 'after') {
      reassign()
    }
    await act(async () => earlier.reject(new Error('Reassigned')))
    if (when === 'before') {
      expect(result.current.failed).toBe(true)
      reassign()
    }
    await act(async () => refresh.resolve({ item: listed, events: [], earlierCursor: null }))
    if (fails) {
      expect(result.current.failed).toBe(true)
      expect(result.current.hasEarlier).toBe(true)
      await act(async () => result.current.retry())
    }
    expect(result.current.failed).toBe(false)
    expect(result.current.events.map((entry) => entry.id)).toEqual(['e1', 'e2'])
  }
)

it('keeps owner comment delivery state through reads and refreshes', async () => {
  const first = Promise.withResolvers<Page>()
  const second = Promise.withResolvers<Page>()
  showBotItem.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const { result } = renderHook(() => useBotItemView(bot, 'delivery-item'))
  const item = makeTestBotItem(7, { uid: 'delivery-item' })
  await act(async () =>
    first.resolve({
      item,
      events: [],
      earlierCursor: null,
      commentDelivery: { e1: { state: 'delivered' } }
    })
  )
  expect(result.current.commentDelivery).toEqual({ e1: { state: 'delivered' } })
  act(() => rereadBotItemView(bot, 'delivery-item'))
  await act(async () =>
    second.resolve({
      item,
      events: [],
      earlierCursor: null,
      commentDelivery: { e1: { state: 'replied', replyEventId: 'e2' } }
    })
  )
  expect(result.current.commentDelivery).toEqual({
    e1: { state: 'replied', replyEventId: 'e2' }
  })
})

it('polls owner comment delivery through delivered and handled until replied, then stops', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const item = makeTestBotItem(9, { uid: 'poll-item' })
    const states = ['delivered', 'handled', 'replied'] as const
    let calls = 0
    showBotItem.mockImplementation(async () => {
      const state = states[Math.min(calls, states.length - 1)]!
      calls++
      return {
        item,
        events: [],
        earlierCursor: null,
        commentDelivery: { e1: { state } }
      }
    })
    const { result, unmount } = renderHook(() => useBotItemView(bot, 'poll-item'))
    const flush = async () => {
      for (let turn = 0; turn < 4; turn++) {
        await Promise.resolve()
      }
    }
    await act(flush)
    expect(calls).toBe(1)
    expect(result.current.commentDelivery).toEqual({ e1: { state: 'delivered' } })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000)
      await flush()
    })
    expect(calls).toBe(2)
    expect(result.current.commentDelivery).toEqual({ e1: { state: 'handled' } })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000)
      await flush()
    })
    expect(calls).toBe(3)
    expect(result.current.commentDelivery).toEqual({ e1: { state: 'replied' } })

    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000)
      await flush()
    })
    expect(calls).toBe(3)
  } finally {
    vi.useRealTimers()
    showBotItem.mockReset()
  }
})
