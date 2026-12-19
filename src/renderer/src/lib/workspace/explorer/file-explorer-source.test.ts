import { afterEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  makeStructuredChatTab,
  makeTabGroup,
  makeUnifiedTab
} from '@/store/slices/tabs/tab-group.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../../shared/worktree/types'
import { resolveFileExplorerSource } from './file-explorer-source'

const initial = useAppStore.getState()
const HOME_ID = 'bot-home'
const HOME = folderWorkspaceKey(HOME_ID)
const HOME_PATH = '/bots/yard'
const WORKSPACE_ID = 'R1::/repo'
const REPO_PATH = '/repo'
const TAB_ID = 'chat-1'
const SESSION_ID = 'session-1'
const GROUP_ID = 'group-home'

const bot = makeTestBot({ id: 'bot-1', folderWorkspaceId: HOME_ID, chatSessionId: 'session-home' })

function workspaceRow(overrides: Record<string, unknown> = {}): Worktree {
  return makeWorktree({
    id: WORKSPACE_ID,
    repoId: 'R1',
    path: REPO_PATH,
    displayName: 'orca-modify',
    hostId: 'local',
    ...overrides
  })
}

function seed(overrides: Partial<AppState> = {}): void {
  const chatTab = makeStructuredChatTab({
    id: TAB_ID,
    worktreeId: HOME,
    entityId: SESSION_ID,
    groupId: GROUP_ID
  })
  const group = makeTabGroup({
    id: GROUP_ID,
    worktreeId: HOME,
    activeTabId: TAB_ID,
    tabOrder: [TAB_ID]
  })
  useAppStore.setState({
    activeWorktreeId: HOME,
    activeWorkspaceExecutionHostId: 'local',
    repos: [
      { id: 'R1', path: REPO_PATH, displayName: 'orca-modify', badgeColor: '#000', addedAt: 0 }
    ],
    projectGroups: [],
    worktreesByRepo: { R1: [workspaceRow()] },
    detectedWorktreesByRepo: {},
    folderWorkspaces: [makeFolderWorkspace({ id: HOME_ID, folderPath: HOME_PATH, name: 'yard' })],
    floatingWorkspacePath: null,
    unifiedTabsByWorktree: { [HOME]: [chatTab] },
    groupsByWorktree: { [HOME]: [group] },
    activeGroupIdByWorktree: { [HOME]: GROUP_ID },
    structuredSessionLaunchDirectoryByTabId: {
      [TAB_ID]: { sessionId: SESSION_ID, launchDirectory: REPO_PATH }
    },
    fileExplorerSourceByChatTabId: {},
    ...overrides
  })
}

afterEach(() => {
  useAppStore.setState(initial, true)
})

