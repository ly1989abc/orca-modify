// Moves bot home folders the pre-~/.yard build kept under `<userData>/bots` into `~/.yard/bots`,
// then repoints the persisted records at them: the hidden Bots project group's `parentPath` and
// the bot home folder workspaces' `folderPath`. A target that already exists is never overwritten,
// so a partly failed run retries cleanly on the next start.
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { PersistedState } from '../../shared/orca-profiles/persisted-state-types'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { botsRootFolder } from './workspaces/bot-home'
import type { ProfileStatePaths } from './core/profile-state-root'

const comparable = (path: string) => normalizeRuntimePathForComparison(path).toLowerCase()

const sameFolder = (left: string, right: string) => comparable(left) === comparable(right)

export function migrateYardBotsRootAtLoad(
  state: Pick<PersistedState, 'projectGroups' | 'folderWorkspaces'>,
  paths: ProfileStatePaths
): boolean {
  const oldRoot = join(paths.userData, 'bots')
  const newRoot = botsRootFolder(paths)
  if (sameFolder(oldRoot, newRoot) || !existsSync(oldRoot)) {
    return false
  }
  moveLegacyBotsFolders(oldRoot, newRoot)
  return repointBotsRootRecords(state, oldRoot, newRoot)
}

/** Never overwrites: a target that already exists keeps its contents, and its source stays put. */
function moveLegacyBotsFolders(oldRoot: string, newRoot: string): void {
  try {
    mkdirSync(newRoot, { recursive: true })
    for (const entry of readdirSync(oldRoot)) {
      const target = join(newRoot, entry)
      if (existsSync(target)) {
        continue
      }
      renameSync(join(oldRoot, entry), target)
    }
    if (readdirSync(oldRoot).length === 0) {
      rmdirSync(oldRoot)
    }
  } catch (error) {
    console.warn('[bots] could not move the legacy bots folder into ~/.yard/bots', error)
  }
}

function repointBotsRootRecords(
  state: Pick<PersistedState, 'projectGroups' | 'folderWorkspaces'>,
  oldRoot: string,
  newRoot: string
): boolean {
  let changed = false
  for (const group of state.projectGroups ?? []) {
    if (typeof group.parentPath === 'string' && sameFolder(group.parentPath, oldRoot)) {
      group.parentPath = newRoot
      changed = true
    }
  }
  for (const workspace of state.folderWorkspaces ?? []) {
    const folder = workspace.folderPath
    if (typeof folder !== 'string' || !sameFolder(dirname(folder), oldRoot)) {
      continue
    }
    const moved = join(newRoot, basename(folder))
    if (existsSync(moved)) {
      workspace.folderPath = moved
      changed = true
    }
  }
  return changed
}
