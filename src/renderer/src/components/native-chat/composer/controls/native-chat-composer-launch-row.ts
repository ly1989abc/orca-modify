import { getFolderWorkspaceWorktree } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { Worktree } from '../../../../../../shared/worktree/types'

type LaunchDirectoryCatalog = {
  worktreesByRepo?: Record<string, readonly Worktree[]>
  detectedWorktreesByRepo?: Record<string, { worktrees?: readonly Worktree[] }>
  folderWorkspaces?: readonly FolderWorkspace[]
}

/** The catalog row a chat's pinned launch directory runs in, when a known workspace sits exactly there. */
export function findKnownWorktreeByPath(
  catalog: LaunchDirectoryCatalog,
  launchDirectory: string | null | undefined
): Worktree | undefined {
  if (!launchDirectory) {
    return undefined
  }
  const normalized = normalizeRuntimePathForComparison(launchDirectory)
  const matches = (path: string | undefined): boolean =>
    path !== undefined && normalizeRuntimePathForComparison(path) === normalized
  for (const rows of Object.values(catalog.worktreesByRepo ?? {})) {
    const found = rows.find((row) => matches(row.path))
    if (found) {
      return found
    }
  }
  for (const result of Object.values(catalog.detectedWorktreesByRepo ?? {})) {
    const found = result.worktrees?.find((row) => matches(row.path))
    if (found) {
      return found
    }
  }
  const folder = (catalog.folderWorkspaces ?? []).find((workspace) => matches(workspace.folderPath))
  return folder ? getFolderWorkspaceWorktree(folder) : undefined
}

/** Renderer-safe folder name of a directory (no node:path in the renderer bundle). */
export function pathBasename(directory: string): string {
  return directory.match(/[^\\/]+$/)?.[0] ?? directory
}
