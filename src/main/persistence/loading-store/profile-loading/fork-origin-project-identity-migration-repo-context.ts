import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { ForkOriginProjectIdentityDiscoveryState } from './fork-origin-project-identity-migration-identity'

function pathMatchesRepo(rawPath: string, repoPathKey: string): boolean {
  const candidateKey = normalizeRuntimePathForComparison(rawPath)
  return (
    candidateKey === repoPathKey ||
    candidateKey.startsWith(`${repoPathKey}/`) ||
    repoPathKey.startsWith(`${candidateKey}/`)
  )
}

function objectReferencesProject(
  value: Record<string, unknown>,
  projectIds: ReadonlySet<string>
): boolean {
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'string' && (key === 'projectId' || key.endsWith('ProjectId'))) {
      if (projectIds.has(child)) {
        return true
      }
    } else if (
      Array.isArray(child) &&
      (key === 'hostProjects' || key === 'projectIds' || key === 'removedProjectIds') &&
      child.some((item) => typeof item === 'string' && projectIds.has(item))
    ) {
      return true
    }
  }
  return false
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: object | null = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** A reference carrying this repo's own workspace/repo/setup context (not a shared unbound id). */
export function hasRepoContextReference(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo,
  projectIds: readonly string[]
): boolean {
  if (projectIds.length === 0) {
    return false
  }
  const wanted = new Set(projectIds)
  const repoPathKey = normalizeRuntimePathForComparison(repo.path)
  const setupIds = new Set<string>()
  for (const setup of state.projectHostSetups ?? []) {
    if (setup.repoId === repo.id || setup.id === repo.id) {
      setupIds.add(setup.id)
    }
  }
  const matchesContext = (value: Record<string, unknown>): boolean => {
    if (typeof value.repoId === 'string' && value.repoId === repo.id) {
      return true
    }
    for (const key of ['projectHostSetupId', 'setupId']) {
      const setupId = value[key]
      if (typeof setupId === 'string' && setupIds.has(setupId)) {
        return true
      }
    }
    for (const key of ['path', 'folderPath', 'workspace', 'sourcePath']) {
      const rawPath = value[key]
      if (
        typeof rawPath === 'string' &&
        rawPath.trim() &&
        pathMatchesRepo(rawPath.trim(), repoPathKey)
      ) {
        return true
      }
    }
    return false
  }
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value)) {
      return value.some((item) => visit(item))
    }
    if (!isPlainObject(value)) {
      return false
    }
    if (matchesContext(value) && objectReferencesProject(value, wanted)) {
      return true
    }
    for (const child of Object.values(value)) {
      if (typeof child === 'object' && child !== null && visit(child)) {
        return true
      }
    }
    return false
  }
  for (const [key, value] of Object.entries(state)) {
    if (key === 'repos' || key === 'projects' || key === 'projectGroups') {
      continue
    }
    if (visit(value)) {
      return true
    }
  }
  return false
}
