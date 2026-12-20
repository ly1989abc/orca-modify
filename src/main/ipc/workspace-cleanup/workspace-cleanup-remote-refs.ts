import { createHash } from 'node:crypto'
import { gitRepositoryPathKey } from '../../../shared/git/metadata/git-repository-path-key'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { offlineGitEnv } from '../../git/command-runner/git-environment/git-process-env'
import {
  WORKSPACE_CLEANUP_GIT_READ_TIMEOUT_MS,
  WorkspaceCleanupScanCancelledError,
  withWorkspaceCleanupTimeout
} from './workspace-cleanup-scan-primitives'

export type WorkspaceCleanupRemoteRefs = { hash: string; oidsByBranch: Map<string, string[]> }

// Remote refs move only on fetches; a slow repository's listing must not repeat on every hourly pass.
export const WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS = 6 * 60 * 60 * 1000
const MAX_CACHED_REPOS = 64

type CachedRemoteRefs = { value: WorkspaceCleanupRemoteRefs | null; nextReadAt: number }
type ReadResult =
  | { kind: 'success'; value: WorkspaceCleanupRemoteRefs }
  | { kind: 'failed' }
  | { kind: 'cancelled' }

const remoteRefsCache = new Map<string, CachedRemoteRefs>()
const remoteRefsInFlight = new Map<string, Promise<WorkspaceCleanupRemoteRefs | null>>()

/** @internal - exposed for tests only */
export function _resetWorkspaceCleanupRemoteRefsCache(): void {
  remoteRefsCache.clear()
  remoteRefsInFlight.clear()
}

function cacheKey(repoPath: string): string {
  return gitRepositoryPathKey(repoPath)
}

function setCachedRemoteRefs(key: string, value: CachedRemoteRefs): void {
  remoteRefsCache.delete(key)
  remoteRefsCache.set(key, value)
  while (remoteRefsCache.size > MAX_CACHED_REPOS) {
    const oldest = remoteRefsCache.keys().next().value
    if (oldest === undefined) {
      return
    }
    remoteRefsCache.delete(oldest)
  }
}

async function readRemoteRefsFromGit(
  repoPath: string,
  signal: AbortSignal | undefined
): Promise<ReadResult> {
  try {
    const { stdout } = await withWorkspaceCleanupTimeout(
      (timeoutSignal) =>
        gitExecFileAsync(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes'], {
          cwd: repoPath,
          env: offlineGitEnv(),
          signal: timeoutSignal
        }),
      WORKSPACE_CLEANUP_GIT_READ_TIMEOUT_MS,
      'Timed out listing remote refs.',
      signal
    )
    const oidsByBranch = new Map<string, string[]>()
    for (const line of stdout.split('\n')) {
      // A slash in a remote name hides its refs here, which can only delay a cleanup.
      const match = /^(\S+) refs\/remotes\/[^/]+\/(.+)$/.exec(line)
      if (match) {
        const oids = oidsByBranch.get(match[2]) ?? []
        oids.push(match[1])
        oidsByBranch.set(match[2], oids)
      }
    }
    return {
      kind: 'success',
      value: { hash: createHash('sha1').update(stdout).digest('hex'), oidsByBranch }
    }
  } catch (error) {
    return error instanceof WorkspaceCleanupScanCancelledError || signal?.aborted === true
      ? { kind: 'cancelled' }
      : { kind: 'failed' }
  }
}

/** One listing serves a repo's hourly cleanup passes for a freshness window; concurrent readers share a flight. */
export async function readWorkspaceCleanupRemoteRefs(
  repoPath: string,
  signal: AbortSignal | undefined,
  now = Date.now()
): Promise<WorkspaceCleanupRemoteRefs | null> {
  const key = cacheKey(repoPath)
  const cached = remoteRefsCache.get(key)
  if (cached && now < cached.nextReadAt) {
    return cached.value
  }
  const flight = remoteRefsInFlight.get(key)
  if (flight) {
    return flight
  }
  const previous = cached?.value ?? null
  const pending = (async () => {
    const result = await readRemoteRefsFromGit(repoPath, signal)
    if (result.kind === 'cancelled') {
      return null
    }
    if (result.kind === 'success') {
      setCachedRemoteRefs(key, {
        value: result.value,
        nextReadAt: now + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
      })
      return result.value
    }
    // Keep the last good listing and back off; a slow disk must not turn every pass into a timeout.
    setCachedRemoteRefs(key, {
      value: previous,
      nextReadAt: now + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
    })
    return previous
  })().finally(() => {
    if (remoteRefsInFlight.get(key) === pending) {
      remoteRefsInFlight.delete(key)
    }
  })
  remoteRefsInFlight.set(key, pending)
  return pending
}
