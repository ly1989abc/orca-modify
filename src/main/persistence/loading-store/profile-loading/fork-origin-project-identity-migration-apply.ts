import type { GitRemoteIdentity } from '../../../../shared/git/remotes/git-remote-identity'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { Project } from '../../../../shared/project/project-types'
import { getProjectProviderIdentity } from '../../../../shared/project/host-setup/project-host-setup-projection'
import { markImmutableBotSnapshot } from '../../../../shared/bots/bot-lookup-index'
import {
  applyRepoIdentityToProject,
  effectiveNewProject,
  mergeProjectUserSettings,
  type ForkOriginProjectIdentityMigrationOutcome,
  type ForkOriginProjectIdentityMigrationPlan
} from './fork-origin-project-identity-migration-plan'

function sameIdentity(left: GitRemoteIdentity | null | undefined, right: GitRemoteIdentity) {
  return (
    left?.canonicalKey === right.canonicalKey &&
    left?.remoteName === right.remoteName &&
    left?.remoteUrl === right.remoteUrl
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: object | null = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function remapProjectReferences(value: unknown, remap: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const mapped = remapProjectReferences(item, remap)
      if (mapped !== item) {
        changed = true
      }
      return mapped
    })
    return changed ? next : value
  }
  if (!isPlainObject(value)) {
    return value
  }
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    let mapped: unknown = child
    if (typeof child === 'string' && (key === 'projectId' || key.endsWith('ProjectId'))) {
      const replacement = remap.get(child)
      if (replacement !== undefined) {
        mapped = replacement
      }
    } else if (
      Array.isArray(child) &&
      (key === 'hostProjects' || key === 'projectIds' || key === 'removedProjectIds')
    ) {
      let arrayChanged = false
      const array = child.map((item) => {
        if (typeof item !== 'string') {
          return item
        }
        const replacement = remap.get(item)
        if (replacement !== undefined) {
          arrayChanged = true
          return replacement
        }
        return item
      })
      mapped = arrayChanged ? array : child
    } else if (typeof child === 'object' && child !== null) {
      mapped = remapProjectReferences(child, remap)
    }
    if (mapped !== child) {
      changed = true
    }
    next[key] = mapped
  }
  return changed ? next : value
}

function collectAffectedBotIds(
  state: PersistedState,
  oldProjectIds: ReadonlySet<string>
): string[] {
  const affected = new Set<string>()
  if (oldProjectIds.size === 0) {
    return []
  }
  const botSources = [
    state.bots ?? [],
    state.botsNewerAgents ?? [],
    Object.values(state.botOfferDrafts ?? {})
  ]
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

function applyProjectRemaps(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): boolean {
  if (plan.projectRemaps.length === 0) {
    return false
  }
  let projects = [...(state.projects ?? [])]
  const updatedRepoById = new Map((state.repos ?? []).map((repo) => [repo.id, repo]))
  for (const remap of plan.projectRemaps) {
    const newRepo = updatedRepoById.get(remap.repoId)
    if (!newRepo) {
      continue
    }
    const providerIdentity = getProjectProviderIdentity(newRepo)
    const gitRemoteIdentity = newRepo.gitRemoteIdentity ?? undefined
    const fromIndex = projects.findIndex((project) => project.id === remap.fromProjectId)
    const toIndex = projects.findIndex((project) => project.id === remap.toProjectId)
    const fromProject = fromIndex !== -1 ? projects[fromIndex] : undefined
    const toProject = toIndex !== -1 ? projects[toIndex] : undefined
    let nextProject: Project
    if (fromProject && toProject) {
      nextProject = mergeProjectUserSettings(
        applyRepoIdentityToProject(toProject, providerIdentity, gitRemoteIdentity),
        fromProject
      )
      if (!nextProject.sourceRepoIds.includes(remap.repoId)) {
        nextProject = {
          ...nextProject,
          sourceRepoIds: [...nextProject.sourceRepoIds, remap.repoId]
        }
      }
      projects = projects.filter((_, index) => index !== fromIndex)
      const targetIndex = projects.findIndex((project) => project.id === remap.toProjectId)
      projects[targetIndex] = nextProject
    } else if (fromProject) {
      nextProject = applyRepoIdentityToProject(
        { ...fromProject, id: remap.toProjectId },
        providerIdentity,
        gitRemoteIdentity
      )
      if (!nextProject.sourceRepoIds.includes(remap.repoId)) {
        nextProject = {
          ...nextProject,
          sourceRepoIds: [...nextProject.sourceRepoIds, remap.repoId]
        }
      }
      projects[fromIndex] = nextProject
    } else if (toProject) {
      nextProject = applyRepoIdentityToProject(toProject, providerIdentity, gitRemoteIdentity)
      projects[toIndex] = nextProject
    } else {
      projects.push(effectiveNewProject(undefined, undefined, newRepo, remap.toProjectId))
    }
  }
  state.projects = projects
  return true
}

function remapOtherReferences(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): string[] {
  const remapByOldId = new Map(
    plan.projectRemaps.map((remap) => [remap.fromProjectId, remap.toProjectId])
  )
  if (remapByOldId.size === 0) {
    return []
  }
  const changedDomains: string[] = []
  for (const key of Object.keys(state)) {
    if (key === 'repos' || key === 'projects') {
      continue
    }
    const value = Reflect.get(state, key)
    const next = remapProjectReferences(value, remapByOldId)
    if (next !== value) {
      Reflect.set(state, key, next)
      changedDomains.push(key)
    }
  }
  if (state.bots) {
    markImmutableBotSnapshot(state.bots)
  }
  if (state.botsNewerAgents) {
    markImmutableBotSnapshot(state.botsNewerAgents)
  }
  return changedDomains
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
  if (applyProjectRemaps(state, plan)) {
    changedDomains.add('projects')
  }
  for (const domain of remapOtherReferences(state, plan)) {
    changedDomains.add(domain)
  }
  return {
    ...plan,
    changed: changedDomains.size > 0,
    changedDomains: [...changedDomains],
    affectedBotIds
  }
}
