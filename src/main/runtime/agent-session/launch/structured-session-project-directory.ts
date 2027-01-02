import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '#shared/file-access/cross-platform-path'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Repo } from '#shared/repository/repo-types'
import { isFolderRepo } from '#shared/repository/repo-kind'
import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'

export type StructuredSessionProjectDirectoryRecord = Pick<
  AgentSessionRecord,
  'location' | 'sessionId'
>

export type StructuredSessionProjectDirectoryDeps = {
  getRepo: (repoId: string) => Pick<Repo, 'path' | 'kind'> | undefined
  /** A structured worker always files its Claude session under the project checkout. */
  isWorkerSession: boolean
  /** Non-worker worktree chats reuse the project checkout by default; explicit false keeps their own bucket. */
  reuseProjectChatCwd: boolean
}

/**
 * The project checkout a local git-worktree chat belongs to, for Claude's project identity
 * (transcripts and auto memory). Null keeps the launch folder's own bucket: folder workspaces,
 * remote/WSL sessions, the main checkout itself, and worktree chats when reuseProjectChatCwd is off.
 */
export function structuredSessionProjectDirectory(
  record: Pick<AgentSessionRecord, 'location'>,
  deps: StructuredSessionProjectDirectoryDeps
): string | null {
  const { location } = record
  if (
    location.workspaceKind !== 'git-worktree' ||
    location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    location.wslDistro !== null
  ) {
    return null
  }
  if (!deps.isWorkerSession && !deps.reuseProjectChatCwd) {
    return null
  }
  const parsed = splitWorktreeIdForFilesystem(location.workspaceId)
  if (!parsed?.repoId || !parsed.worktreePath) {
    return null
  }
  const repo = deps.getRepo(parsed.repoId)
  if (!repo?.path?.trim() || isFolderRepo(repo)) {
    return null
  }
  if (
    normalizeRuntimePathForComparison(repo.path) ===
    normalizeRuntimePathForComparison(parsed.worktreePath)
  ) {
    return null
  }
  return repo.path
}
