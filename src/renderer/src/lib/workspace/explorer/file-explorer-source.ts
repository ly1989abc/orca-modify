import type { Bot } from '../../../../../shared/bot-types'
import { resolveWorkspaceAgent } from '../../../../../shared/bots/work/workspace-agent-resolution'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../../shared/workspace/identity/workspace-scope'
import { physicalWorkspaceOf } from '../../../../../shared/workspace/identity/person-workspace-key'
import type { Worktree } from '../../../../../shared/worktree/types'
import { selectLastFocusedChatTab } from '@/store/slices/tabs/active-tab-selection'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import type { AppState } from '@/store/types'
import { findKnownWorktreeByPath } from '../catalog/known-worktree-by-path'

export type FileExplorerSourceTab = 'workspace' | 'bot-config'

export type FileExplorerSourceState = Pick<
  AppState,
  | 'activeWorktreeId'
  | 'activeWorkspaceExecutionHostId'
  | 'activeGroupIdByWorktree'
  | 'groupsByWorktree'
  | 'unifiedTabsByWorktree'
  | 'structuredSessionLaunchDirectoryByTabId'
  | 'worktreesByRepo'
  | 'detectedWorktreesByRepo'
  | 'folderWorkspaces'
  | 'repos'
  | 'projectGroups'
  | 'floatingWorkspacePath'
  | 'fileExplorerSourceByChatTabId'
>

export type BotChatExplorerTarget = {
  chatTabId: string
  botHomeWorktreeId: string
  /** The project workspace the chat's launch directory maps to; null when it has none. */
  workspace: Worktree | null
}

export type FileExplorerSourceTarget = {
  /** Set only while the active workspace is a bot's home showing a structured chat. */
  botChat: BotChatExplorerTarget | null
  /** Source tabs to draw; null outside a bot chat. */
  tabs: readonly FileExplorerSourceTab[] | null
  selectedTab: FileExplorerSourceTab | null
  /** Worktree the Explorer tree, file actions and content search address. */
  worktreeId: string | null
  worktree: Worktree | null
  /** Host of the workspace source; undefined keeps the active workspace's host. */
  hostId: ExecutionHostId | undefined
}

const BOT_CHAT_TABS: readonly FileExplorerSourceTab[] = ['workspace', 'bot-config']
const BOT_CONFIG_ONLY_TABS: readonly FileExplorerSourceTab[] = ['bot-config']

function isBotHomeRow(
  row: Worktree,
  activeWorktreeId: string,
  physicalActiveWorktreeId: string,
  homeFolderPath: string | undefined
): boolean {
  if (row.id === activeWorktreeId || row.id === physicalActiveWorktreeId) {
    return true
  }
  return (
    homeFolderPath !== undefined &&
    normalizeRuntimePathForComparison(row.path) ===
      normalizeRuntimePathForComparison(homeFolderPath)
  )
}

export function resolveBotChatExplorerTarget(
  state: FileExplorerSourceState,
  bots: readonly Bot[],
  activeWorktreeId: string | null
): BotChatExplorerTarget | null {
  if (!activeWorktreeId || bots.length === 0) {
    return null
  }
  const physical = physicalWorkspaceOf(activeWorktreeId)
  if (parseWorkspaceKey(physical)?.type !== 'folder') {
    return null
  }
  if (resolveWorkspaceAgent(bots, physical) === null) {
    return null
  }
  const chatTab = selectLastFocusedChatTab(state, activeWorktreeId)
  if (!chatTab) {
    return null
  }
  const pinned = state.structuredSessionLaunchDirectoryByTabId[chatTab.id]
  if (!pinned || pinned.sessionId !== chatTab.entityId || !pinned.launchDirectory) {
    return { chatTabId: chatTab.id, botHomeWorktreeId: activeWorktreeId, workspace: null }
  }
  const folderWorkspaces: readonly FolderWorkspace[] = state.folderWorkspaces ?? []
  const homePath = folderWorkspaces.find(
    (row) => folderWorkspaceKey(row.id) === physical
  )?.folderPath
  const workspace = findKnownWorktreeByPath(
    {
      worktreesByRepo: state.worktreesByRepo,
      detectedWorktreesByRepo: state.detectedWorktreesByRepo,
      folderWorkspaces
    },
    pinned.launchDirectory
  )
  if (!workspace || isBotHomeRow(workspace, activeWorktreeId, physical, homePath)) {
    return { chatTabId: chatTab.id, botHomeWorktreeId: activeWorktreeId, workspace: null }
  }
  return { chatTabId: chatTab.id, botHomeWorktreeId: activeWorktreeId, workspace }
}

function activeWorktreeTarget(
  state: FileExplorerSourceState,
  activeWorktreeId: string | null
): Pick<FileExplorerSourceTarget, 'worktreeId' | 'worktree' | 'hostId'> {
  const host = state.activeWorkspaceExecutionHostId ?? undefined
  return {
    worktreeId: activeWorktreeId,
    worktree: activeWorktreeId
      ? (findKnownWorktreeById(state, activeWorktreeId, host) ?? null)
      : null,
    hostId: undefined
  }
}

export function resolveFileExplorerSource(
  state: FileExplorerSourceState,
  bots: readonly Bot[],
  selectedByChatTabId: Readonly<
    Record<string, FileExplorerSourceTab>
  > = state.fileExplorerSourceByChatTabId
): FileExplorerSourceTarget {
  const activeWorktreeId = state.activeWorktreeId
  const botChat = resolveBotChatExplorerTarget(state, bots, activeWorktreeId)
  if (!botChat) {
    return {
      botChat: null,
      tabs: null,
      selectedTab: null,
      ...activeWorktreeTarget(state, activeWorktreeId)
    }
  }
  const tabs = botChat.workspace ? BOT_CHAT_TABS : BOT_CONFIG_ONLY_TABS
  const preferred = selectedByChatTabId[botChat.chatTabId]
  const selectedTab: FileExplorerSourceTab =
    botChat.workspace && preferred !== 'bot-config' ? 'workspace' : 'bot-config'
  if (selectedTab === 'workspace' && botChat.workspace) {
    return {
      botChat,
      tabs,
      selectedTab,
      worktreeId: botChat.workspace.id,
      worktree: botChat.workspace,
      hostId: botChat.workspace.hostId
    }
  }
  return {
    botChat,
    tabs,
    selectedTab,
    ...activeWorktreeTarget(state, activeWorktreeId)
  }
}

/** The worktree a search seed or reset targets, following the Explorer's active source tab. */
export function resolveFileExplorerSourceWorktreeId(
  state: FileExplorerSourceState,
  bots: readonly Bot[]
): string | null {
  return resolveFileExplorerSource(state, bots).worktreeId
}
