import { describe, expect, it } from 'vitest'
import type { Repo } from '../../repository/repo-types'
import { getProjectIdentityKey, getProjectProviderIdentity } from './project-host-setup-projection'
import {
  assertImportedFolderRemoteMatchesProject,
  resolveImportedFolderProjectLink
} from './imported-folder-project-identity'

const FORK_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-modify',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
} as const

function forkRepo(): Pick<Repo, 'id' | 'upstream' | 'repoIcon' | 'gitRemoteIdentity'> {
  return {
    id: 'repo-1',
    upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
    repoIcon: {
      type: 'image',
      source: 'github',
      src: 'https://github.com/ly1989abc.png',
      label: 'ly1989abc/orca-modify'
    },
    gitRemoteIdentity: FORK_IDENTITY
  }
}

describe('getProjectProviderIdentity / getProjectIdentityKey', () => {
  it('keys a fork by its origin identity instead of repo.upstream', () => {
    const repo = forkRepo()

    expect(getProjectProviderIdentity(repo)).toEqual({
      provider: 'github',
      owner: 'ly1989abc',
      repo: 'orca-modify'
    })
    expect(getProjectIdentityKey(repo)).toBe('github:ly1989abc/orca-modify')
  })

  it('keeps upstream metadata as fallback when no usable git remote identity exists', () => {
    const repo = {
      id: 'repo-2',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      repoIcon: undefined,
      gitRemoteIdentity: undefined
    }

    expect(getProjectProviderIdentity(repo)).toEqual({
      provider: 'github',
      owner: 'stablyai',
      repo: 'orca',
      host: 'github.com'
    })
    expect(getProjectIdentityKey(repo)).toBe('github:stablyai/orca')
  })

  it('leaves a non-fork repo unchanged', () => {
    const repo = {
      id: 'repo-3',
      upstream: { owner: 'ly1989abc', repo: 'orca-modify', host: 'github.com' },
      repoIcon: undefined,
      gitRemoteIdentity: FORK_IDENTITY
    }

    expect(getProjectIdentityKey(repo)).toBe('github:ly1989abc/orca-modify')
  })

  it('matches a fork folder to its own project', () => {
    const folder = forkRepo()
    const endpoint = { provider: 'github' as const, owner: 'ly1989abc', repo: 'orca-modify' }

    expect(getProjectIdentityKey(folder)).toBe('github:ly1989abc/orca-modify')
    expect(
      resolveImportedFolderProjectLink(folder, 'github:ly1989abc/orca-modify', endpoint, false)
    ).toEqual({ upstream: { owner: 'ly1989abc', repo: 'orca-modify' } })
  })

  it('rejects selecting the upstream project for a fork folder with a clear message', () => {
    const folder = forkRepo()
    const parentProject = { provider: 'github' as const, owner: 'stablyai', repo: 'orca' }

    expect(() =>
      resolveImportedFolderProjectLink(folder, 'github:stablyai/orca', parentProject, false)
    ).toThrow(/fork/i)
    expect(() => assertImportedFolderRemoteMatchesProject(folder, parentProject)).toThrow(
      /select the fork's own project/i
    )
    try {
      assertImportedFolderRemoteMatchesProject(folder, parentProject)
    } catch (error) {
      expect(error instanceof Error ? error.message : String(error)).not.toContain(
        'add the project\'s repository as its "upstream" remote'
      )
    }
  })
})
