import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { Project, ProjectProviderIdentity } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { memoryKeyOfProject } from '../../../../shared/project/project-memory-key'
import {
  getProjectIdentityKey,
  getProjectProviderIdentity,
  projectHostSetupProjectionFromRepos
} from '../../../../shared/project/host-setup/project-host-setup-projection'
import {
  discoverForkOriginOldProjectIds,
  oldIdentityForProjectId,
  type ForkOriginProjectIdentityDiscoveryState
} from './fork-origin-project-identity-migration-discovery'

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
}

export type ForkOriginProjectIdentityMigrationOutcome = ForkOriginProjectIdentityMigrationPlan & {
  changed: boolean
  /** Top-level profile domains this mutation changed, for targeted durable saves. */
  changedDomains: readonly string[]
  affectedBotIds: readonly string[]
  /** Non-fatal decisions (e.g. multi-fork ownership fallback) worth logging. */
  warnings: readonly string[]
}

type ProjectDefaults = Pick<Repo, 'displayName' | 'badgeColor' | 'repoIcon'>

const PROJECT_USER_STATE_KEYS = [
  'shortCode',
  'members',
  'isStandalone',
  'cloudTarget',
  'localWindowsRuntimePreference',
  'configUpdatedAt'
] as const

function sameRepoIcon(left: Repo['repoIcon'], right: Repo['repoIcon']): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export function applyRepoIdentityToProject(
  project: Project,
  providerIdentity: ProjectProviderIdentity | null,
  gitRemoteIdentity: GitRemoteIdentity | undefined
): Project {
  const next: Project = { ...project }
  if (providerIdentity) {
    next.providerIdentity = { ...providerIdentity }
  } else {
    delete next.providerIdentity
  }
  if (gitRemoteIdentity) {
    next.gitRemoteIdentity = { ...gitRemoteIdentity }
  } else {
    delete next.gitRemoteIdentity
  }
  return next
}

/**
 * Fill what a successor row lacks from its predecessor. Conflicting values on the successor win,
 * unless the successor still only carries repo-projection defaults while the predecessor holds a
 * user-set display name, color or icon.
 */
export function mergeProjectUserSettings(
  target: Project,
  source: Project,
  defaults?: ProjectDefaults
): Project {
  const result: Project = {
    ...target,
    sourceRepoIds: [...new Set([...target.sourceRepoIds, ...source.sourceRepoIds])],
    updatedAt: Math.max(target.updatedAt ?? 0, source.updatedAt ?? 0)
  }
  for (const key of PROJECT_USER_STATE_KEYS) {
    if (result[key] === undefined && source[key] !== undefined) {
      Object.assign(result, { [key]: source[key] })
    }
  }
  if (source.config !== undefined) {
    const config = { ...source.config, ...target.config }
    if (Object.keys(config).length > Object.keys(target.config ?? {}).length) {
      result.config = config
    }
  }
  const targetName = target.displayName?.trim()
  if ((!targetName || targetName === defaults?.displayName) && source.displayName?.trim()) {
    result.displayName = source.displayName
  }
  const targetColor = target.badgeColor?.trim()
  if ((!targetColor || targetColor === defaults?.badgeColor) && source.badgeColor?.trim()) {
    result.badgeColor = source.badgeColor
  }
  const targetIconIsDefault =
    target.repoIcon === undefined ||
    target.repoIcon === null ||
    (defaults !== undefined && sameRepoIcon(target.repoIcon, defaults.repoIcon))
  if (targetIconIsDefault && source.repoIcon !== undefined) {
    result.repoIcon = source.repoIcon
  }
  return result
}

function syntheticProjectForRepo(
  repo: Repo,
  projectId: string,
  identity: GitRemoteIdentity | null = repo.gitRemoteIdentity ?? null
): Project {
  return {
    id: projectId,
    displayName: repo.displayName,
    badgeColor: repo.badgeColor,
    ...(repo.repoIcon !== undefined ? { repoIcon: repo.repoIcon } : {}),
    ...(repo.kind ? { kind: repo.kind } : {}),
    ...(identity ? { gitRemoteIdentity: identity } : {}),
    sourceRepoIds: [repo.id],
    createdAt: repo.addedAt ?? 0,
    updatedAt: repo.addedAt ?? 0
  }
}

