import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { ForkOriginProjectIdentityMigrationPlan } from './fork-origin-project-identity-migration-plan'

type ReferenceRemapContext = {
  targetsByOldId: ReadonlyMap<string, readonly string[]>
  repoIdToTargets: ReadonlyMap<string, readonly string[]>
  setupIdToRepoId: ReadonlyMap<string, string>
  repoPathTargets: readonly { pathKey: string; targets: readonly string[] }[]
  warnings: Set<string>
}

export type ForkOriginReferenceRemapResult = {
  changedDomains: readonly string[]
  warnings: readonly string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: object | null = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function addTargets(targets: string[], value: unknown): void {
  if (typeof value !== 'string' || !value) {
    return
  }
  if (!targets.includes(value)) {
    targets.push(value)
  }
}

function buildContext(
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
  const repoPathTargets: { pathKey: string; targets: string[] }[] = []
  for (const repo of state.repos ?? []) {
    const targets = repoIdToTargets.get(repo.id)
    if (!targets?.length) {
      continue
    }
    const pathKey = normalizeRuntimePathForComparison(repo.path)
    const existing = repoPathTargets.find((entry) => entry.pathKey === pathKey)
    if (existing) {
      for (const target of targets) {
        addTargets(existing.targets, target)
      }
    } else {
      repoPathTargets.push({ pathKey, targets: [...targets] })
    }
  }
  return {
    targetsByOldId,
    repoIdToTargets,
    setupIdToRepoId,
    repoPathTargets,
    warnings: new Set()
  }
}

function pathMatches(targetKey: string, candidateKey: string): boolean {
  return (
    targetKey === candidateKey ||
    candidateKey.startsWith(`${targetKey}/`) ||
    targetKey.startsWith(`${candidateKey}/`)
  )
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

function resolveTargetsForContainer(
  context: ReferenceRemapContext,
  oldId: string,
  container: Record<string, unknown>
): string[] | null {
  const targets = context.targetsByOldId.get(oldId)
  if (!targets?.length) {
    return null
  }
  const candidates: string[] = []
  const repoId = container.repoId
  if (typeof repoId === 'string') {
    for (const target of context.repoIdToTargets.get(repoId) ?? []) {
      addTargets(candidates, target)
    }
  }
  for (const key of ['projectHostSetupId', 'setupId']) {
    const setupId = container[key]
    if (typeof setupId === 'string') {
      const setupRepoId = context.setupIdToRepoId.get(setupId)
      for (const target of (setupRepoId && context.repoIdToTargets.get(setupRepoId)) || []) {
        addTargets(candidates, target)
      }
    }
  }
  for (const key of ['path', 'folderPath', 'workspace', 'sourcePath']) {
    const rawPath = container[key]
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      continue
    }
    const pathKey = normalizeRuntimePathForComparison(rawPath.trim())
    for (const entry of context.repoPathTargets) {
      if (pathMatches(entry.pathKey, pathKey)) {
        for (const target of entry.targets) {
          addTargets(candidates, target)
        }
      }
    }
  }
  const filtered = filterTargets(candidates, targets)
  return filtered.length > 0 ? filtered : null
}

function remapProjectIdField(
  context: ReferenceRemapContext,
  oldId: string,
  container: Record<string, unknown>,
  key: string
): string {
  const targets = context.targetsByOldId.get(oldId)
  if (!targets?.length) {
    return oldId
  }
  if (targets.length === 1) {
    return targets[0]!
  }
  const resolved = resolveTargetsForContainer(context, oldId, container)
  if (resolved?.length) {
    return resolved[0]!
  }
  context.warnings.add(
    `fork project id ${oldId} split into ${targets.join(', ')}; ${key} has no repo context, using ${targets[0]}`
  )
  return targets[0]!
}

function remapProjectIdArray(
  context: ReferenceRemapContext,
  items: readonly unknown[],
  container: Record<string, unknown>,
  key: string
): unknown[] {
  let changed = false
  const next: unknown[] = []
  for (const item of items) {
    if (typeof item !== 'string') {
      next.push(item)
      continue
    }
    const targets = context.targetsByOldId.get(item)
    if (!targets?.length) {
      next.push(item)
      continue
    }
    let chosen: readonly string[] = targets
    if (targets.length > 1) {
      const resolved = resolveTargetsForContainer(context, item, container)
      if (resolved) {
        chosen = resolved
      } else {
        context.warnings.add(
          `fork project id ${item} split into ${targets.join(', ')}; ${key} has no repo context, expanding to all`
        )
      }
    }
    for (const target of chosen) {
      if (!next.includes(target)) {
        next.push(target)
      }
    }
    changed = true
  }
  if (!changed) {
    return [...items]
  }
  return next.length === items.length && next.every((item, index) => item === items[index])
    ? [...items]
    : next
}

function remapValue(
  value: unknown,
  context: ReferenceRemapContext
): { value: unknown; changed: boolean } {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const result = remapValue(item, context)
      if (result.changed) {
        changed = true
      }
      return result.value
    })
    return { value: changed ? next : value, changed }
  }
  if (!isPlainObject(value)) {
    return { value, changed: false }
  }
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    let mapped: unknown = child
    let childChanged = false
    if (
      typeof child === 'string' &&
      (key === 'projectId' || key.endsWith('ProjectId')) &&
      context.targetsByOldId.has(child)
    ) {
      mapped = remapProjectIdField(context, child, value, key)
      childChanged = mapped !== child
    } else if (
      Array.isArray(child) &&
      (key === 'hostProjects' || key === 'projectIds' || key === 'removedProjectIds')
    ) {
      const remapped = remapProjectIdArray(context, child, value, key)
      const same =
        remapped.length === child.length && remapped.every((item, index) => item === child[index])
      mapped = same ? child : remapped
      childChanged = !same
    } else if (typeof child === 'object' && child !== null) {
      const result = remapValue(child, context)
      mapped = result.value
      childChanged = result.changed
    }
    if (childChanged) {
      changed = true
    }
    next[key] = mapped
  }
  return { value: changed ? next : value, changed }
}

/** Re-keys persisted project references; multi-fork ids resolve by repo context when present. */
export function remapForkOriginProjectReferences(
  state: PersistedState,
  plan: ForkOriginProjectIdentityMigrationPlan
): ForkOriginReferenceRemapResult {
  if (plan.projectRemaps.length === 0) {
    return { changedDomains: [], warnings: [] }
  }
  const context = buildContext(state, plan)
  const changedDomains: string[] = []
  for (const key of Object.keys(state)) {
    if (key === 'repos' || key === 'projects') {
      continue
    }
    const value = Reflect.get(state, key)
    const result = remapValue(value, context)
    if (result.changed) {
      Reflect.set(state, key, result.value)
      changedDomains.push(key)
    }
  }
  return { changedDomains, warnings: [...context.warnings] }
}
