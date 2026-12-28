import {
  getFileExplorerOperationOwnerFromState,
  type FileExplorerOwnerState
} from '@/lib/files/explorer/file-explorer-operation-owner'
import type { FileExplorerOperationOwner } from '@/lib/files/explorer/file-explorer-types'
import type { FileExplorerSourceTarget } from '@/lib/workspace/explorer/file-explorer-source'

export type FilesProps = {
  target: FileExplorerSourceTarget
  owner: FileExplorerOperationOwner
}

export function ownerForSource(
  state: FileExplorerOwnerState,
  target: FileExplorerSourceTarget
): FileExplorerOperationOwner {
  return getFileExplorerOperationOwnerFromState(state, target.worktreeId, target.hostId)
}

export { FileExplorerSourceTabBar } from './FileExplorerSourceTabBar'
export { useFileExplorerSource } from './use-file-explorer-source'
