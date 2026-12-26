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
import { makeTestBot } from '../../../../../shared/bots/core/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { selectFocusedChatTab } from '@/store/slices/tabs/active-tab-selection'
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

function editorPreviewTab(overrides: Partial<Tab> = {}): Tab {
  return makeUnifiedTab({
    id: 'preview-1',
    entityId: '/repo/project-note.ts',
    worktreeId: HOME,
    groupId: GROUP_ID,
    contentType: 'editor',
    isPreview: true,
    ...overrides
  })
}

function seedPreview(chatTab: Tab, preview: Tab, overrides: Partial<AppState> = {}): void {
  seed({
    unifiedTabsByWorktree: { [HOME]: [chatTab, preview] },
    groupsByWorktree: {
      [HOME]: [
        makeTabGroup({
          id: GROUP_ID,
          worktreeId: HOME,
          activeTabId: preview.id,
          tabOrder: [chatTab.id, preview.id],
          recentTabIds: [chatTab.id, preview.id]
        })
      ]
    },
    ...overrides
  })
}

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

  it('shows no source tabs on a bot home that never held a structured chat', () => {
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

  it('keeps the chat workspace sources while an editor preview is the active tab', () => {
    const chatTab = makeStructuredChatTab({
      id: TAB_ID,
      worktreeId: HOME,
      entityId: SESSION_ID,
      groupId: GROUP_ID,
      lastFocusedAt: 1_000
    })
    const preview = editorPreviewTab({ lastFocusedAt: 2_000 })
    seedPreview(chatTab, preview)
    const state = useAppStore.getState()

    expect(selectFocusedChatTab(state, HOME)).toBeNull()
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
    expect(state.activeWorktreeId).toBe(HOME)
  })

  it('keeps the chosen bot config source while an editor preview is the active tab', () => {
    const chatTab = makeStructuredChatTab({
      id: TAB_ID,
      worktreeId: HOME,
      entityId: SESSION_ID,
      groupId: GROUP_ID,
      lastFocusedAt: 1_000
    })
    const preview = editorPreviewTab({ lastFocusedAt: 2_000 })
    seedPreview(chatTab, preview, { fileExplorerSourceByChatTabId: { [TAB_ID]: 'bot-config' } })

    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(target.botChat?.chatTabId).toBe(TAB_ID)
    expect(target.tabs).toEqual(['workspace', 'bot-config'])
    expect(target.selectedTab).toBe('bot-config')
    expect(target.worktreeId).toBe(HOME)
    expect(target.worktree?.path).toBe(HOME_PATH)

    useAppStore.getState().setFileExplorerSource(TAB_ID, 'workspace')
    const back = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(back.selectedTab).toBe('workspace')
    expect(back.worktreeId).toBe(WORKSPACE_ID)
    expect(back.worktree?.path).toBe(REPO_PATH)
  })

  it('keeps the only chat as the source while an editor preview is active without focus stamps', () => {
    const chatTab = makeStructuredChatTab({
      id: TAB_ID,
      worktreeId: HOME,
      entityId: SESSION_ID,
      groupId: GROUP_ID
    })
    seedPreview(chatTab, editorPreviewTab())

    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(target.botChat?.chatTabId).toBe(TAB_ID)
    expect(target.tabs).toEqual(['workspace', 'bot-config'])
    expect(target.selectedTab).toBe('workspace')
    expect(target.worktreeId).toBe(WORKSPACE_ID)
  })

  it('follows the most recently focused chat while an editor preview is the active tab', () => {
    const workspaceChat = makeStructuredChatTab({
      id: 'chat-workspace',
      worktreeId: HOME,
      entityId: 'session-workspace',
      groupId: GROUP_ID,
      lastFocusedAt: 3_000
    })
    const configChat = makeStructuredChatTab({
      id: 'chat-config',
      worktreeId: HOME,
      entityId: 'session-config',
      groupId: GROUP_ID,
      lastFocusedAt: 1_000
    })
    const preview = editorPreviewTab({ lastFocusedAt: 4_000 })
    seedPreview(configChat, preview, {
      unifiedTabsByWorktree: { [HOME]: [configChat, workspaceChat, preview] },
      groupsByWorktree: {
        [HOME]: [
          makeTabGroup({
            id: GROUP_ID,
            worktreeId: HOME,
            activeTabId: preview.id,
            tabOrder: [configChat.id, workspaceChat.id, preview.id],
            recentTabIds: [configChat.id, workspaceChat.id, preview.id]
          })
        ]
      },
      structuredSessionLaunchDirectoryByTabId: {
        'chat-workspace': { sessionId: 'session-workspace', launchDirectory: REPO_PATH },
        'chat-config': { sessionId: 'session-config', launchDirectory: HOME_PATH }
      }
    })

    const first = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(first.botChat?.chatTabId).toBe('chat-workspace')
    expect(first.worktreeId).toBe(WORKSPACE_ID)

    // The config chat was the last chat focused before the preview took the group.
    useAppStore.getState().activateTab('chat-config')
    useAppStore.getState().activateTab(preview.id)
    const second = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(second.botChat?.chatTabId).toBe('chat-config')
    expect(second.tabs).toEqual(['bot-config'])
    expect(second.selectedTab).toBe('bot-config')
    expect(second.worktreeId).toBe(HOME)
  })

  it('falls back to the chat group history when chats carry no focus time', () => {
    const newerChat = makeStructuredChatTab({
      id: 'chat-newer',
      worktreeId: HOME,
      entityId: 'session-newer',
      groupId: GROUP_ID
    })
    const olderChat = makeStructuredChatTab({
      id: 'chat-older',
      worktreeId: HOME,
      entityId: 'session-older',
      groupId: GROUP_ID
    })
    const preview = editorPreviewTab()
    seedPreview(newerChat, preview, {
      unifiedTabsByWorktree: { [HOME]: [newerChat, olderChat, preview] },
      groupsByWorktree: {
        [HOME]: [
          makeTabGroup({
            id: GROUP_ID,
            worktreeId: HOME,
            activeTabId: preview.id,
            tabOrder: [newerChat.id, olderChat.id, preview.id],
            recentTabIds: [newerChat.id, olderChat.id, preview.id]
          })
        ]
      },
      structuredSessionLaunchDirectoryByTabId: {
        'chat-newer': { sessionId: 'session-newer', launchDirectory: HOME_PATH },
        'chat-older': { sessionId: 'session-older', launchDirectory: REPO_PATH }
      }
    })

    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(target.botChat?.chatTabId).toBe('chat-older')
    expect(target.tabs).toEqual(['workspace', 'bot-config'])
    expect(target.worktreeId).toBe(WORKSPACE_ID)
  })

  it('shows only bot config while an editor preview is active on a bot with no workspace', () => {
    const chatTab = makeStructuredChatTab({
      id: TAB_ID,
      worktreeId: HOME,
      entityId: SESSION_ID,
      groupId: GROUP_ID,
      lastFocusedAt: 1_000
    })
    seedPreview(chatTab, editorPreviewTab({ lastFocusedAt: 2_000 }), {
      structuredSessionLaunchDirectoryByTabId: {
        [TAB_ID]: { sessionId: SESSION_ID, launchDirectory: HOME_PATH }
      }
    })

    const target = resolveFileExplorerSource(useAppStore.getState(), [bot])
    expect(target.botChat?.chatTabId).toBe(TAB_ID)
    expect(target.tabs).toEqual(['bot-config'])
    expect(target.selectedTab).toBe('bot-config')
    expect(target.worktreeId).toBe(HOME)
    expect(target.worktree?.path).toBe(HOME_PATH)
  })

  it('treats the page as ordinary when bots are not listed', () => {
    seed()
    const target = resolveFileExplorerSource(useAppStore.getState(), [])

    expect(target.botChat).toBeNull()
    expect(target.tabs).toBeNull()
    expect(target.worktreeId).toBe(HOME)
  })
})
