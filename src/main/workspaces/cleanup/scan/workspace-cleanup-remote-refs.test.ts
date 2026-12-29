import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitExecFile from '../../../git/command-runner/git-exec-file'

type GitResponse = { stdout: string; stderr: string }

const gitCalls = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  calls: [] as { args: string[]; signal?: AbortSignal }[],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  handler: null as
    | null
    | ((
        args: string[],
        options: Parameters<typeof GitExecFile.gitExecFileAsync>[1]
      ) => Promise<GitResponse>)
}))

vi.mock('../../../git/command-runner/git-exec-file', async (importOriginal) => {
  const actual = await importOriginal<typeof GitExecFile>()
  return {
    ...actual,
    gitExecFileAsync: (
      args: string[],
      options: Parameters<typeof actual.gitExecFileAsync>[1]
    ): Promise<GitResponse> => {
      gitCalls.calls.push({ args, signal: options.signal })
      return gitCalls.handler
        ? gitCalls.handler(args, options)
        : actual.gitExecFileAsync(args, options)
    }
  }
})

import {
  WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS,
  _resetWorkspaceCleanupRemoteRefsCache,
  readWorkspaceCleanupRemoteRefs
} from './workspace-cleanup-remote-refs'

const NOW = 1_800_000_000_000
const tempDirs: string[] = []

