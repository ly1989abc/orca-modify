import {
  planForkOriginProjectIdentityMigration,
  type ForkOriginProjectIdentityDiscoveryState,
  type ForkOriginProjectIdentityMigrationPlan,
  type ForkOriginProjectIdentityMigrationPlanOptions,
  type ForkOriginRepoIdentityPlan
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'
import type { RuntimeForkOriginProjectIdentityMigrationOptions } from './runtime-fork-origin-project-identity-migration-support'
import {
  defaultMigrateLocalMemory,
  defaultMigrateRemoteMemory
} from './runtime-fork-origin-project-identity-migration-support'

export type ForkOriginMemoryMigrationRunArgs = {
  getState: () => ForkOriginProjectIdentityDiscoveryState
  repoUpdates: readonly ForkOriginRepoIdentityPlan[]
  planOptions: ForkOriginProjectIdentityMigrationPlanOptions
  memoryHost: string | null
  memoryRoot: string
  options: Pick<
    RuntimeForkOriginProjectIdentityMigrationOptions,
    'migrateLocalMemory' | 'migrateRemoteMemory'
  >
  logger: Pick<Console, 'info' | 'warn' | 'error'>
}

export type ForkOriginMemoryMigrationRunResult =
  | {
      ok: true
      plan: ForkOriginProjectIdentityMigrationPlan
      warnings: string[]
    }
  | {
      ok: false
      warnings: string[]
    }

/**
 * Runs memory key migrations and re-plans after each async folder operation, so state changed
 * by the user meanwhile is included before the synchronous profile apply.
 */
export async function runForkOriginMemoryMigrations(
  args: ForkOriginMemoryMigrationRunArgs
): Promise<ForkOriginMemoryMigrationRunResult> {
  const { getState, repoUpdates, planOptions, memoryHost, memoryRoot, options, logger } = args
  const warnings: string[] = []
  const executedMemory = new Set<string>()
  const claimedMemoryFromKeys = new Set<string>()
  const memoryKeyId = (migration: { fromKey: string; toKey: string }): string =>
    `${migration.fromKey}\u0000${migration.toKey}`
  let plan = planForkOriginProjectIdentityMigration(getState(), repoUpdates, planOptions)
  let planStable = false
  for (let round = 0; round < 3; round += 1) {
    const pendingMemory = plan.memoryKeyMigrations.filter(
      (migration) => !executedMemory.has(memoryKeyId(migration))
    )
    for (const migration of pendingMemory) {
      try {
        const result = memoryHost
          ? await (options.migrateRemoteMemory ?? defaultMigrateRemoteMemory)(memoryHost, migration)
          : await (options.migrateLocalMemory ?? defaultMigrateLocalMemory)(migration, memoryRoot)
        executedMemory.add(memoryKeyId(migration))
        if (result.status !== 'no-source') {
          claimedMemoryFromKeys.add(migration.fromKey)
        } else if (
          claimedMemoryFromKeys.has(migration.fromKey) &&
          plan.memoryKeyMigrations.filter((entry) => entry.fromKey === migration.fromKey).length > 1
        ) {
          const warning = `shared old memory key ${migration.fromKey} was already moved to another fork; ${migration.toKey} starts without the old memory`
          warnings.push(warning)
          logger.warn(`[fork-identity] ${warning}`)
        }
        logger.info(
          `[fork-identity] memory key ${migration.fromKey} -> ${migration.toKey}: ${result.status}${
            result.conflicts.length > 0 ? ` (conflicts: ${result.conflicts.join(', ')})` : ''
          }${result.backupFolder ? ` (backup: ${result.backupFolder})` : ''}`
        )
      } catch (error) {
        logger.warn(
          `[fork-identity] memory key migration ${migration.fromKey} -> ${migration.toKey} on ${
            memoryHost ?? 'local'
          } failed; leaving state untouched for retry`,
          error
        )
        return { ok: false, warnings }
      }
    }
    plan = planForkOriginProjectIdentityMigration(getState(), repoUpdates, planOptions)
    const missingMemory = plan.memoryKeyMigrations.filter(
      (migration) => !executedMemory.has(memoryKeyId(migration))
    )
    if (missingMemory.length === 0) {
      planStable = true
      break
    }
  }
  if (!planStable) {
    const warning = 'profile state kept changing during memory migration; retry next start'
    warnings.push(warning)
    logger.warn(`[fork-identity] ${warning}`)
    return { ok: false, warnings }
  }
  if (plan.preservedOldProjectIds.length > 0) {
    logger.info(
      `[fork-identity] old project(s) ${plan.preservedOldProjectIds.join(', ')} kept for live upstream or pending repos; their memory folders were not moved`
    )
  }
  return { ok: true, plan, warnings }
}
