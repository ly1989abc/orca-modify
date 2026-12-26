// @vitest-environment happy-dom
// A Bots row's unread mark: a dot on the picture's top-right corner, the home's own unread state.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotSidebarRow } from './sidebar/rows/BotSidebarRow'

function row(isUnread: boolean): React.JSX.Element {
  return (
    <TooltipProvider>
      <BotSidebarRow
        entryKey="bot:MR Reviewer"
        avatar={<span>MR</span>}
        name="MR Reviewer"
        workspaceId="ws-mr"
        hostId="local"
        status="done"
        isUnread={isUnread}
        isActive={false}
        age="2m"
        line={<span>New message</span>}
        onOpen={() => {}}
        onRename={async () => {}}
        hoverDetails={() => null}
        menuItems={null}
        menuFooter={null}
      />
    </TooltipProvider>
  )
}

afterEach(cleanup)

describe('Bots row unread indicator', () => {
  it('shows an unread dot on the picture when its home is unread', () => {
    render(row(true))
    const dot = document.querySelector<HTMLElement>('[data-bot-unread-dot]')
    expect(dot).not.toBeNull()
    expect(dot!.className).toContain('bg-unread')
    expect(dot!.getAttribute('aria-hidden')).toBe('true')
    // The row title already names the unread state to screen readers.
    expect(screen.getByText('Unread:')).toBeTruthy()
  })

  it('draws no unread dot when its home is read', () => {
    render(row(false))
    expect(document.querySelector('[data-bot-unread-dot]')).toBeNull()
    expect(screen.queryByText('Unread:')).toBeNull()
  })
})
