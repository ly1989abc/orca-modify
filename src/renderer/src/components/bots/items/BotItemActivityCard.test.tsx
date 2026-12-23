// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'

afterEach(cleanup)

const agent = { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' } as const
it("shows Orca's own status move as a plain row, not an avatar card", () => {
  const move: BotItemEvent = {
    id: 'o1',
    kind: 'status',
    actor: { kind: 'orca', why: 'usage-limit' },
    data: { from: 'working', to: 'waiting' },
    at: 1
  }
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })}
        events={[move]}
      />
    </TooltipProvider>
  )
  expect(screen.getByText('Orca').parentElement?.textContent).toBe('Orca moved this to Waiting')
  expect(container.querySelector('[data-item-activity-card]')).toBeNull()
})

it('hides the sender header on Orca-authored comments while keeping person and agent headers', () => {
  const at = new Date(2026, 11, 10, 4, 39).getTime()
  const events: BotItemEvent[] = [
    {
      id: 'c1',
      kind: 'commented',
      actor: agent,
      data: { text: 'Waiting on staging credentials.' },
      at
    },
    {
      id: 'c2',
      kind: 'commented',
      actor: { kind: 'orca', why: 'check_back' },
      data: { text: 'Waited 3 days on "credentials" with nothing set to wake you.' },
      at: at + 60_000
    },
    {
      id: 'c3',
      kind: 'commented',
      actor: { kind: 'orca', why: 'bot-status' },
      data: { text: 'Status from QA Helper: Smoke suite passed.' },
      at: at + 120_000
    },
    {
      id: 'c4',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: 'Added the credentials now.' },
      at: at + 180_000
    }
  ]
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })}
        events={events}
      />
    </TooltipProvider>
  )
  const cards = [...container.querySelectorAll('[data-item-activity-card]')]
  expect(cards).toHaveLength(4)

  const [agentCard, checkBackCard, statusNoteCard, ownerCard] = cards
  expect(agentCard?.querySelector('b')?.textContent).toBe(fixtureCos.name)
  expect(agentCard?.querySelector('[aria-hidden]')).not.toBeNull()
  expect(ownerCard?.querySelector('b')?.textContent).toBe('You')
  expect(ownerCard?.querySelector('[aria-hidden]')).not.toBeNull()

  for (const orcaCard of [checkBackCard, statusNoteCard]) {
    expect(orcaCard?.querySelector('b')).toBeNull()
    expect(orcaCard?.querySelector('[aria-hidden]')).toBeNull()
    expect(orcaCard?.textContent).not.toContain('Orca')
    expect(orcaCard?.getAttribute('aria-label')).not.toContain('Orca')
    expect(orcaCard?.querySelector('time')).not.toBeNull()
  }
  expect(checkBackCard?.textContent).toContain(
    'Waited 3 days on "credentials" with nothing set to wake you.'
  )
  expect(statusNoteCard?.textContent).toContain('Status from QA Helper: Smoke suite passed.')
})

it('keeps the Waiting card in time order among later comments', () => {
  const waitAt = Date.UTC(2026, 11, 22, 12, 41, 29)
  const botCommentAt = Date.UTC(2026, 11, 22, 12, 43, 11)
  const ownerCommentAt = Date.UTC(2026, 11, 22, 21, 4, 42)
  const item = makeTestBotItem(75, {
    owner: { botId: fixtureCos.id, name: '总管家' },
    status: 'waiting',
    wait: { text: '正在等待 smoke check 完成', at: waitAt }
  })
  const events: BotItemEvent[] = [
    {
      id: 'e953',
      kind: 'status',
      actor: agent,
      data: { from: 'working', to: 'waiting', note: '正在等待 smoke check 完成' },
      at: waitAt
    },
    {
      id: 'e955',
      kind: 'commented',
      actor: agent,
      data: { text: 'Bot status comment' },
      at: botCommentAt
    },
    {
      id: 'e1150',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: '方案进度如何了' },
      at: ownerCommentAt
    }
  ]
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={events} />
    </TooltipProvider>
  )
  const cards = [...container.querySelectorAll<HTMLElement>('[data-item-activity-card]')]
  expect(cards).toHaveLength(3)
  expect(cards[0]?.textContent).toContain('Waiting on')
  expect(cards[0]?.textContent).toContain('正在等待 smoke check 完成')
  expect(cards[1]?.textContent).toContain('Bot status comment')
  expect(cards[2]?.textContent).toContain('方案进度如何了')
  expect(
    [...container.querySelectorAll('time')].map((time) =>
      Date.parse(time.getAttribute('dateTime') ?? '')
    )
  ).toEqual([waitAt, botCommentAt, ownerCommentAt])
})

it('places a Waiting card whose move is not loaded by its wait time', () => {
  const waitAt = Date.UTC(2026, 11, 22, 12, 41, 29)
  const ownerCommentAt = Date.UTC(2026, 11, 22, 21, 4, 42)
  const item = makeTestBotItem(75, {
    owner: { botId: fixtureCos.id, name: '总管家' },
    status: 'waiting',
    wait: { text: '正在等待 smoke check 完成', at: waitAt }
  })
  const events: BotItemEvent[] = [
    {
      id: 'e1150',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: '方案进度如何了' },
      at: ownerCommentAt
    }
  ]
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={events} />
    </TooltipProvider>
  )
  const cards = [...container.querySelectorAll<HTMLElement>('[data-item-activity-card]')]
  expect(cards).toHaveLength(2)
  expect(cards[0]?.textContent).toContain('Waiting on')
  expect(cards[1]?.textContent).toContain('方案进度如何了')
  expect(
    [...container.querySelectorAll('time')].map((time) =>
      Date.parse(time.getAttribute('dateTime') ?? '')
    )
  ).toEqual([waitAt, ownerCommentAt])
})

it('says "No comments yet." only while the timeline has no rows', () => {
  const item = makeTestBotItem(1, {
    owner: { botId: fixtureCos.id, name: fixtureCos.name },
    status: 'working',
    links: [
      {
        kind: 'dispatch',
        ref: 'ctx_1',
        latest: null,
        title: 'Trim the checklist',
        state: 'working',
        host: null,
        startedAt: 2,
        settledAt: null,
        report: null,
        pr: null
      }
    ]
  })
  const made: BotItemEvent = { id: 'm1', kind: 'made', actor: agent, data: {}, at: 1 }
  const { rerender } = render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={[made]} />
    </TooltipProvider>
  )
  expect(screen.queryByText('No comments yet.')).toBeNull()
  rerender(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={{ ...item, links: [] }} events={[]} />
    </TooltipProvider>
  )
  expect(screen.getByText('No comments yet.')).toBeTruthy()
})
