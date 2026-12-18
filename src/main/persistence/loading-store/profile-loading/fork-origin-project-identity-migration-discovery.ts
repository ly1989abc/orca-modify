import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import {
  getProjectIdForProviderIdentity,
  getProjectIdentityKey
} from '../../../../shared/project/host-setup/project-host-setup-projection'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'

export type ForkOriginProjectIdentityDiscoveryState = Pick<PersistedState, 'repos' | 'projects'> &
  Partial<PersistedState>

export type ForkOriginOldProjectIdDiscovery = {
  /** Old ids to re-key for this repo; upstream metadata id is included for planning. */
  ids: readonly string[]
  /** Every old id this repo could own, for probing local memory folders. */
  potentialIds: readonly string[]
  /** Ids still referenced by persisted state or the repo's saved upstream identity. */
  referencedIds: readonly string[]
}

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

function upstreamGitHubProjectId(repo: Pick<Repo, 'upstream'>): string | null {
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

function projectRowMatchesUpstream(row: Project, repo: Pick<Repo, 'upstream'>): boolean {
  const upstream = repo.upstream
  if (!upstream?.owner?.trim() || !upstream.repo?.trim()) {
    return false
  }
  const owner = upstream.owner.trim().toLowerCase()
  const name = upstream.repo.trim().toLowerCase()
  const host = (upstream.host?.trim() || 'github.com').toLowerCase()
  const provider = row.providerIdentity
  if (
    provider &&
    provider.owner.toLowerCase() === owner &&
    provider.repo.toLowerCase() === name &&
    (provider.host?.trim() || 'github.com').toLowerCase() === host
  ) {
    return true
  }
  const upstreamKey = upstreamCanonicalKey(repo)
  return (
    upstreamKey !== null && row.gitRemoteIdentity?.canonicalKey.trim().toLowerCase() === upstreamKey
  )
}

function projectIdDerivedFromRow(row: Project): string | null {
  if (row.providerIdentity?.owner?.trim() && row.providerIdentity.repo?.trim()) {
    return getProjectIdForProviderIdentity(row.providerIdentity)
  }
  if (row.gitRemoteIdentity) {
    const id = getProjectIdentityKey({
      id: row.id,
      upstream: undefined,
      repoIcon: undefined,
      gitRemoteIdentity: row.gitRemoteIdentity
    })
    return id.startsWith('repo:') ? null : id
  }
  return null
}

function projectRowReferencesRepo(row: Project, repo: Pick<Repo, 'id' | 'path'>): boolean {
  if (row.sourceRepoIds.includes(repo.id)) {
    return true
  }
  if (!row.members?.length) {
    return false
  }
  const repoPath = normalizeRuntimePathForComparison(repo.path)
  return row.members.some(
    (member) =>
      member?.repoId === repo.id ||
      (typeof member?.sourcePath === 'string' &&
        normalizeRuntimePathForComparison(member.sourcePath) === repoPath)
  )
}

function collectReferencedProjectIds(state: Partial<PersistedState>): Set<string> {
  const ids = new Set<string>()
  for (const project of state.projects ?? []) {
    if (typeof project.id === 'string' && project.id) {
      ids.add(project.id)
    }
  }
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item)
      }
      return
    }
    if (typeof value !== 'object' || value === null) {
      return
    }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && (key === 'projectId' || key.endsWith('ProjectId'))) {
        if (child) {
          ids.add(child)
        }
      } else if (
        Array.isArray(child) &&
        (key === 'hostProjects' || key === 'projectIds' || key === 'removedProjectIds')
      ) {
        for (const item of child) {
          if (typeof item === 'string' && item) {
            ids.add(item)
          }
        }
      } else if (typeof child === 'object' && child !== null) {
        visit(child)
      }
    }
  }
  for (const [key, value] of Object.entries(state)) {
    if (key !== 'repos' && key !== 'projects') {
      visit(value)
    }
  }
  return ids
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

function identityFromCanonicalKey(canonicalKey: string): GitRemoteIdentity {
  const key = canonicalKey.trim()
  return {
    canonicalKey: key,
    remoteName: 'upstream',
    remoteUrl: `https://${key.replace(/:\d+$/, '')}.git`
  }
}

/**
 * Finds old upstream project ids for a repo even after enrichment already changed its current
 * identity to origin: upstream metadata, surviving old project rows/setups and state references
 * all contribute. Current upstream-derived identities still count without references.
 */
export function discoverForkOriginOldProjectIds(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo,
  newProjectId?: string
): ForkOriginOldProjectIdDiscovery {
  const projects = state.projects ?? []
  const setups = state.projectHostSetups ?? []
  const potential: string[] = []
  const seen = new Set<string>()
  const add = (id: string | null | undefined): void => {
    if (!id || seen.has(id) || id === newProjectId) {
      return
    }
    seen.add(id)
    potential.push(id)
  }

  const upstreamId = upstreamGitHubProjectId(repo)
  add(upstreamId)
  const upstreamKey = upstreamCanonicalKey(repo)
  if (upstreamKey) {
    add(`git:${upstreamKey}`)
  }
  const currentUpstreamId =
    repo.gitRemoteIdentity && isUpstreamLikeRepoIdentity(repo, repo.gitRemoteIdentity)
      ? getProjectIdentityKey(repo)
      : null
  if (currentUpstreamId && !currentUpstreamId.startsWith('repo:')) {
    add(currentUpstreamId)
  }
  for (const row of projects) {
    if (row.id === newProjectId) {
      continue
    }
    if (projectRowMatchesUpstream(row, repo)) {
      add(row.id)
      continue
    }
    if (!projectRowReferencesRepo(row, repo)) {
      continue
    }
    const derived = projectIdDerivedFromRow(row)
    if (derived === row.id) {
      add(row.id)
    }
  }
  for (const setup of setups) {
    if (setup.projectId === newProjectId) {
      continue
    }
    if (setup.repoId === repo.id || setup.id === repo.id) {
      add(setup.projectId)
    }
  }

  const referenced = collectReferencedProjectIds(state)
  const referencedIds = potential.filter((id) => referenced.has(id) || id === currentUpstreamId)
  const planIds: string[] = []
  const planSeen = new Set<string>()
  const addPlan = (id: string | null | undefined): void => {
    if (!id || planSeen.has(id) || id === newProjectId) {
      return
    }
    planSeen.add(id)
    planIds.push(id)
  }
  for (const id of referencedIds) {
    addPlan(id)
  }
  // Target planning always carries the upstream metadata id; when absent, only referenced ids count.
  addPlan(upstreamId)
  return { ids: planIds, potentialIds: potential, referencedIds }
}
