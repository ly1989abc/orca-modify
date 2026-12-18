import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import {
  buildContext,
  resolveContextTargets,
  type ForkOriginReferenceRemapResult,
  type ReferenceRemapContext
} from './fork-origin-project-identity-migration-reference-context'
import type { ForkOriginProjectIdentityMigrationPlan } from './fork-origin-project-identity-migration-plan'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: object | null = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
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
  const preserved = context.preservedOldIds.has(oldId)
  const resolved = resolveContextTargets(context, oldId, container)
  if (resolved?.kind === 'targets') {
    return resolved.targets[0]!
  }
  if (preserved) {
    return oldId
  }
  if (resolved?.kind === 'keep') {
    context.warnings.add(
      `fork project id ${oldId} has a non-migrating repo context but the old project is not preserved; mapping ${key} to ${targets[0]}`
    )
    return targets[0]!
  }
  if (targets.length === 1) {
    return targets[0]!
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
    const preserved = context.preservedOldIds.has(item)
    const resolved = resolveContextTargets(context, item, container)
    let chosen: readonly string[] | null = null
    if (resolved?.kind === 'targets') {
      chosen = resolved.targets
    } else if (preserved) {
      chosen = [item]
    } else if (resolved?.kind === 'keep') {
      chosen = targets
      context.warnings.add(
        `fork project id ${item} has a non-migrating repo context but the old project is not preserved; mapping ${key} to ${targets.join(', ')}`
      )
    } else if (targets.length > 1) {
      chosen = targets
      context.warnings.add(
        `fork project id ${item} split into ${targets.join(', ')}; ${key} has no repo context, expanding to all`
      )
    } else {
      chosen = targets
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
