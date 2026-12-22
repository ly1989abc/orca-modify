import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { memoryKeyOfProject } from '../../../../shared/project/project-memory-key'
import { getProjectIdentityKey } from '../../../../shared/project/host-setup/project-host-setup-projection'
import { discoverForkOriginOldProjectIds } from './fork-origin-project-identity-migration-discovery'
import type { ForkOriginProjectIdentityDiscoveryState } from './fork-origin-project-identity-migration-identity'
import {
  collectKeeperProjectIds,
  collectNonMigratingOwnedProjectIds,
  collectRepoClaimedProjectIds
} from './fork-origin-project-identity-migration-ownership'
import {
  effectiveNewProject,
  projectForOldMemory
} from './fork-origin-project-identity-migration-project'

/** One existing repo whose upstream-keyed identity needs replacing with the probed origin identity. */
export type ForkOriginRepoIdentityPlan = {
  repoId: string
  identity: GitRemoteIdentity
}

export type ForkOriginProjectRemap = {
  repoId: string
  fromProjectId: string
  toProjectId: string
}

export type ForkProjectMemoryKeyMigration = {
  fromKey: string
  toKey: string
  fromProjectId: string
  toProjectId: string
}

export type ForkOriginProjectIdentityMigrationPlan = {
  repoUpdates: readonly ForkOriginRepoIdentityPlan[]
  projectRemaps: readonly ForkOriginProjectRemap[]
  memoryKeyMigrations: readonly ForkProjectMemoryKeyMigration[]
  /** Old project ids kept live for upstream checkouts or pending repos; fork targets split out of them. */
  preservedOldProjectIds: readonly string[]
}

export type ForkOriginProjectIdentityMigrationPlanOptions = {
  /** Old project ids still needed by repos whose probe is pending or settled without an origin this run. */
  pendingOldProjectIds?: Iterable<string>
}

export type ForkOriginProjectIdentityMigrationOutcome = ForkOriginProjectIdentityMigrationPlan & {
  changed: boolean
  /** Top-level profile domains this mutation changed, for targeted durable saves. */
  changedDomains: readonly string[]
  affectedBotIds: readonly string[]
  /** Non-fatal decisions (e.g. multi-fork ownership fallback) worth logging. */
  warnings: readonly string[]
}

function updatedReposForPlan(
  repos: readonly Repo[],
  repoUpdates: readonly ForkOriginRepoIdentityPlan[]
): Repo[] {
  const identityByRepoId = new Map(repoUpdates.map((update) => [update.repoId, update.identity]))
  return repos.map((repo) => {
    const identity = identityByRepoId.get(repo.id)
    return identity ? { ...repo, gitRemoteIdentity: { ...identity } } : repo
  })
}

function claimsByOtherRepo(
  claimsByRepoId: ReadonlyMap<string, Set<string>>,
  repoId: string
): Set<string> {
  const blocked = new Set<string>()
  for (const [otherId, ids] of claimsByRepoId) {
    if (otherId !== repoId) {
      for (const id of ids) {
        blocked.add(id)
      }
    }
  }
  return blocked
}

