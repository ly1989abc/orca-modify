// @vitest-environment happy-dom
// A chat row in the Chats tab marks an unread chat with a dot and badge; read rows stay plain.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/chat-tree/bot-chat-tree'
import { BotChatTreeGroup } from './chat-tree/BotChatTreeGroup'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const BOT = { id: 'bot-1', name: 'Builder' } as unknown as Bot
const chat = (extra: Partial<BotChatTreeChat>): BotChatTreeChat => ({
  chatId: 'c1',
  title: 'Claude Chat',
  origin: 'side',
  live: 'idle',
  lastActiveAt: 1,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...extra
})

function renderRow(entry: BotChatTreeChat): HTMLElement {
  return render(
    <TooltipProvider>
      <BotChatTreeGroup
        bot={BOT}
        workspaceId="ws-1"
        chat={entry}
        unfolded={null}
        onFold={() => {}}
        loadMore={() => {}}
      />
    </TooltipProvider>
  ).container
}

afterEach(cleanup)

describe('bot chat row unread indicator', () => {
  it('shows a dot and Unread badge for an unread chat and keeps the New tag', () => {
    const container = renderRow(chat({ unread: true, unseen: true }))
    const dot = container.querySelector<HTMLElement>('[data-bot-chat-unread-dot]')
    const badge = container.querySelector<HTMLElement>('[data-bot-chat-unread-badge]')
    expect(dot).not.toBeNull()
    expect(dot!.className).toContain('bg-unread')
    expect(dot!.getAttribute('aria-hidden')).toBe('true')
    expect(badge).not.toBeNull()
    expect(badge!.textContent).toBe('Unread')
    expect(screen.getByText('New')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Claude Chat/ }).getAttribute('aria-label')).toBe(
      'Claude Chat · Side chat · Unread'
    )
  })

  it('shows no dot or badge for a read chat', () => {
    const container = renderRow(chat({ unread: false }))
    expect(container.querySelector('[data-bot-chat-unread-dot]')).toBeNull()
    expect(container.querySelector('[data-bot-chat-unread-badge]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Claude Chat · Side chat' })).toBeTruthy()
  })

  it('keeps the New tag on an unseen chat that is already read', () => {
    const container = renderRow(chat({ unread: false, unseen: true }))
    expect(screen.getByText('New')).toBeTruthy()
    expect(container.querySelector('[data-bot-chat-unread-dot]')).toBeNull()
    expect(container.querySelector('[data-bot-chat-unread-badge]')).toBeNull()
  })
})
