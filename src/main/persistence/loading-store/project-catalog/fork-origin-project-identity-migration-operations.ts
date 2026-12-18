import type { StoreRuntimeState } from '../store-runtime-state'
import type { WriteSchedulingOperations } from '../profile-writing/write-scheduling'
import { scheduleSave } from '../profile-writing/write-scheduling'
import { markWorktreeRouteInputsChanged } from '../../../workspaces/catalog/local-worktree-scan-generation'
import {
  applyForkOriginProjectIdentityMigration,
  planForkOriginProjectIdentityMigration,
  type ForkOriginProjectIdentityMigrationOutcome,
  type ForkOriginRepoIdentityPlan
} from '../profile-loading/fork-origin-project-identity-migration'

type ForkOriginProjectIdentityMigrationRuntime = Pick<StoreRuntimeState, 'state'>

const context = Symbol('ForkOriginProjectIdentityMigrationOperations')

export class ForkOriginProjectIdentityMigrationOperations {
  readonly [context]: {
    runtime: ForkOriginProjectIdentityMigrationRuntime
    scheduling: WriteSchedulingOperations
  }

  constructor(
    runtime: ForkOriginProjectIdentityMigrationRuntime,
    scheduling: WriteSchedulingOperations
  ) {
    this[context] = { runtime, scheduling }
  }

  /** Re-keys migrated fork repos/projects and every persisted reference to the old project ids. */
  applyForkOriginProjectIdentityMigration(
    repoUpdates: readonly ForkOriginRepoIdentityPlan[]
  ): ForkOriginProjectIdentityMigrationOutcome {
    const { runtime, scheduling } = this[context]
    const plan = planForkOriginProjectIdentityMigration(runtime.state, repoUpdates)
    const outcome = applyForkOriginProjectIdentityMigration(runtime.state, plan)
    if (outcome.changed) {
      markWorktreeRouteInputsChanged()
      scheduleSave(scheduling, [...outcome.changedDomains])
    }
    return outcome
  }
}
