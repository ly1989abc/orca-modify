export { findKnownWorktreeByPath } from '@/lib/workspace/catalog/known-worktree-by-path'

/** Renderer-safe folder name of a directory (no node:path in the renderer bundle). */
export function pathBasename(directory: string): string {
  return directory.match(/[^\\/]+$/)?.[0] ?? directory
}
