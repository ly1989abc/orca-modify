// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as DirectoryListingModule from '../tree/file-explorer-directory-listing'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import type { Bot } from '../../../../../../shared/bot-types'
import type { FileExplorerDirectoryListing } from '../tree/file-explorer-directory-listing'

type ReadCall = {
  worktreeId: string | null
  worktreePath: string | null
  dirPath: string
}

const probe = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  reads: [] as ReadCall[],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  bots: [] as Bot[],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  listCalls: [] as { rootPath?: string }[],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  searches: [] as Record<string, unknown>[]
}))

const FILES: Record<string, string[]> = {
  '/repo': ['README.md', 'project-note.ts'],
  '/bots/yard': ['SOUL.md', 'SOUL-note.md']
}

vi.mock('../tree/file-explorer-directory-listing', async (importOriginal) => {
  const actual = await importOriginal<typeof DirectoryListingModule>()
  return {
    ...actual,
    readFileExplorerDirectory: async (
      worktreeId: unknown,
      worktreePath: unknown,
      dirPath: string
    ): Promise<FileExplorerDirectoryListing> => {
      probe.reads.push({
        worktreeId: typeof worktreeId === 'string' ? worktreeId : null,
        worktreePath: typeof worktreePath === 'string' ? worktreePath : null,
        dirPath
      })
      return {
        entries: (FILES[dirPath] ?? []).map((name) => ({
          name,
          isDirectory: false,
          isSymlink: false
        })),
        operationOwner: { kind: 'local' }
      }
    }
  }
})

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalogModule>()
  return {
    ...actual,
    useBots: () => probe.bots,
    useBotsEnabled: () => true,
    readBots: () => probe.bots,
    readBotsEnabled: () => true
  }
})

vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    sendLayoutApply: (
      _state: unknown,
      _worktreeId: string,
      _command: unknown,
      handlers: { apply?: () => void; asToday?: () => void }
    ) => {
      const run = handlers.asToday ?? handlers.apply
      run?.()
      return true
    }
  }
})

import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  makeStructuredChatTab,
  makeTabGroup,
  makeUnifiedTab
} from '@/store/slices/tabs/tab-group.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '../../../../../../shared/bots/core/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import FileExplorer from './FileExplorer'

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
    activeFileId: null,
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
    expandedDirs: {},
    explorerDisplayRootByWorktree: {},
    showDotfilesByWorktree: {},
    fileSearchStateByWorktree: {},
    rightSidebarOpen: true,
    rightSidebarTab: 'explorer',
    rightSidebarExplorerView: 'files',
    ...overrides
  })
}

function renderExplorer(): void {
  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <FileExplorer />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

async function settle(ms = 20, rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }
}

function rowButton(name: string): HTMLButtonElement {
  const button = screen.getByText(name).closest('button')
  if (!button) {
    throw new Error(`no row button for ${name}`)
  }
  return button
}

function openSearch(): HTMLInputElement {
  const toggle = document.querySelector<HTMLButtonElement>('[data-explorer-search-toggle]')
  if (!toggle) {
    throw new Error('no search toggle')
  }
  fireEvent.click(toggle)
  const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')
  if (!input) {
    throw new Error('no search input')
  }
  return input
}

const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'clientHeight'
)
const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

