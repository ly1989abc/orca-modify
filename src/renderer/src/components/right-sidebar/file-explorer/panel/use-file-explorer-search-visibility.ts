import { useCallback, useState } from 'react'

/** Explorer search open state tracks the active workspace and reopens on external triggers. */
export function useFileExplorerSearchVisibility(
  activeWorktreeId: string | null,
  searchActive: boolean,
  hasPendingSearchTrigger: boolean
): { searchOpen: boolean; setSearchOpen: (open: boolean) => void } {
  const [searchOpenState, setSearchOpenState] = useState<{
    worktreeId: string | null
    open: boolean
  }>(() => ({ worktreeId: activeWorktreeId, open: searchActive || hasPendingSearchTrigger }))
  if (searchOpenState.worktreeId !== activeWorktreeId) {
    setSearchOpenState({
      worktreeId: activeWorktreeId,
      open: searchActive || hasPendingSearchTrigger
    })
  } else if (hasPendingSearchTrigger && !searchOpenState.open) {
    setSearchOpenState({ worktreeId: activeWorktreeId, open: true })
  }
  const searchOpen =
    searchOpenState.worktreeId === activeWorktreeId
      ? searchOpenState.open || hasPendingSearchTrigger
      : searchActive || hasPendingSearchTrigger
  const setSearchOpen = useCallback(
    (open: boolean) => setSearchOpenState({ worktreeId: activeWorktreeId, open }),
    [activeWorktreeId]
  )
  return { searchOpen, setSearchOpen }
}
