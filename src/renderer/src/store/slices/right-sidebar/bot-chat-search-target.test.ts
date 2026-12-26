import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab, makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { makeTestBot } from '../../../../../shared/bots/core/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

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
    worktreesByRepo: {
      R1: [
        makeWorktree({
          id: WORKSPACE_ID,
          repoId: 'R1',
          path: REPO_PATH,
          displayName: 'orca-modify',
          hostId: 'local'
        })
      ]
    },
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
    rightSidebarOpen: false,
    ...overrides
  })
}

beforeEach(() => {
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
  publishBots([bot], { threadReplies: false, webhooks: false }, 'local')
})

afterEach(() => {
  setBotHostListing({ hosts: [], updateNeeded: [] })
  useAppStore.setState(initial, true)
})

describe('search routing on a bot chat', () => {
  it('seeds the workspace worktree while the explorer shows the workspace', () => {
    seed()
    useAppStore.getState().showRightSidebarSearch({ query: 'needle' })
    const state = useAppStore.getState()

    expect(state.fileSearchStateByWorktree[WORKSPACE_ID]).toMatchObject({
      query: 'needle',
      seedKind: 'query'
    })
    expect(state.fileSearchStateByWorktree[HOME]).toBeUndefined()
    expect(state.activeWorktreeId).toBe(HOME)
  })

  it('seeds the bot home while the explorer shows bot config', () => {
    seed({ fileExplorerSourceByChatTabId: { [TAB_ID]: 'bot-config' } })
    useAppStore.getState().showRightSidebarSearch({ query: 'soul' })
    const state = useAppStore.getState()

    expect(state.fileSearchStateByWorktree[HOME]).toMatchObject({
      query: 'soul',
      seedKind: 'query'
    })
    expect(state.fileSearchStateByWorktree[WORKSPACE_ID]).toBeUndefined()
    expect(state.activeWorktreeId).toBe(HOME)
  })

  it('clears only the search draft of the displayed source', () => {
    seed()
    useAppStore.getState().updateFileSearchState(WORKSPACE_ID, { query: 'draft', active: true })
    useAppStore.getState().updateFileSearchState(HOME, { query: 'home draft', active: true })
    useAppStore.getState().showRightSidebarFiles()
    const state = useAppStore.getState()

    expect(state.fileSearchStateByWorktree[WORKSPACE_ID]).toMatchObject({
      query: '',
      active: false
    })
    expect(state.fileSearchStateByWorktree[WORKSPACE_ID]?.clearDraftRequestId).toBeDefined()
    expect(state.fileSearchStateByWorktree[HOME]?.query).toBe('home draft')
  })

  it('keeps seeding the active worktree outside a bot chat', () => {
    seed({
      activeWorktreeId: WORKSPACE_ID,
      unifiedTabsByWorktree: {},
      groupsByWorktree: {},
      activeGroupIdByWorktree: {}
    })
    useAppStore.getState().showRightSidebarSearch({ includePattern: 'src/**' })
    const state = useAppStore.getState()

    expect(state.fileSearchStateByWorktree[WORKSPACE_ID]).toMatchObject({
      includePattern: 'src/**',
      seedKind: 'filters'
    })
  })

  it('switches only the explorer source, leaving the active workspace and tabs alone', () => {
    seed()
    const before = useAppStore.getState()
    useAppStore.getState().setFileExplorerSource(TAB_ID, 'bot-config')
    const after = useAppStore.getState()

    expect(after.fileExplorerSourceByChatTabId[TAB_ID]).toBe('bot-config')
    expect(after.activeWorktreeId).toBe(before.activeWorktreeId)
    expect(after.unifiedTabsByWorktree).toBe(before.unifiedTabsByWorktree)
    expect(after.groupsByWorktree).toBe(before.groupsByWorktree)
    expect(after.structuredSessionLaunchDirectoryByTabId).toBe(
      before.structuredSessionLaunchDirectoryByTabId
    )
  })
})