/** What the repo identities will re-key, without mutating the profile state. */
export function planForkOriginProjectIdentityMigration(
  state: ForkOriginProjectIdentityDiscoveryState,
  repoUpdates: readonly ForkOriginRepoIdentityPlan[],
  options: ForkOriginProjectIdentityMigrationPlanOptions = {}
): ForkOriginProjectIdentityMigrationPlan {
  const repos = state.repos ?? []
  const projects = state.projects ?? []
  const updatedRepos = updatedReposForPlan(repos, repoUpdates)
  const repoById = new Map(repos.map((repo) => [repo.id, repo]))
  const updatedRepoById = new Map(updatedRepos.map((repo) => [repo.id, repo]))
  const originByRepoId = new Map(repoUpdates.map((update) => [update.repoId, update.identity]))
  const keeperProjectIds = collectKeeperProjectIds(
    { ...state, repos: updatedRepos },
    originByRepoId
  )
  const claimsByRepoId = collectRepoClaimedProjectIds(
    { ...state, repos: updatedRepos },
    originByRepoId
  )
  const pendingOldProjectIds = new Set(options.pendingOldProjectIds ?? [])
  const candidates: {
    repoId: string
    fromProjectId: string
    toProjectId: string
    oldRepo: Repo
    newRepo: Repo
  }[] = []
  const seenRemaps = new Set<string>()
  for (const update of repoUpdates) {
    const oldRepo = repoById.get(update.repoId)
    const newRepo = updatedRepoById.get(update.repoId)
    if (!oldRepo || !newRepo) {
      continue
    }
    const toProjectId = getProjectIdentityKey(newRepo)
    const discovery = discoverForkOriginOldProjectIds(state, oldRepo, toProjectId, {
      keeperProjectIds: claimsByOtherRepo(claimsByRepoId, update.repoId)
    })
    for (const fromProjectId of discovery.ids) {
      if (fromProjectId === toProjectId) {
        continue
      }
      const remapKey = `${update.repoId}\u0000${fromProjectId}\u0000${toProjectId}`
      if (seenRemaps.has(remapKey)) {
        continue
      }
      seenRemaps.add(remapKey)
      candidates.push({ repoId: update.repoId, fromProjectId, toProjectId, oldRepo, newRepo })
    }
  }
  const migratingRepoIds = new Set(repoUpdates.map((update) => update.repoId))
  const candidateOldIds = new Set(candidates.map((candidate) => candidate.fromProjectId))
  const nonMigratingOwned = collectNonMigratingOwnedProjectIds(
    state,
    migratingRepoIds,
    candidateOldIds
  )
  const preservedOldProjectIds = [
    ...new Set(
      candidates
        .map((candidate) => candidate.fromProjectId)
        .filter((id) => {
          if (
            keeperProjectIds.has(id) ||
            pendingOldProjectIds.has(id) ||
            nonMigratingOwned.has(id)
          ) {
            return true
          }
          const oldProject = projects.find((project) => project.id === id)
          if (!oldProject) {
            return false
          }
          return (
            oldProject.sourceRepoIds.some((repoId) => !migratingRepoIds.has(repoId)) ||
            (oldProject.members ?? []).some(
              (member) => typeof member.repoId === 'string' && !migratingRepoIds.has(member.repoId)
            )
          )
        })
    )
  ]
  const preserved = new Set(preservedOldProjectIds)
  const projectRemaps: ForkOriginProjectRemap[] = []
  const memoryKeyMigrations: ForkProjectMemoryKeyMigration[] = []
  const seenMemoryKeys = new Set<string>()
  for (const candidate of candidates) {
    const { repoId, fromProjectId, toProjectId, oldRepo, newRepo } = candidate
    projectRemaps.push({ repoId, fromProjectId, toProjectId })
    if (preserved.has(fromProjectId)) {
      continue
    }
    const fromProject = projects.find((project) => project.id === fromProjectId)
    const toProject = projects.find((project) => project.id === toProjectId)
    const fromKey = memoryKeyOfProject(
      projectForOldMemory(fromProject, oldRepo, fromProjectId),
      repos
    )
    const newProject = effectiveNewProject(fromProject, toProject, newRepo, toProjectId)
    const toKey = memoryKeyOfProject(newProject, updatedRepos)
    // Manual keys are intentional: never rewrite them or move their folders.
    if (fromKey === toKey || fromKey.startsWith('manual:') || toKey.startsWith('manual:')) {
      continue
    }
    const memoryKey = `${fromKey}\u0000${toKey}`
    if (!seenMemoryKeys.has(memoryKey)) {
      seenMemoryKeys.add(memoryKey)
      memoryKeyMigrations.push({ fromKey, toKey, fromProjectId, toProjectId })
    }
  }

  return {
    repoUpdates: repoUpdates.map((update) => ({
      repoId: update.repoId,
      identity: { ...update.identity }
    })),
    projectRemaps,
    memoryKeyMigrations,
    preservedOldProjectIds
  }
}

/** Local memory keys that could still hold this repo's old shared memory. */
export function forkOriginOldMemoryKeys(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo,
  oldProjectIds: readonly string[],
  newIdentity?: GitRemoteIdentity
): string[] {
  const repos = state.repos ?? []
  const projects = state.projects ?? []
  const updatedRepo = newIdentity ? { ...repo, gitRemoteIdentity: { ...newIdentity } } : repo
  const updatedRepos = repos.map((entry) => (entry.id === repo.id ? updatedRepo : entry))
  const toProjectId = getProjectIdentityKey(updatedRepo)
  const toProject = projects.find((project) => project.id === toProjectId)
  const keys: string[] = []
  const seen = new Set<string>()
  for (const oldId of oldProjectIds) {
    if (oldId === toProjectId) {
      continue
    }
    const fromProject = projects.find((project) => project.id === oldId)
    const fromKey = memoryKeyOfProject(projectForOldMemory(fromProject, repo, oldId), repos)
    const newProject = effectiveNewProject(fromProject, toProject, updatedRepo, toProjectId)
    const toKey = memoryKeyOfProject(newProject, updatedRepos)
    if (fromKey === toKey || fromKey.startsWith('manual:') || toKey.startsWith('manual:')) {
      continue
    }
    if (!seen.has(fromKey)) {
      seen.add(fromKey)
      keys.push(fromKey)
    }
  }
  return keys
}

export type ForkOriginProjectIdentityMigrationState = Pick<PersistedState, 'repos' | 'projects'> &
  Partial<PersistedState>