function projectForOldMemory(fromProject: Project | undefined, repo: Repo, oldId: string): Project {
  if (fromProject?.gitRemoteIdentity || fromProject?.config?.memoryKey) {
    return fromProject
  }
  const oldIdentity = oldIdentityForProjectId(repo, oldId)
  if (fromProject) {
    return oldIdentity ? { ...fromProject, gitRemoteIdentity: oldIdentity } : fromProject
  }
  return syntheticProjectForRepo(repo, oldId, oldIdentity)
}

export function effectiveNewProject(
  fromProject: Project | undefined,
  toProject: Project | undefined,
  newRepo: Repo,
  toProjectId: string
): Project {
  const providerIdentity = getProjectProviderIdentity(newRepo)
  const gitRemoteIdentity = newRepo.gitRemoteIdentity ?? undefined
  if (fromProject && toProject) {
    return mergeProjectUserSettings(
      applyRepoIdentityToProject(toProject, providerIdentity, gitRemoteIdentity),
      fromProject,
      newRepo
    )
  }
  if (fromProject) {
    return applyRepoIdentityToProject(
      { ...fromProject, id: toProjectId },
      providerIdentity,
      gitRemoteIdentity
    )
  }
  if (toProject) {
    return applyRepoIdentityToProject(toProject, providerIdentity, gitRemoteIdentity)
  }
  const projected = projectHostSetupProjectionFromRepos([newRepo]).projects[0]
  if (projected) {
    return projected
  }
  return {
    id: toProjectId,
    displayName: newRepo.displayName,
    badgeColor: newRepo.badgeColor,
    ...(providerIdentity ? { providerIdentity } : {}),
    ...(gitRemoteIdentity ? { gitRemoteIdentity } : {}),
    sourceRepoIds: [newRepo.id],
    createdAt: newRepo.addedAt ?? 0,
    updatedAt: newRepo.addedAt ?? 0
  }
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

/** What the repo identities will re-key, without mutating the profile state. */
export function planForkOriginProjectIdentityMigration(
  state: ForkOriginProjectIdentityDiscoveryState,
  repoUpdates: readonly ForkOriginRepoIdentityPlan[]
): ForkOriginProjectIdentityMigrationPlan {
  const repos = state.repos ?? []
  const projects = state.projects ?? []
  const updatedRepos = updatedReposForPlan(repos, repoUpdates)
  const repoById = new Map(repos.map((repo) => [repo.id, repo]))
  const updatedRepoById = new Map(updatedRepos.map((repo) => [repo.id, repo]))
  const projectRemaps: ForkOriginProjectRemap[] = []
  const memoryKeyMigrations: ForkProjectMemoryKeyMigration[] = []
  const seenRemaps = new Set<string>()
  const seenMemoryKeys = new Set<string>()

  for (const update of repoUpdates) {
    const oldRepo = repoById.get(update.repoId)
    const newRepo = updatedRepoById.get(update.repoId)
    if (!oldRepo || !newRepo) {
      continue
    }
    const toProjectId = getProjectIdentityKey(newRepo)
    const discovery = discoverForkOriginOldProjectIds(state, oldRepo, toProjectId)
    for (const fromProjectId of discovery.ids) {
      if (fromProjectId === toProjectId) {
        continue
      }
      const remapKey = `${update.repoId}\u0000${fromProjectId}\u0000${toProjectId}`
      if (!seenRemaps.has(remapKey)) {
        seenRemaps.add(remapKey)
        projectRemaps.push({ repoId: update.repoId, fromProjectId, toProjectId })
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
  }

  return {
    repoUpdates: repoUpdates.map((update) => ({
      repoId: update.repoId,
      identity: { ...update.identity }
    })),
    projectRemaps,
    memoryKeyMigrations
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
