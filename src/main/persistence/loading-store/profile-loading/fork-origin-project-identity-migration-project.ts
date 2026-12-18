import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { Project, ProjectProviderIdentity } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  getProjectProviderIdentity,
  projectHostSetupProjectionFromRepos
} from '../../../../shared/project/host-setup/project-host-setup-projection'
import { oldIdentityForProjectId } from './fork-origin-project-identity-migration-identity'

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

export function projectForOldMemory(
  fromProject: Project | undefined,
  repo: Repo,
  oldId: string
): Project {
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
