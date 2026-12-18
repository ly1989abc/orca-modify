import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { ForkOriginProjectIdentityMigrationPlan } from './fork-origin-project-identity-migration-plan'

export type ContextResolution = { kind: 'targets'; targets: string[] } | { kind: 'keep' } | null

export type ReferenceRemapContext = {
  targetsByOldId: ReadonlyMap<string, readonly string[]>
  preservedOldIds: ReadonlySet<string>
  repoIdToTargets: ReadonlyMap<string, readonly string[]>
  setupIdToRepoId: ReadonlyMap<string, string>
  repoPathEntries: readonly { pathKey: string; targets: readonly string[] }[]
  warnings: Set<string>
}

export type ForkOriginReferenceRemapResult = {
  changedDomains: readonly string[]
  warnings: readonly string[]
}

function addTargets(targets: string[], value: unknown): void {
  if (typeof value === 'string' && value && !targets.includes(value)) {
    targets.push(value)
  }
}

export function buildContext(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): ReferenceRemapContext {
  const targetsByOldId = new Map<string, string[]>()
  const repoIdToTargets = new Map<string, string[]>()
  const addMapTarget = (map: Map<string, string[]>, key: string, target: string): void => {
    const list = map.get(key) ?? []
    addTargets(list, target)
    map.set(key, list)
  }
  for (const remap of plan.projectRemaps) {
    addMapTarget(targetsByOldId, remap.fromProjectId, remap.toProjectId)
    addMapTarget(repoIdToTargets, remap.repoId, remap.toProjectId)
  }
  const setupIdToRepoId = new Map<string, string>()
  for (const setup of state.projectHostSetups ?? []) {
    if (typeof setup.id === 'string' && typeof setup.repoId === 'string' && setup.repoId) {
      setupIdToRepoId.set(setup.id, setup.repoId)
    }
  }
  const repoPathEntries: { pathKey: string; targets: string[] }[] = []
  for (const repo of state.repos ?? []) {
    if (repo.kind === 'folder') {
      continue
    }
    const targets = repoIdToTargets.get(repo.id)
    repoPathEntries.push({
      pathKey: normalizeRuntimePathForComparison(repo.path),
      targets: targets ? [...targets] : []
    })
  }
  return {
    targetsByOldId,
    preservedOldIds: new Set(plan.preservedOldProjectIds),
    repoIdToTargets,
    setupIdToRepoId,
    repoPathEntries,
    warnings: new Set()
  }
}

function pathMatches(repoPathKey: string, candidateKey: string): boolean {
  return repoPathKey === candidateKey || candidateKey.startsWith(`${repoPathKey}/`)
}

function filterTargets(candidates: readonly string[], allowed: readonly string[]): string[] {
  const allowedSet = new Set(allowed)
  const filtered: string[] = []
  for (const candidate of candidates) {
    if (allowedSet.has(candidate) && !filtered.includes(candidate)) {
      filtered.push(candidate)
    }
  }
  return filtered
}

export function resolveContextTargets(
  context: ReferenceRemapContext,
  oldId: string,
  container: Record<string, unknown>
): ContextResolution {
  const allowed = context.targetsByOldId.get(oldId)
  if (!allowed?.length) {
    return null
  }
  const candidates: string[] = []
  let sawForeign = false
  const repoId = container.repoId
  if (typeof repoId === 'string' && repoId) {
    const mapped = context.repoIdToTargets.get(repoId)
    if (mapped?.length) {
      for (const target of mapped) {
        addTargets(candidates, target)
      }
    } else {
      sawForeign = true
    }
  }
  for (const key of ['projectHostSetupId', 'setupId']) {
    const setupId = container[key]
    if (typeof setupId !== 'string' || !setupId) {
      continue
    }
    const setupRepoId = context.setupIdToRepoId.get(setupId)
    if (!setupRepoId) {
      continue
    }
    const mapped = context.repoIdToTargets.get(setupRepoId)
    if (mapped?.length) {
      for (const target of mapped) {
        addTargets(candidates, target)
      }
    } else {
      sawForeign = true
    }
  }
  for (const key of ['path', 'folderPath', 'workspace', 'sourcePath']) {
    const rawPath = container[key]
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      continue
    }
    const pathKey = normalizeRuntimePathForComparison(rawPath.trim())
    let matched = false
    for (const entry of context.repoPathEntries) {
      if (!pathMatches(entry.pathKey, pathKey)) {
        continue
      }
      matched = true
      if (entry.targets.length === 0) {
        sawForeign = true
      } else {
        for (const target of entry.targets) {
          addTargets(candidates, target)
        }
      }
    }
    if (!matched) {
      continue
    }
  }
  const filtered = filterTargets(candidates, allowed)
  if (filtered.length > 0) {
    return { kind: 'targets', targets: filtered }
  }
  return sawForeign ? { kind: 'keep' } : null
}
