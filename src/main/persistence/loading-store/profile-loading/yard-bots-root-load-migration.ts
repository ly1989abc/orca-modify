import { homedir } from 'node:os'
import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { migrateYardBotsRootAtLoad } from '../../../bots/yard-bots-root-migration'
import { getCanonicalUserDataPath } from '../user-data-path'

/** Runs the one-time ~/.yard bots-root move during load when the host has a profile app environment. */
export function migrateYardBotsRootForProfileLoad(
  state: Pick<PersistedState, 'projectGroups' | 'folderWorkspaces'>
): boolean {
  return (
    hasAppEnvironment() &&
    migrateYardBotsRootAtLoad(state, {
      userData: getCanonicalUserDataPath(),
      appData: getAppEnvironment().getPath('appData'),
      home: homedir(),
      xdgDataHome: process.env.XDG_DATA_HOME || undefined
    })
  )
}