afterEach(() => {
  vi.useRealTimers()
  _resetWorkspaceCleanupRemoteRefsCache()
  gitCalls.handler = null
  gitCalls.calls.length = 0
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

beforeEach(() => {
  _resetWorkspaceCleanupRemoteRefsCache()
  gitCalls.handler = null
  gitCalls.calls.length = 0
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

function createRepoWithRemoteRefs(): { repoPath: string; first: string; second: string } {
  const repoPath = realpathSync(mkdtempSync(join(tmpdir(), 'orca-cleanup-remote-refs-')))
  tempDirs.push(repoPath)
  execFileSync('git', ['init', '-b', 'main', repoPath])
  writeFileSync(join(repoPath, 'one.txt'), 'one\n')
  git(repoPath, ['add', 'one.txt'])
  git(repoPath, ['commit', '-m', 'one'])
  const first = git(repoPath, ['rev-parse', 'HEAD'])
  git(repoPath, ['update-ref', 'refs/remotes/origin/main', first])
  git(repoPath, ['update-ref', 'refs/remotes/origin/feature/topic', first])
  writeFileSync(join(repoPath, 'two.txt'), 'two\n')
  git(repoPath, ['add', 'two.txt'])
  git(repoPath, ['commit', '-m', 'two'])
  const second = git(repoPath, ['rev-parse', 'HEAD'])
  git(repoPath, ['update-ref', 'refs/remotes/upstream/feature/topic', second])
  return { repoPath, first, second }
}

describe('readWorkspaceCleanupRemoteRefs', () => {
  // Real git ref scans and temporary checkout cleanup can exceed Vitest's default timeout on Windows CI.
  it('lists remote refs once per freshness window and parses a real repository', async () => {
    const { repoPath, first, second } = createRepoWithRemoteRefs()
    const raw = execFileSync(
      'git',
      ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes'],
      { cwd: repoPath, encoding: 'utf8' }
    )
    const expectedHash = createHash('sha1').update(raw).digest('hex')

    const initial = await readWorkspaceCleanupRemoteRefs(repoPath, undefined, NOW)
    expect(initial?.hash).toBe(expectedHash)
    expect(initial?.oidsByBranch.get('main')).toEqual([first])
    expect(initial?.oidsByBranch.get('feature/topic')).toEqual([first, second])
    expect(gitCalls.calls).toHaveLength(1)
    expect(gitCalls.calls[0]?.args).toEqual([
      'for-each-ref',
      '--format=%(objectname) %(refname)',
      'refs/remotes'
    ])

    const cached = await readWorkspaceCleanupRemoteRefs(
      repoPath,
      undefined,
      NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS - 1
    )
    expect(cached).toBe(initial)
    expect(gitCalls.calls).toHaveLength(1)

    const refreshed = await readWorkspaceCleanupRemoteRefs(
      repoPath,
      undefined,
      NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
    )
    expect(refreshed?.hash).toBe(expectedHash)
    expect(gitCalls.calls).toHaveLength(2)
  }, 60_000)

  it('coalesces concurrent reads for one repo and keeps repos separate', async () => {
    const pending: ((value: GitResponse) => void)[] = []
    gitCalls.handler = () =>
      new Promise<GitResponse>((resolve) => {
        pending.push(resolve)
      })

    const firstRead = readWorkspaceCleanupRemoteRefs('/repo/a', undefined, NOW)
    const joinedRead = readWorkspaceCleanupRemoteRefs('/repo/a', undefined, NOW)
    const otherRead = readWorkspaceCleanupRemoteRefs('/repo/b', undefined, NOW)
    expect(gitCalls.calls).toHaveLength(2)
    expect(pending).toHaveLength(2)

    pending[0]!({ stdout: 'aaaa refs/remotes/origin/a\n', stderr: '' })
    pending[1]!({ stdout: 'bbbb refs/remotes/origin/b\n', stderr: '' })
    const [a, joined, b] = await Promise.all([firstRead, joinedRead, otherRead])
    expect(a?.oidsByBranch.get('a')).toEqual(['aaaa'])
    expect(joined).toBe(a)
    expect(b?.oidsByBranch.get('b')).toEqual(['bbbb'])

    await expect(readWorkspaceCleanupRemoteRefs('/repo/a', undefined, NOW + 1)).resolves.toBe(a)
    expect(gitCalls.calls).toHaveLength(2)
  })

  it('serves cached refs through a timeout, backs off, then retries after the window', async () => {
    gitCalls.handler = () =>
      Promise.resolve({ stdout: 'aaaa refs/remotes/origin/main\n', stderr: '' })
    const cached = await readWorkspaceCleanupRemoteRefs('/repo/slow', undefined, NOW)
    expect(cached?.oidsByBranch.get('main')).toEqual(['aaaa'])

    let timedOutSignal: AbortSignal | undefined
    gitCalls.handler = (_args, options) => {
      timedOutSignal = options.signal
      return new Promise<GitResponse>(() => {})
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const refresh = readWorkspaceCleanupRemoteRefs(
      '/repo/slow',
      undefined,
      NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
    )
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(refresh).resolves.toBe(cached)
    expect(timedOutSignal?.aborted).toBe(true)
    expect(gitCalls.calls).toHaveLength(2)

    gitCalls.handler = () =>
      Promise.resolve({ stdout: 'bbbb refs/remotes/origin/main\n', stderr: '' })
    const backedOff = await readWorkspaceCleanupRemoteRefs(
      '/repo/slow',
      undefined,
      NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS + 1
    )
    expect(backedOff).toBe(cached)
    expect(gitCalls.calls).toHaveLength(2)

    const recovered = await readWorkspaceCleanupRemoteRefs(
      '/repo/slow',
      undefined,
      NOW + 2 * WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
    )
    expect(recovered?.oidsByBranch.get('main')).toEqual(['bbbb'])
    expect(gitCalls.calls).toHaveLength(3)
  })

  it('returns null when the first read fails and retries after the freshness window', async () => {
    gitCalls.handler = () => Promise.reject(new Error('git failed'))
    await expect(
      readWorkspaceCleanupRemoteRefs('/repo/failing', undefined, NOW)
    ).resolves.toBeNull()
    expect(gitCalls.calls).toHaveLength(1)

    await expect(
      readWorkspaceCleanupRemoteRefs(
        '/repo/failing',
        undefined,
        NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS - 1
      )
    ).resolves.toBeNull()
    expect(gitCalls.calls).toHaveLength(1)

    gitCalls.handler = () =>
      Promise.resolve({ stdout: 'cccc refs/remotes/origin/main\n', stderr: '' })
    const recovered = await readWorkspaceCleanupRemoteRefs(
      '/repo/failing',
      undefined,
      NOW + WORKSPACE_CLEANUP_REMOTE_REFS_TTL_MS
    )
    expect(recovered?.oidsByBranch.get('main')).toEqual(['cccc'])
    expect(gitCalls.calls).toHaveLength(2)
  })
})
