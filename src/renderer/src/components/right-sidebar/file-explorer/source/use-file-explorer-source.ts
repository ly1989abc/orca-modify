import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import type { AppState } from '@/store/types'
import { useWorkspaceAgents } from '@/lib/bots/workspaces/bot-workspace'
import {
  resolveFileExplorerSource,
  type FileExplorerSourceState,
  type FileExplorerSourceTarget
} from '@/lib/workspace/explorer/file-explorer-source'

function selectFileExplorerSourceState(state: AppState): FileExplorerSourceState {
  return {
    activeWorktreeId: state.activeWorktreeId,
    activeWorkspaceExecutionHostId: state.activeWorkspaceExecutionHostId,
    activeGroupIdByWorktree: state.activeGroupIdByWorktree,
    groupsByWorktree: state.groupsByWorktree,
    unifiedTabsByWorktree: state.unifiedTabsByWorktree,
    structuredSessionLaunchDirectoryByTabId: state.structuredSessionLaunchDirectoryByTabId,
    worktreesByRepo: state.worktreesByRepo,
    detectedWorktreesByRepo: state.detectedWorktreesByRepo,
    folderWorkspaces: state.folderWorkspaces,
    repos: state.repos,
    projectGroups: state.projectGroups,
    floatingWorkspacePath: state.floatingWorkspacePath,
    fileExplorerSourceByChatTabId: state.fileExplorerSourceByChatTabId
  }
}

/** The worktree the Explorer shows: a bot chat's workspace or bot home, else the active workspace. */
export function useFileExplorerSource(): FileExplorerSourceTarget {
  const state = useAppStore(useShallow(selectFileExplorerSourceState))
  const bots = useWorkspaceAgents(state.activeWorktreeId)
  return useMemo(() => resolveFileExplorerSource(state, bots), [state, bots])
}
