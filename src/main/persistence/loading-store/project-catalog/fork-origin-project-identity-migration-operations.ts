import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../store-runtime-state'
import type { WriteSchedulingOperations } from '../profile-writing/write-scheduling'
import { scheduleSave } from '../profile-writing/write-scheduling'
import { markWorktreeRouteInputsChanged } from '../../../workspaces/catalog/local-worktree-scan-generation'
import {
  applyForkOriginProjectIdentityMigration,
  type ForkOriginProjectIdentityMigrationOutcome,
  type ForkOriginProjectIdentityMigrationPlan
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

  /** Read-only view for the background fork-origin migration planner and stale-reference probe. */
  getForkOriginProjectIdentityMigrationState(): PersistedState {
    return this[context].runtime.state
  }

  /** Applies exactly the plan the caller already used for memory migrations; no second planning. */
  applyForkOriginProjectIdentityMigration(
    plan: ForkOriginProjectIdentityMigrationPlan
  ): ForkOriginProjectIdentityMigrationOutcome {
    const { runtime, scheduling } = this[context]
    const outcome = applyForkOriginProjectIdentityMigration(runtime.state, plan)
    if (outcome.changed) {
      markWorktreeRouteInputsChanged()
      scheduleSave(scheduling, [...outcome.changedDomains])
    }
    return outcome
  }
}