describe('resolveFileExplorerSource', () => {
  it('defaults a bot chat with a readable workspace to its workspace', () => {
    seed()
    const state = useAppStore.getState()
    const target = resolveFileExplorerSource(state, [bot])

    expect(target.botChat).toMatchObject({
      chatTabId: TAB_ID,
      botHomeWorktreeId: HOME,
      workspace: { id: WORKSPACE_ID, path: REPO_PATH }
    })
    expect(target.tabs).toEqual(['workspace', 'bot-config'])
    expect(target.selectedTab).toBe('workspace')
    expect(target.worktreeId).toBe(WORKSPACE_ID)
    expect(target.worktree?.path).toBe(REPO_PATH)
    expect(target.hostId).toBe('local')
    expect(useAppStore.getState().activeWorktreeId).toBe(HOME)
  })

  it('shows the bot home when the chat selects bot config', () => {
    seed({ fileExplorerSourceByChatTabId: { [TAB_ID]: 'bot-config' } })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.selectedTab).toBe('bot-config')
    expect(target.worktreeId).toBe(HOME)
    expect(target.worktree?.path).toBe(HOME_PATH)
    expect(target.hostId).toBeUndefined()
  })

  it('maps a launch directory to a known folder workspace', () => {
    const projectFolder = makeFolderWorkspace({
      id: 'digital',
      folderPath: '/work/digital-employees',
      name: 'digital-employees'
    })
    seed({
      folderWorkspaces: [
        makeFolderWorkspace({ id: HOME_ID, folderPath: HOME_PATH, name: 'yard' }),
        projectFolder
      ],
      structuredSessionLaunchDirectoryByTabId: {
        [TAB_ID]: { sessionId: SESSION_ID, launchDirectory: '/work/digital-employees' }
      }
    })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.selectedTab).toBe('workspace')
    expect(target.worktreeId).toBe(folderWorkspaceKey('digital'))
    expect(target.worktree?.path).toBe('/work/digital-employees')
  })

  it.each([
    ['the launch directory is the bot home', HOME_PATH, SESSION_ID],
    ['the launch directory maps to no known workspace', '/unknown/place', SESSION_ID],
    ['the pin belongs to another session', REPO_PATH, 'other-session']
  ])('shows only bot config when %s', (_name, launchDirectory, sessionId) => {
    seed({
      fileExplorerSourceByChatTabId: { [TAB_ID]: 'workspace' },
      structuredSessionLaunchDirectoryByTabId: { [TAB_ID]: { sessionId, launchDirectory } }
    })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.tabs).toEqual(['bot-config'])
    expect(target.selectedTab).toBe('bot-config')
    expect(target.worktreeId).toBe(HOME)
    expect(target.worktree?.path).toBe(HOME_PATH)
  })

  it('shows only bot config when the chat has no pinned launch directory', () => {
    seed({ structuredSessionLaunchDirectoryByTabId: {} })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.tabs).toEqual(['bot-config'])
    expect(target.selectedTab).toBe('bot-config')
    expect(target.worktreeId).toBe(HOME)
    expect(target.worktree?.path).toBe(HOME_PATH)
  })

  it('leaves ordinary workspaces without source tabs', () => {
    const chatTab = makeStructuredChatTab({
      id: 'chat-workspace',
      worktreeId: WORKSPACE_ID,
      entityId: 'session-workspace',
      groupId: 'group-workspace'
    })
    seed({
      activeWorktreeId: WORKSPACE_ID,
      unifiedTabsByWorktree: { [WORKSPACE_ID]: [chatTab] },
      groupsByWorktree: {
        [WORKSPACE_ID]: [
          makeTabGroup({
            id: 'group-workspace',
            worktreeId: WORKSPACE_ID,
            activeTabId: chatTab.id,
            tabOrder: [chatTab.id]
          })
        ]
      },
      activeGroupIdByWorktree: { [WORKSPACE_ID]: 'group-workspace' },
      structuredSessionLaunchDirectoryByTabId: {
        [chatTab.id]: { sessionId: chatTab.entityId, launchDirectory: REPO_PATH }
      }
    })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.botChat).toBeNull()
    expect(target.tabs).toBeNull()
    expect(target.selectedTab).toBeNull()
    expect(target.worktreeId).toBe(WORKSPACE_ID)
    expect(target.worktree?.path).toBe(REPO_PATH)
  })

  it('shows source tabs only while a structured chat is the focused tab', () => {
    const terminal = makeUnifiedTab({
      id: 'terminal-1',
      worktreeId: HOME,
      groupId: GROUP_ID,
      contentType: 'terminal'
    })
    seed({
      unifiedTabsByWorktree: { [HOME]: [terminal] },
      groupsByWorktree: {
        [HOME]: [
          makeTabGroup({
            id: GROUP_ID,
            worktreeId: HOME,
            activeTabId: terminal.id,
            tabOrder: [terminal.id]
          })
        ]
      }
    })
    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])

    expect(target.botChat).toBeNull()
    expect(target.tabs).toBeNull()
    expect(target.selectedTab).toBeNull()
    expect(target.worktreeId).toBe(HOME)
  })

  it('treats the page as ordinary when bots are not listed', () => {
    seed()
    const target = resolveFileExplorerSource(useAppStore.getState(), [])

    expect(target.botChat).toBeNull()
    expect(target.tabs).toBeNull()
    expect(target.worktreeId).toBe(HOME)
  })
})
