import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { isStructuredTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'

/** The active group's active tab in a worktree. */
export function selectActiveTabForWorktree(
  state: {
    activeGroupIdByWorktree: Record<string, string>
    groupsByWorktree: Record<string, TabGroup[]>
    unifiedTabsByWorktree: Record<string, Tab[]>
  },
  worktreeId: string
): Tab | null {
  const groupId = state.activeGroupIdByWorktree[worktreeId]
  const group = (state.groupsByWorktree[worktreeId] ?? []).find(
    (candidate) => candidate.id === groupId
  )
  if (!group?.activeTabId) {
    return null
  }
  return (
    (state.unifiedTabsByWorktree[worktreeId] ?? []).find((tab) => tab.id === group.activeTabId) ??
    null
  )
}

/** The tab in front of the window: the active workspace's, while its tabs are the view. */
export function selectFrontTab(state: {
  activeView: string
  activeWorkspaceKey: string | null
  activeWorktreeId: string | null
  activeGroupIdByWorktree: Record<string, string>
  groupsByWorktree: Record<string, TabGroup[]>
  unifiedTabsByWorktree: Record<string, Tab[]>
}): Tab | null {
  const workspaceId = state.activeWorkspaceKey ?? state.activeWorktreeId
  return workspaceId && state.activeView === 'terminal'
    ? selectActiveTabForWorktree(state, workspaceId)
    : null
}

/** The tab the workspace's focused tab group shows. */
export function selectFocusedTab(
  state: {
    groupsByWorktree: Record<string, TabGroup[] | undefined>
    activeGroupIdByWorktree: Record<string, string | undefined>
    unifiedTabsByWorktree: Record<string, Tab[] | undefined>
  },
  worktreeId: string | null
): Tab | null {
  if (!worktreeId) {
    return null
  }
  const groups = state.groupsByWorktree[worktreeId]
  const groupId = state.activeGroupIdByWorktree[worktreeId] ?? groups?.[0]?.id
  const tabId = groups?.find((group) => group.id === groupId)?.activeTabId
  return (tabId && state.unifiedTabsByWorktree[worktreeId]?.find((tab) => tab.id === tabId)) || null
}

/** The native chat in the workspace's focused tab group, if that group shows one. */
export function selectFocusedChatTab(
  state: Parameters<typeof selectFocusedTab>[0],
  worktreeId: string | null
): Tab | null {
  const tab = selectFocusedTab(state, worktreeId)
  return tab && isStructuredTab(tab) ? tab : null
}
