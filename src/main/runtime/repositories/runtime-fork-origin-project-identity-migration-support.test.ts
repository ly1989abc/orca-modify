import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'

const mocks = vi.hoisted(() => ({
  getProjectRuntimeReadGitOptions: vi.fn(),
  wslDistroForPath: vi.fn(),
  blockedWslDistroForPath: vi.fn(),
  isWslMoveRepoBlocked: vi.fn(),
  isLocalGitRuntimeRouterInstalled: vi.fn(),
  probeGitRemoteIdentity: vi.fn()
}))

vi.mock('../../workspaces/execution-host/project-runtime-git-options', () => ({
  getProjectRuntimeReadGitOptions: mocks.getProjectRuntimeReadGitOptions
}))
vi.mock('../../wsl/filesystem/wsl-unc-access-gate', () => ({
  wslDistroForPath: mocks.wslDistroForPath,
  blockedWslDistroForPath: mocks.blockedWslDistroForPath
}))
vi.mock('../../persistence/moving-wsl-projects/orchestration/wsl-move-background-backoff', () => ({
  isWslMoveRepoBlocked: mocks.isWslMoveRepoBlocked
}))
vi.mock('../../git/command-runner/host-routing/local-git-runtime-route', () => ({
  isLocalGitRuntimeRouterInstalled: mocks.isLocalGitRuntimeRouterInstalled
}))
vi.mock('../../workspaces/catalog/repo-git-remote-identity', () => ({
  probeGitRemoteIdentity: mocks.probeGitRemoteIdentity
}))

import {
  defaultProbe,
  type ForkOriginMigrationStore
} from './runtime-fork-origin-project-identity-migration-support'

const identity = {
  canonicalKey: 'github.com/ly1989abc/orca-modify',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
}

const repo: Repo = {
  id: 'r1',
  path: 'E:/works/orca-modify',
  displayName: 'Yard',
  badgeColor: '#111111',
  addedAt: 1,
  kind: 'git'
}

const store: ForkOriginMigrationStore = {
  getRepos: () => [repo],
  getProjects: () => [],
  getSettings: () => ({})
}

describe('defaultProbe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getProjectRuntimeReadGitOptions.mockReturnValue({ wslDistro: 'Ubuntu' })
    mocks.wslDistroForPath.mockReturnValue('Ubuntu')
    mocks.blockedWslDistroForPath.mockResolvedValue(false)
    mocks.isWslMoveRepoBlocked.mockReturnValue(false)
    mocks.isLocalGitRuntimeRouterInstalled.mockReturnValue(true)
    mocks.probeGitRemoteIdentity.mockResolvedValue({
      status: 'resolved',
      identity
    })
  })

  it('forwards the runtime read options and WSL distro like identity enrichment', async () => {
    await expect(defaultProbe(store, repo)).resolves.toEqual({
      status: 'resolved',
      identity
    })

    expect(mocks.getProjectRuntimeReadGitOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        getProjects: expect.any(Function),
        getSettings: expect.any(Function)
      }),
      repo
    )
    expect(mocks.probeGitRemoteIdentity).toHaveBeenCalledWith(repo.path, 'local', {
      wslDistro: 'Ubuntu',
      admissionTier: 'background'
    })
  })

  it('reports unavailable without probing when the distro is blocked or WSL move is blocked', async () => {
    mocks.blockedWslDistroForPath.mockResolvedValueOnce(true)
    await expect(defaultProbe(store, repo)).resolves.toEqual({ status: 'unavailable' })
    expect(mocks.probeGitRemoteIdentity).not.toHaveBeenCalled()

    mocks.isWslMoveRepoBlocked.mockReturnValueOnce(true)
    await expect(defaultProbe(store, repo)).resolves.toEqual({ status: 'unavailable' })
    expect(mocks.probeGitRemoteIdentity).not.toHaveBeenCalled()
  })

  it('reports unavailable when runtime git options cannot resolve', async () => {
    mocks.getProjectRuntimeReadGitOptions.mockImplementationOnce(() => {
      throw new Error('repair required')
    })
    await expect(defaultProbe(store, repo)).resolves.toEqual({ status: 'unavailable' })
    expect(mocks.probeGitRemoteIdentity).not.toHaveBeenCalled()
  })
})
