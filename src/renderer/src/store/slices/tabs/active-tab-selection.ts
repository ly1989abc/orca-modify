import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { isStructuredTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import { normalizeWorkspaceSessionKeyToWorkspaceId } from '../../../../../shared/workspace/identity/workspace-scope'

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
    ? selectActiveTabForWorktree(state, normalizeWorkspaceSessionKeyToWorkspaceId(workspaceId))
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

/** A tab focus stamp is a positive wall-clock time; 0 ranks a never-visited tab below any visit. */
function focusStamp(tab: Tab): number {
  const at = tab.lastFocusedAt
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0
}

/** The native chat the workspace's focused group shows, else the one its tabs last focused, so an
 *  editor or terminal in front of a chat the workspace still holds does not hide it. */
export function selectLastFocusedChatTab(
  state: Parameters<typeof selectFocusedTab>[0],
  worktreeId: string | null
): Tab | null {
  const focused = selectFocusedChatTab(state, worktreeId)
  if (focused || !worktreeId) {
    return focused
  }
  const chats = (state.unifiedTabsByWorktree[worktreeId] ?? []).filter(isStructuredTab)
  if (chats.length <= 1) {
    return chats[0] ?? null
  }
  const groups = state.groupsByWorktree[worktreeId] ?? []
  const group =
    groups.find((row) => row.id === state.activeGroupIdByWorktree[worktreeId]) ?? groups[0]
  // The group's MRU is newest last, so its later chat was focused more recently.
  const recent = group?.recentTabIds ?? []
  return (
    [...chats].sort(
      (a, b) =>
        focusStamp(b) - focusStamp(a) ||
        recent.indexOf(b.id) - recent.indexOf(a.id) ||
        b.createdAt - a.createdAt
    )[0] ?? null
  )
}
