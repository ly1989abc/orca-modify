import { expect, it } from 'vitest'
import { structuredSessionProjectDirectory } from './structured-session-project-directory'

const REPO = { path: 'E:\\works\\orca-modify', kind: 'git' as const }
const WORKTREE = 'C:\\Users\\liyong\\orca\\workspaces\\orca-modify\\lane'
const WORKTREE_ID = `repo-1::${WORKTREE}`

function record(location: {
  executionHostId?: 'local' | `ssh:${string}` | `runtime:${string}`
  wslDistro?: string | null
  workspaceId?: string
  workspaceKind?: 'git-worktree' | 'folder'
}) {
  return {
    location: {
      executionHostId: location.executionHostId ?? ('local' as const),
      wslDistro: location.wslDistro ?? null,
      workspaceId: location.workspaceId ?? WORKTREE_ID,
      workspaceKind: location.workspaceKind ?? ('git-worktree' as const)
    }
  }
}

it('files a worker in a local git worktree under its project checkout', () => {
  expect(
    structuredSessionProjectDirectory(record({}), {
      getRepo: () => REPO,
      isWorkerSession: true,
      reuseProjectChatCwd: false
    })
  ).toBe(REPO.path)
})

it('lets a non-worker worktree chat opt in through the setting', () => {
  const deps = { getRepo: () => REPO, isWorkerSession: false }
  expect(
    structuredSessionProjectDirectory(record({}), { ...deps, reuseProjectChatCwd: false })
  ).toBeNull()
  expect(
    structuredSessionProjectDirectory(record({}), { ...deps, reuseProjectChatCwd: true })
  ).toBe(REPO.path)
})

it('leaves folder workspaces, remote hosts, WSL, main checkouts and folder repos unchanged', () => {
  const worker = { getRepo: () => REPO, isWorkerSession: true, reuseProjectChatCwd: true }
  expect(structuredSessionProjectDirectory(record({ workspaceKind: 'folder' }), worker)).toBeNull()
  expect(
    structuredSessionProjectDirectory(record({ executionHostId: 'ssh:host-1' }), worker)
  ).toBeNull()
  expect(structuredSessionProjectDirectory(record({ wslDistro: 'Ubuntu' }), worker)).toBeNull()
  expect(
    structuredSessionProjectDirectory(record({ workspaceId: `repo-1::${REPO.path}` }), worker)
  ).toBeNull()
  expect(
    structuredSessionProjectDirectory(record({}), {
      getRepo: () => ({ path: REPO.path, kind: 'folder' }),
      isWorkerSession: true,
      reuseProjectChatCwd: true
    })
  ).toBeNull()
  expect(
    structuredSessionProjectDirectory(record({}), {
      getRepo: () => undefined,
      isWorkerSession: true,
      reuseProjectChatCwd: true
    })
  ).toBeNull()
})
