import { describe, expect, it } from 'vitest'
import { deriveGitRemoteIdentity } from './git-remote-identity'

function verboseRemotes(...entries: readonly (readonly [string, string])[]): string {
  return entries
    .flatMap(([name, url]) => [`${name}\t${url} (fetch)`, `${name}\t${url} (push)`])
    .join('\n')
}

describe('deriveGitRemoteIdentity fork origin preference', () => {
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