function restoreLayoutProperties(): void {
  if (clientHeightDescriptor) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeightDescriptor)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
  }
  if (clientWidthDescriptor) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  probe.reads.length = 0
  probe.listCalls.length = 0
  probe.searches.length = 0
  probe.bots = [bot]
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-index') ? 26 : 480
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 320
    }
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const height = this.hasAttribute('data-index') ? 28 : 480
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: height,
      right: 320,
      width: 320,
      height,
      toJSON: () => ({})
    } as DOMRect
  })
  Object.assign(window, {
    api: {
      ...window.api,
      fs: {
        ...window.api?.fs,
        onFsChanged: () => () => undefined,
        listFiles: async (args: { rootPath?: string }) => {
          probe.listCalls.push(args)
          return args.rootPath === REPO_PATH
            ? ['project-note.ts']
            : args.rootPath === HOME_PATH
              ? ['SOUL.md', 'SOUL-note.md']
              : []
        },
        cancelListFiles: async () => undefined,
        search: async (options: Record<string, unknown>) => {
          probe.searches.push(options)
          const rootPath = String(options.rootPath)
          const name = rootPath === REPO_PATH ? 'project-note.ts' : 'SOUL-note.md'
          return {
            totalMatches: 1,
            truncated: false,
            files: [
              {
                filePath: `${rootPath}/${name}`,
                relativePath: name,
                matches: [{ line: 1, column: 1, matchLength: 4, lineContent: `note ${name}` }]
              }
            ]
          }
        },
        cancelSearch: async () => undefined
      }
    }
  })
  seed()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restoreLayoutProperties()
  vi.useRealTimers()
  useAppStore.setState(initial, true)
})

