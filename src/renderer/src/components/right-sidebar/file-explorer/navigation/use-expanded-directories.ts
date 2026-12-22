import { useMemo } from 'react'
import { getExplorerEffectiveExpanded } from './file-explorer-display-root'

export function useExpandedDirectories(expanded: Set<string>, root: string | null): Set<string> {
  return useMemo(() => getExplorerEffectiveExpanded(expanded, root), [expanded, root])
}
