// @vitest-environment happy-dom
// Wiring the Bots row's unread mark to the home's unread state and its host: offline homes show none.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import { BotRow } from './sidebar/rows/BotRow'
import { BotGroupRow } from './sidebar/rows/BotGroupRow'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const hostDown = vi.hoisted(() => ({ value: null as 'away' | 'connecting' | null }))
vi.mock('@/lib/bot-host-views', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, useBotHostDown: () => hostDown.value }
})

const bot: Bot = {
  id: 'ada',
  name: 'Ada',
  hostId: 'local',
  folder: 'ada',
  folderWorkspaceId: 'fw-ada',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-ada',
  createdAt: 1,
  updatedAt: 1
}

const group: BotGroup = {
  id: 'g1',
  name: 'Reviewers',
  hostId: 'local',
  revision: 1,
  folder: 'reviewers',
  folderWorkspaceId: 'fw-reviewers',
  createdAt: 1,
  members: [],
  replyMode: { kind: 'all' }
}

function renderBot(home: Parameters<typeof BotRow>[0]['home']): void {
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BotRow bot={bot} home={home} isActive={false} onOpen={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

afterEach(() => {
  cleanup()
  hostDown.value = null
})

describe('BotRow unread indicator', () => {
  it('shows the unread dot while the bot is online and its home is unread', () => {
    renderBot(makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada', isUnread: true }))
    expect(document.querySelector('[data-bot-unread-dot]')).not.toBeNull()
    expect(screen.getByText('Unread:')).toBeTruthy()
  })

  it('shows no dot when the home is read', () => {
    renderBot(makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada', isUnread: false }))
    expect(document.querySelector('[data-bot-unread-dot]')).toBeNull()
  })

  it('shows no dot while its host is offline', () => {
    hostDown.value = 'away'
    renderBot(makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada', isUnread: true }))
    expect(document.querySelector('[data-bot-unread-dot]')).toBeNull()
  })
})

describe('BotGroupRow unread indicator', () => {
  it('shows the unread dot when the group home is unread', () => {
    render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotGroupRow
            group={group}
            home={makeFolderWorkspace({
              id: 'fw-reviewers',
              folderPath: '/bots/reviewers',
              isUnread: true
            })}
            members={[]}
            isActive={false}
            onOpen={() => {}}
            onManageMembers={() => {}}
            onDelete={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(document.querySelector('[data-bot-unread-dot]')).not.toBeNull()
  })
})
