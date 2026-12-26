import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { Project } from '../../../../shared/project/project-types'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import {
  getProjectIdentityKey,
  getProjectProviderIdentity
} from '../../../../shared/project/host-setup/project-host-setup-projection'
import { isUpstreamLikeRepoIdentity } from './fork-origin-project-identity-migration-identity'
import { markImmutableBotSnapshot } from '../../../../shared/bots/core/bot-lookup-index'
import type {
  ForkOriginProjectIdentityMigrationOutcome,
  ForkOriginProjectIdentityMigrationPlan,
  ForkOriginProjectRemap
} from './fork-origin-project-identity-migration-plan'
import {
  applyRepoIdentityToProject,
  effectiveNewProject,
  mergeProjectUserSettings
} from './fork-origin-project-identity-migration-project'
import { remapForkOriginProjectReferences } from './fork-origin-project-identity-migration-references'

function sameIdentity(left: GitRemoteIdentity | null | undefined, right: GitRemoteIdentity) {
  return (
    left?.canonicalKey === right.canonicalKey &&
    left?.remoteName === right.remoteName &&
    left?.remoteUrl === right.remoteUrl
  )
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function collectAffectedBotIds(
  state: PersistedState,
  oldProjectIds: ReadonlySet<string>
): string[] {
  if (oldProjectIds.size === 0) {
    return []
  }
  const affected = new Set<string>()
  // Pending offer drafts have no bot home / bot.json mirror; only materialized bots sync mirrors.
  const botSources = [state.bots ?? [], state.botsNewerAgents ?? []]
  for (const bots of botSources) {
    for (const bot of bots) {
      if (
        (bot.projectId && oldProjectIds.has(bot.projectId)) ||
        bot.hostProjects?.some((projectId) => oldProjectIds.has(projectId))
      ) {
        affected.add(bot.id)
      }
    }
  }
  return [...affected].sort()
}

function applyRepoUpdates(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): boolean {
  let changed = false
  const identityByRepoId = new Map(
    plan.repoUpdates.map((update) => [update.repoId, update.identity])
  )
  if (identityByRepoId.size === 0) {
    return false
  }
  const nextRepos = (state.repos ?? []).map((repo) => {
    const identity = identityByRepoId.get(repo.id)
    if (!identity || sameIdentity(repo.gitRemoteIdentity, identity)) {
      return repo
    }
    changed = true
    return { ...repo, gitRemoteIdentity: { ...identity } }
  })
  if (changed) {
    state.repos = nextRepos
  }
  return changed
}

type TargetGroup = {
  toProjectId: string
  repoIds: string[]
}

function groupRemapsByOldId(remaps: readonly ForkOriginProjectRemap[]): Map<string, TargetGroup[]> {
  const groups = new Map<string, TargetGroup[]>()
  for (const remap of remaps) {
    const targets = groups.get(remap.fromProjectId) ?? []
    const existing = targets.find((entry) => entry.toProjectId === remap.toProjectId)
    if (existing) {
      if (!existing.repoIds.includes(remap.repoId)) {
        existing.repoIds.push(remap.repoId)
      }
    } else {
      targets.push({ toProjectId: remap.toProjectId, repoIds: [remap.repoId] })
    }
    groups.set(remap.fromProjectId, targets)
  }
  return groups
}

function detachedOldProject(
  oldProject: Project,
  state: PersistedState,
  fromId: string,
  migratingRepoIds: ReadonlySet<string>
): Project {
  const migratedPaths = new Set(
    (state.repos ?? [])
      .filter((repo) => migratingRepoIds.has(repo.id))
      .map((repo) => normalizeRuntimePathForComparison(repo.path))
  )
  const keptSetupRepoIds = (state.projectHostSetups ?? [])
    .filter((setup) => setup.projectId === fromId && !migratingRepoIds.has(setup.repoId))
    .map((setup) => setup.repoId)
  const keptKeeperRepoIds = (state.repos ?? [])
    .filter((repo) => {
      if (repo.kind === 'folder' || migratingRepoIds.has(repo.id)) {
        return false
      }
      const identity = repo.gitRemoteIdentity
      if (!identity || isUpstreamLikeRepoIdentity(repo, identity)) {
        return false
      }
      return getProjectIdentityKey({ ...repo, gitRemoteIdentity: identity }) === fromId
    })
    .map((repo) => repo.id)
  const sourceRepoIds = uniqueStrings([
    ...oldProject.sourceRepoIds.filter((repoId) => !migratingRepoIds.has(repoId)),
    ...keptSetupRepoIds,
    ...keptKeeperRepoIds
  ])
  let next = oldProject
  if (
    sourceRepoIds.length !== oldProject.sourceRepoIds.length ||
    sourceRepoIds.some((repoId, index) => repoId !== oldProject.sourceRepoIds[index])
  ) {
    next = { ...next, sourceRepoIds }
  }
  if (oldProject.members) {
    const members = oldProject.members.filter(
      (member) =>
        !(member.repoId && migratingRepoIds.has(member.repoId)) &&
        !(
          typeof member.sourcePath === 'string' &&
          migratedPaths.has(normalizeRuntimePathForComparison(member.sourcePath))
        )
    )
    if (members.length !== oldProject.members.length) {
      next = { ...next, members }
    }
  }
  return next
}

function applyProjectRemaps(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): { changed: boolean; warnings: string[] } {
  if (plan.projectRemaps.length === 0) {
    return { changed: false, warnings: [] }
  }
  const originalProjects = [...(state.projects ?? [])]
  const updatedById = new Map<string, Project>()
  const addedIds: string[] = []
  const removedIds = new Set<string>()
  const warnings: string[] = []
  const reposById = new Map((state.repos ?? []).map((repo) => [repo.id, repo]))
  const groups = groupRemapsByOldId(plan.projectRemaps)
  const preservedOldIds = new Set(plan.preservedOldProjectIds)
  const migratingRepoIds = new Set(plan.projectRemaps.map((remap) => remap.repoId))

  for (const [fromId, targets] of groups) {
    const oldProject = originalProjects.find((project) => project.id === fromId)
    const preserved = preservedOldIds.has(fromId)
    const allMappedRepoIds = new Set(targets.flatMap((entry) => entry.repoIds))
    if (targets.length > 1) {
      warnings.push(
        `fork project ${fromId} split into ${targets.map((entry) => entry.toProjectId).join(', ')}; copied its user settings to each fork and distributed repo references`
      )
    }
    if (preserved && oldProject) {
      updatedById.set(fromId, detachedOldProject(oldProject, state, fromId, migratingRepoIds))
    }
    for (let index = 0; index < targets.length; index += 1) {
      const entry = targets[index]!
      const newRepo = entry.repoIds
        .map((repoId) => reposById.get(repoId))
        .find((repo): repo is NonNullable<typeof repo> => Boolean(repo))
      if (!newRepo) {
        continue
      }
      const providerIdentity = getProjectProviderIdentity(newRepo)
      const gitRemoteIdentity = newRepo.gitRemoteIdentity ?? undefined
      const existingTarget =
        updatedById.get(entry.toProjectId) ??
        originalProjects.find((project) => project.id === entry.toProjectId)
      let next: Project
      if (existingTarget) {
        next = applyRepoIdentityToProject(existingTarget, providerIdentity, gitRemoteIdentity)
        if (oldProject) {
          next = mergeProjectUserSettings(next, oldProject, newRepo)
        }
      } else if (oldProject) {
        next = applyRepoIdentityToProject(
          { ...oldProject, id: entry.toProjectId },
          providerIdentity,
          gitRemoteIdentity
        )
      } else {
        next = effectiveNewProject(undefined, undefined, newRepo, entry.toProjectId)
      }
      const oldSource = oldProject?.sourceRepoIds ?? []
      const unmappedOld = oldSource.filter((repoId) => !allMappedRepoIds.has(repoId))
      const sourceRepoIds = preserved
        ? uniqueStrings([...(existingTarget?.sourceRepoIds ?? []), ...entry.repoIds])
        : targets.length === 1
          ? uniqueStrings([
              ...(existingTarget?.sourceRepoIds ?? []),
              ...oldSource,
              ...entry.repoIds,
              ...(existingTarget || oldProject ? [] : next.sourceRepoIds)
            ])
          : uniqueStrings([
              ...(existingTarget?.sourceRepoIds ?? []),
              ...entry.repoIds,
              ...(index === 0 ? unmappedOld : [])
            ])
      next = { ...next, sourceRepoIds }
      updatedById.set(entry.toProjectId, next)
      if (
        !originalProjects.some((project) => project.id === entry.toProjectId) &&
        !addedIds.includes(entry.toProjectId)
      ) {
        addedIds.push(entry.toProjectId)
      }
    }
    if (oldProject && !preserved) {
      removedIds.add(fromId)
    }
  }

  const result: Project[] = []
  let addedEmitted = false
  const emitAdded = (): void => {
    for (const id of addedIds) {
      const project = updatedById.get(id)
      if (project) {
        result.push(project)
      }
    }
    addedEmitted = true
  }
  for (const project of originalProjects) {
    if (removedIds.has(project.id)) {
      if (!addedEmitted) {
        emitAdded()
      }
      continue
    }
    const updated = updatedById.get(project.id)
    result.push(updated ?? project)
  }
  if (!addedEmitted) {
    emitAdded()
  }
  const changed = JSON.stringify(result) !== JSON.stringify(originalProjects)
  if (changed) {
    state.projects = result
  }
  return { changed, warnings }
}

/** Mutates the draft profile state once with a planned repo-identity migration. */
export function applyForkOriginProjectIdentityMigration(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): ForkOriginProjectIdentityMigrationOutcome {
  const oldProjectIds = new Set(plan.projectRemaps.map((remap) => remap.fromProjectId))
  const affectedBotIds = collectAffectedBotIds(state, oldProjectIds)
  const changedDomains = new Set<string>()
  if (applyRepoUpdates(state, plan)) {
    changedDomains.add('repos')
  }
  const projectResult = applyProjectRemaps(state, plan)
  if (projectResult.changed) {
    changedDomains.add('projects')
  }
  const referenceResult = remapForkOriginProjectReferences(state, plan)
  for (const domain of referenceResult.changedDomains) {
    changedDomains.add(domain)
  }
  if (state.bots) {
    markImmutableBotSnapshot(state.bots)
  }
  if (state.botsNewerAgents) {
    markImmutableBotSnapshot(state.botsNewerAgents)
  }
  return {
    ...plan,
    changed: changedDomains.size > 0,
    changedDomains: [...changedDomains],
    affectedBotIds,
    warnings: [...projectResult.warnings, ...referenceResult.warnings]
  }
}
