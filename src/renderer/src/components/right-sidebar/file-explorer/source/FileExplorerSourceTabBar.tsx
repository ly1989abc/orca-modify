import { appStoreActions } from '@/store/actions'
import type { FileExplorerSourceTarget } from '@/lib/workspace/explorer/file-explorer-source'
import { FileExplorerSourceTabs } from './FileExplorerSourceTabs'

export function FileExplorerSourceTabBar({
  target
}: {
  target: FileExplorerSourceTarget
}): React.JSX.Element | null {
  if (!target.tabs || !target.selectedTab || !target.botChat) {
    return null
  }
  const { chatTabId } = target.botChat
  return (
    <FileExplorerSourceTabs
      tabs={target.tabs}
      selected={target.selectedTab}
      onSelect={(source) => appStoreActions.setFileExplorerSource(chatTabId, source)}
    />
  )
}
