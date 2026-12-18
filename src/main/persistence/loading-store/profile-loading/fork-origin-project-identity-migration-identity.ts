import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { getProjectIdForProviderIdentity } from '../../../../shared/project/host-setup/project-host-setup-projection'
import type { Repo } from '../../../../shared/repository/repo-types'

export type ForkOriginProjectIdentityDiscoveryState = Pick<PersistedState, 'repos' | 'projects'> &
  Partial<PersistedState>

/** The canonical key a repo's `upstream` metadata names, lowercase `host/owner/repo`. */
export function upstreamCanonicalKey(repo: Pick<Repo, 'upstream'>): string | null {
  const owner = typeof repo.upstream?.owner === 'string' ? repo.upstream.owner.trim() : ''
  const name = typeof repo.upstream?.repo === 'string' ? repo.upstream.repo.trim() : ''
  if (!owner || !name) {
    return null
  }
  const host = (repo.upstream?.host?.trim() || 'github.com').toLowerCase()
  return `${host}/${owner}/${name}`.toLowerCase()
}

export function upstreamGitHubProjectId(repo: Pick<Repo, 'upstream'>): string | null {
  const owner = typeof repo.upstream?.owner === 'string' ? repo.upstream.owner.trim() : ''
  const name = typeof repo.upstream?.repo === 'string' ? repo.upstream.repo.trim() : ''
  if (!owner || !name) {
    return null
  }
  const host = repo.upstream?.host?.trim()
  return getProjectIdForProviderIdentity({
    provider: 'github',
    owner,
    repo: name,
    ...(host ? { host } : {})
  })
}

export function isUpstreamLikeRepoIdentity(
  repo: Pick<Repo, 'upstream'>,
  identity: GitRemoteIdentity | null | undefined
): boolean {
  if (!identity) {
    return false
  }
  if (identity.remoteName === 'upstream') {
    return true
  }
  const upstreamKey = upstreamCanonicalKey(repo)
  return upstreamKey !== null && identity.canonicalKey.trim().toLowerCase() === upstreamKey
}

/** A saved repo whose identity still points at `upstream` rather than its own origin. */
export function isForkUpstreamIdentityCandidate(
  repo: Pick<Repo, 'kind' | 'gitRemoteIdentity' | 'upstream'>
): boolean {
  if (repo.kind === 'folder') {
    return false
  }
  return isUpstreamLikeRepoIdentity(repo, repo.gitRemoteIdentity)
}

function identityFromCanonicalKey(canonicalKey: string): GitRemoteIdentity {
  const key = canonicalKey.trim()
  return {
    canonicalKey: key,
    remoteName: 'upstream',
    remoteUrl: `https://${key.replace(/:\d+$/, '')}.git`
  }
}

/** Infers the saved upstream identity behind an old project id when no old row survives. */
export function oldIdentityForProjectId(
  repo: Pick<Repo, 'upstream' | 'gitRemoteIdentity'>,
  oldId: string
): GitRemoteIdentity | null {
  const upstreamKey = upstreamCanonicalKey(repo)
  const upstreamId = upstreamGitHubProjectId(repo)
  if (upstreamKey && (oldId === upstreamId || oldId === `git:${upstreamKey}`)) {
    return identityFromCanonicalKey(upstreamKey)
  }
  if (oldId.startsWith('git:')) {
    return identityFromCanonicalKey(oldId.slice('git:'.length))
  }
  if (oldId.startsWith('github:')) {
    const parts = oldId.slice('github:'.length).split('/').filter(Boolean)
    if (parts.length === 2) {
      return identityFromCanonicalKey(`github.com/${parts[0]}/${parts[1]}`)
    }
    if (parts.length === 3) {
      return identityFromCanonicalKey(`${parts[0]}/${parts[1]}/${parts[2]}`)
    }
  }
  if (upstreamKey) {
    return identityFromCanonicalKey(upstreamKey)
  }
  return repo.gitRemoteIdentity ?? null
}
