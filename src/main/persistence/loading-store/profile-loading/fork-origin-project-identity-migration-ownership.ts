import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { getProjectIdentityKey } from '../../../../shared/project/host-setup/project-host-setup-projection'
import type { Project } from '../../../../shared/project/project-types'
import { hasRepoContextReference } from './fork-origin-project-identity-migration-repo-context'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  isUpstreamLikeRepoIdentity,
  upstreamCanonicalKey,
  upstreamGitHubProjectId,
  type ForkOriginProjectIdentityDiscoveryState
} from './fork-origin-project-identity-migration-identity'

export function projectRowReferencesRepo(row: Project, repo: Pick<Repo, 'id' | 'path'>): boolean {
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

export function collectReferencedProjectIds(state: Partial<PersistedState>): Set<string> {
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

/** Project ids each repo either resolves to or is currently attributed to. */
export function collectRepoClaimedProjectIds(
  state: Pick<PersistedState, 'repos' | 'projects'> & Partial<PersistedState>,
  originIdentitiesByRepoId?: ReadonlyMap<string, GitRemoteIdentity>
): Map<string, Set<string>> {
  const claimsByRepoId = new Map<string, Set<string>>()
  for (const repo of state.repos ?? []) {
    const ids = new Set<string>()
    const add = (id: string | null | undefined): void => {
      if (id && !id.startsWith('repo:')) {
        ids.add(id)
      }
    }
    const override = originIdentitiesByRepoId?.get(repo.id)
    if (override) {
      add(getProjectIdentityKey({ ...repo, gitRemoteIdentity: override }))
    } else if (repo.kind !== 'folder' && repo.gitRemoteIdentity) {
      add(getProjectIdentityKey(repo))
    }
    for (const setup of state.projectHostSetups ?? []) {
      if (setup.repoId === repo.id || setup.id === repo.id) {
        add(setup.projectId)
      }
    }
    for (const row of state.projects ?? []) {
      if (projectRowReferencesRepo(row, repo)) {
        add(row.id)
      }
    }
    claimsByRepoId.set(repo.id, ids)
  }
  return claimsByRepoId
}

/** Old ids still owned by repos that are not part of this migration pass (siblings, upstream checkouts, folders). */
export function collectNonMigratingOwnedProjectIds(
  state: ForkOriginProjectIdentityDiscoveryState,
  migratingRepoIds: ReadonlySet<string>,
  candidateOldIds: ReadonlySet<string>
): Set<string> {
  const owned = new Set<string>()
  if (candidateOldIds.size === 0) {
    return owned
  }
  const claimsByRepoId = collectRepoClaimedProjectIds(state)
  for (const repo of state.repos ?? []) {
    if (migratingRepoIds.has(repo.id)) {
      continue
    }
    const claimed = claimsByRepoId.get(repo.id)
    for (const oldId of candidateOldIds) {
      if (claimed?.has(oldId) || hasRepoContextReference(state, repo, [oldId])) {
        owned.add(oldId)
      }
    }
  }
  for (const setup of state.projectHostSetups ?? []) {
    if (
      !migratingRepoIds.has(setup.repoId) &&
      candidateOldIds.has(setup.projectId) &&
      !state.repos?.some((repo) => repo.id === setup.repoId)
    ) {
      owned.add(setup.projectId)
    }
  }
  return owned
}

/** Old ids another repo still resolves to or owns, so this repo's upstream inference must not claim them. */
export function claimedProjectIdsByOtherRepos(
  state: Pick<PersistedState, 'repos' | 'projects'> & Partial<PersistedState>,
  repoId: string,
  originIdentitiesByRepoId?: ReadonlyMap<string, GitRemoteIdentity>
): Set<string> {
  const blocked = new Set<string>()
  for (const [otherRepoId, ids] of collectRepoClaimedProjectIds(state, originIdentitiesByRepoId)) {
    if (otherRepoId === repoId) {
      continue
    }
    for (const id of ids) {
      blocked.add(id)
    }
  }
  return blocked
}

/** Desired/current project ids of every repo; ids still claimed here must not be renamed away. */
export function collectKeeperProjectIds(
  state: Pick<PersistedState, 'repos'> & Partial<PersistedState>,
  originIdentitiesByRepoId?: ReadonlyMap<string, GitRemoteIdentity>
): Set<string> {
  const ids = new Set<string>()
  for (const repo of state.repos ?? []) {
    if (repo.kind === 'folder') {
      continue
    }
    const identity = originIdentitiesByRepoId?.get(repo.id) ?? repo.gitRemoteIdentity
    if (!identity) {
      continue
    }
    const id = getProjectIdentityKey({ ...repo, gitRemoteIdentity: identity })
    if (id && !id.startsWith('repo:')) {
      ids.add(id)
    }
  }
  return ids
}

export function attributedOldProjectIds(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo
): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  const add = (id: string | null | undefined): void => {
    if (!id || seen.has(id)) {
      return
    }
    seen.add(id)
    ids.push(id)
  }
  if (repo.gitRemoteIdentity && isUpstreamLikeRepoIdentity(repo, repo.gitRemoteIdentity)) {
    const currentId = getProjectIdentityKey(repo)
    if (!currentId.startsWith('repo:')) {
      add(currentId)
    }
  }
  for (const setup of state.projectHostSetups ?? []) {
    if (setup.repoId === repo.id || setup.id === repo.id) {
      add(setup.projectId)
    }
  }
  for (const row of state.projects ?? []) {
    if (projectRowReferencesRepo(row, repo)) {
      add(row.id)
    }
  }
  return ids
}

export function inferredUpstreamIds(repo: Repo): {
  githubId: string | null
  gitKeyId: string | null
} {
  const upstreamKey = upstreamCanonicalKey(repo)
  return {
    githubId: upstreamGitHubProjectId(repo),
    gitKeyId: upstreamKey ? `git:${upstreamKey}` : null
  }
}