describe('bot chat explorer sources', () => {
  it('defaults to the workspace tree and switches to bot config and back', async () => {
    renderExplorer()
    await settle()

    expect(screen.getByRole('tab', { name: 'Workspace' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'false'
    )
    expect(probe.reads[0]).toMatchObject({
      worktreeId: WORKSPACE_ID,
      worktreePath: REPO_PATH,
      dirPath: REPO_PATH
    })
    expect(probe.reads.some((read) => read.dirPath === HOME_PATH)).toBe(false)
    expect(screen.getByText('project-note.ts')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Bot config' }))
    await settle()

    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(probe.reads.some((read) => read.worktreeId === HOME && read.dirPath === HOME_PATH)).toBe(
      true
    )
    expect(screen.getByText('SOUL.md')).toBeTruthy()
    expect(useAppStore.getState().activeWorktreeId).toBe(HOME)

    fireEvent.click(screen.getByRole('tab', { name: 'Workspace' }))
    await settle()

    expect(screen.getByRole('tab', { name: 'Workspace' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByText('project-note.ts')).toBeTruthy()
    expect(useAppStore.getState().activeWorktreeId).toBe(HOME)
    expect(useAppStore.getState().rightSidebarTab).toBe('explorer')
  })

  it('shows only bot config for a chat with no workspace', async () => {
    seed({
      structuredSessionLaunchDirectoryByTabId: {
        [TAB_ID]: { sessionId: SESSION_ID, launchDirectory: HOME_PATH }
      }
    })
    renderExplorer()
    await settle()

    expect(screen.queryByRole('tab', { name: 'Workspace' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(probe.reads.every((read) => read.dirPath === HOME_PATH)).toBe(true)
    expect(screen.getByText('SOUL.md')).toBeTruthy()
  })

  it('shows no source tabs for an ordinary workspace chat', async () => {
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
    renderExplorer()
    await settle()

    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(probe.reads[0]).toMatchObject({ worktreeId: WORKSPACE_ID, dirPath: REPO_PATH })
    expect(screen.getByText('project-note.ts')).toBeTruthy()
  })

  it('shows no source tabs when a bot home is not on a structured chat', async () => {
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
    renderExplorer()
    await settle()

    expect(screen.queryByRole('tab')).toBeNull()
    expect(probe.reads[0]).toMatchObject({ worktreeId: HOME, dirPath: HOME_PATH })
  })

  it('searches only the displayed source and shows no added scope label', async () => {
    renderExplorer()
    await settle()
    const input = openSearch()
    fireEvent.change(input, { target: { value: 'note' } })
    await settle()

    expect(probe.listCalls.at(-1)?.rootPath).toBe(REPO_PATH)
    expect(screen.getAllByTitle('project-note.ts').length).toBeGreaterThan(0)
    expect(screen.queryAllByTitle('SOUL-note.md')).toHaveLength(0)
    const searchTextOption = document.querySelector('[data-combined-search-search-text]')
    if (!searchTextOption) {
      throw new Error('no search text option')
    }
    fireEvent.click(searchTextOption)
    await settle(400, 2)

    expect(probe.searches.at(-1)?.rootPath).toBe(REPO_PATH)
    expect(screen.getAllByTitle('project-note.ts').length).toBeGreaterThan(0)
    expect(screen.queryAllByTitle('SOUL-note.md')).toHaveLength(0)
    const strip = document.querySelector('[data-ignore-file-explorer-keys]')
    expect(strip?.textContent ?? '').not.toMatch(/orca-modify|bots\/yard|工作区 ·/)

    fireEvent.click(screen.getByRole('tab', { name: 'Bot config' }))
    await settle()
    const homeInput = openSearch()
    fireEvent.change(homeInput, { target: { value: 'note' } })
    await settle()

    expect(probe.listCalls.at(-1)?.rootPath).toBe(HOME_PATH)
    expect(screen.getAllByTitle('SOUL-note.md').length).toBeGreaterThan(0)
    expect(screen.queryAllByTitle('project-note.ts')).toHaveLength(0)
    const homeSearchText = document.querySelector('[data-combined-search-search-text]')
    if (!homeSearchText) {
      throw new Error('no search text option')
    }
    fireEvent.click(homeSearchText)
    await settle(400, 2)

    expect(probe.searches.at(-1)?.rootPath).toBe(HOME_PATH)
    expect(screen.getAllByTitle('SOUL-note.md').length).toBeGreaterThan(0)
    expect(screen.queryAllByTitle('project-note.ts')).toHaveLength(0)
  })

  it('opens files in the displayed source worktree', async () => {
    const openFile = vi.fn(() => 'file-id')
    renderExplorer()
    await settle()
    useAppStore.setState({ openFile })
    await settle()

    await act(async () => {
      fireEvent.click(rowButton('project-note.ts'))
      await Promise.resolve()
    })
    await settle()

    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: `${REPO_PATH}/project-note.ts`,
        worktreeId: WORKSPACE_ID,
        relativePath: 'project-note.ts'
      }),
      expect.objectContaining({ placementWorkspaceId: HOME })
    )

    openFile.mockClear()
    fireEvent.click(screen.getByRole('tab', { name: 'Bot config' }))
    await settle()
    await act(async () => {
      fireEvent.click(rowButton('SOUL.md'))
      await Promise.resolve()
    })
    await settle()

    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: `${HOME_PATH}/SOUL.md`,
        worktreeId: HOME,
        relativePath: 'SOUL.md'
      }),
      expect.objectContaining({ placementWorkspaceId: HOME })
    )
    expect(useAppStore.getState().activeWorktreeId).toBe(HOME)
  })

  it('places a workspace-tab preview tab in the active bot workspace and keeps the file on its worktree', async () => {
    renderExplorer()
    await settle()

    await act(async () => {
      fireEvent.click(rowButton('project-note.ts'))
      await Promise.resolve()
    })
    await settle()

    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === `${REPO_PATH}/project-note.ts`)
    expect(opened).toMatchObject({
      worktreeId: WORKSPACE_ID,
      relativePath: 'project-note.ts',
      isPreview: true
    })
    const homeTabs = state.unifiedTabsByWorktree?.[HOME] ?? []
    const previewTab = homeTabs.find((tab) => tab.entityId === opened?.id)
    expect(previewTab).toMatchObject({ worktreeId: HOME, groupId: GROUP_ID, isPreview: true })
    expect(state.groupsByWorktree?.[HOME]?.[0]?.activeTabId).toBe(previewTab?.id)
    expect(state.unifiedTabsByWorktree?.[WORKSPACE_ID] ?? []).toEqual([])
    expect(state.activeTabTypeByWorktree[HOME]).toBe('editor')
    expect(state.activeWorktreeId).toBe(HOME)
  })

  it('keeps the source tabs while an opened file preview is the active tab', async () => {
    renderExplorer()
    await settle()

    await act(async () => {
      fireEvent.click(rowButton('project-note.ts'))
      await Promise.resolve()
    })
    await settle()

    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === `${REPO_PATH}/project-note.ts`)
    const previewTab = (state.unifiedTabsByWorktree?.[HOME] ?? []).find(
      (tab) => tab.entityId === opened?.id
    )
    expect(previewTab).toMatchObject({ worktreeId: HOME, isPreview: true })
    expect(state.groupsByWorktree?.[HOME]?.[0]?.activeTabId).toBe(previewTab?.id)
    expect(state.activeTabTypeByWorktree[HOME]).toBe('editor')

    expect(screen.getByRole('tab', { name: 'Workspace' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'false'
    )
    expect(screen.getByText('project-note.ts')).toBeTruthy()
    expect(probe.reads.some((read) => read.dirPath === HOME_PATH)).toBe(false)

    fireEvent.click(screen.getByRole('tab', { name: 'Bot config' }))
    await settle()
    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByText('SOUL.md')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Workspace' }))
    await settle()
    expect(screen.getByRole('tab', { name: 'Workspace' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByText('project-note.ts')).toBeTruthy()
  })

  it('keeps the bot config source while a preview opens from its tree', async () => {
    renderExplorer()
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: 'Bot config' }))
    await settle()

    await act(async () => {
      fireEvent.click(rowButton('SOUL.md'))
      await Promise.resolve()
    })
    await settle()

    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === `${HOME_PATH}/SOUL.md`)
    const previewTab = (state.unifiedTabsByWorktree?.[HOME] ?? []).find(
      (tab) => tab.entityId === opened?.id
    )
    expect(previewTab).toMatchObject({ worktreeId: HOME, isPreview: true })
    expect(state.groupsByWorktree?.[HOME]?.[0]?.activeTabId).toBe(previewTab?.id)

    expect(screen.getByRole('tab', { name: 'Bot config' }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(screen.getByRole('tab', { name: 'Workspace' })).toBeTruthy()
    expect(screen.getByText('SOUL.md')).toBeTruthy()
    expect(probe.reads.at(-1)).toMatchObject({ worktreeId: HOME, dirPath: HOME_PATH })
  })

  it('places a search-result preview in the active bot workspace', async () => {
    renderExplorer()
    await settle()
    const input = openSearch()
    fireEvent.change(input, { target: { value: 'note' } })
    await settle()
    const searchTextOption = document.querySelector('[data-combined-search-search-text]')
    if (!searchTextOption) {
      throw new Error('no search text option')
    }
    fireEvent.click(searchTextOption)
    await settle(400, 2)

    fireEvent.click(screen.getByTitle('project-note.ts:1'))
    await settle()

    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === `${REPO_PATH}/project-note.ts`)
    expect(opened).toMatchObject({ worktreeId: WORKSPACE_ID })
    const previewTab = (state.unifiedTabsByWorktree?.[HOME] ?? []).find(
      (tab) => tab.entityId === opened?.id
    )
    expect(previewTab).toMatchObject({ worktreeId: HOME, groupId: GROUP_ID })
    expect(state.unifiedTabsByWorktree?.[WORKSPACE_ID] ?? []).toEqual([])
  })

  it('places a row-menu markdown preview in the active bot workspace', async () => {
    renderExplorer()
    await settle()

    fireEvent.contextMenu(rowButton('README.md'))
    await settle()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open Markdown Preview' }))
    await settle()

    const state = useAppStore.getState()
    const previewFile = state.openFiles.find(
      (file) => file.filePath === `${REPO_PATH}/README.md` && file.mode === 'markdown-preview'
    )
    expect(previewFile).toMatchObject({ worktreeId: WORKSPACE_ID })
    expect(
      (state.unifiedTabsByWorktree?.[HOME] ?? []).some((tab) => tab.entityId === previewFile?.id)
    ).toBe(true)
    expect(state.unifiedTabsByWorktree?.[WORKSPACE_ID] ?? []).toEqual([])
  })
})
