import { describe, expect, it } from 'vitest'
import { deriveGitRemoteIdentity, normalizeGitRemoteUrl } from './git-remote-identity'
import { getProjectIdentityKey } from '../../project/host-setup/project-host-setup-projection'
import { resolveImportedFolderProjectLink } from '../../project/host-setup/imported-folder-project-identity'

function verboseRemotes(...entries: readonly (readonly [string, string])[]): string {
  return entries
    .flatMap(([name, url]) => [`${name}\t${url} (fetch)`, `${name}\t${url} (push)`])
    .join('\n')
}

function repoWithOrigin(id: string, url: string) {
  return {
    id,
    upstream: undefined,
    repoIcon: undefined,
    gitRemoteIdentity: deriveGitRemoteIdentity(`origin\t${url} (fetch)\norigin\t${url} (push)\n`)
  }
}

describe('deriveGitRemoteIdentity', () => {
  it('prefers origin over upstream when both are network remotes', () => {
    const identity = deriveGitRemoteIdentity(
      verboseRemotes(
        ['upstream', 'https://github.com/stablyai/orca.git'],
        ['origin', 'https://github.com/ly1989abc/orca-modify.git']
      )
    )

    expect(identity).toEqual({
      canonicalKey: 'github.com/ly1989abc/orca-modify',
      remoteName: 'origin',
      remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
    })
  })

  it('falls back to upstream when origin is missing', () => {
    const identity = deriveGitRemoteIdentity(
      verboseRemotes(['upstream', 'https://github.com/stablyai/orca.git'])
    )

    expect(identity).toMatchObject({
      canonicalKey: 'github.com/stablyai/orca',
      remoteName: 'upstream'
    })
  })

  it('ignores a local-path origin and falls back to upstream', () => {
    const identity = deriveGitRemoteIdentity(
      verboseRemotes(
        ['origin', 'C:\\repos\\orca'],
        ['upstream', 'https://github.com/stablyai/orca.git']
      )
    )

    expect(identity).toMatchObject({
      canonicalKey: 'github.com/stablyai/orca',
      remoteName: 'upstream'
    })
  })

  it('keeps upstream as primary when it is the only remote', () => {
    const identity = deriveGitRemoteIdentity(
      verboseRemotes(['upstream', 'git@github.com:stablyai/orca.git'])
    )

    expect(identity).toMatchObject({
      canonicalKey: 'github.com/stablyai/orca',
      remoteName: 'upstream'
    })
  })

  it('keeps origin primary over a lexically earlier extra remote', () => {
    const identity = deriveGitRemoteIdentity(
      verboseRemotes(
        ['aaa', 'https://github.com/other/repo.git'],
        ['origin', 'https://github.com/ly1989abc/orca-modify.git'],
        ['upstream', 'https://github.com/stablyai/orca.git']
      )
    )

    expect(identity?.remoteName).toBe('origin')
  })
})

describe('normalizeGitRemoteUrl', () => {
  it('keys Bitbucket Cloud SSH hosts as bitbucket.org', () => {
    expect(normalizeGitRemoteUrl('git@ssh.bitbucket.org:ws/repo.git')).toBe('bitbucket.org/ws/repo')
    expect(normalizeGitRemoteUrl('ssh://git@altssh.bitbucket.org:443/ws/repo.git')).toBe(
      'bitbucket.org/ws/repo'
    )
    expect(normalizeGitRemoteUrl('https://bitbucket.org/ws/repo.git')).toBe('bitbucket.org/ws/repo')
    expect(normalizeGitRemoteUrl('git@bitbucket.example.com:ws/repo.git')).toBe(
      'bitbucket.example.com/ws/repo'
    )
  })

  it('links an HTTPS Bitbucket clone into the project an SSH clone created', () => {
    const projectId = getProjectIdentityKey(
      repoWithOrigin('ssh-clone', 'git@ssh.bitbucket.org:ws/repo.git')
    )
    const httpsFolder = repoWithOrigin('https-clone', 'https://bitbucket.org/ws/repo.git')

    expect(projectId).toBe('git:bitbucket.org/ws/repo')
    expect(resolveImportedFolderProjectLink(httpsFolder, projectId, undefined)).toEqual({
      gitRemoteIdentity: httpsFolder.gitRemoteIdentity
    })
  })
})
