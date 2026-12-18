import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { Project } from '../../../shared/project/project-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { YardMemoryKeyMigrationResult } from '../../../shared/yard-memory/memory-key-migration'
import { migrateYardMemoryKey } from '../../../shared/yard-memory/memory-key-migration'
import { botHomeFolder, localBotHomeFilesystem, writeBotHome } from '../../bots/bot-home'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import { probeGitRemoteIdentity } from '../../workspaces/catalog/repo-git-remote-identity'
import type {
  ForkOriginProjectIdentityMigrationOutcome,
  ForkOriginRepoIdentityPlan,
  ForkProjectMemoryKeyMigration
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'

export type ForkOriginMigrationStore = {
  getRepos(): Repo[]
  getProjects?(): Project[]
  getBots?(): Bot[]
  getSettings?(): {
    memoryHost?: string | null
    forkOriginProjectIdentityMigrated?: boolean
  }
  updateSettings?(updates: Partial<GlobalSettings>): unknown
  applyForkOriginProjectIdentityMigration?(
    repoUpdates: readonly ForkOriginRepoIdentityPlan[]
  ): ForkOriginProjectIdentityMigrationOutcome
}

export type ForkOriginMigrationRunResult = {
  status:
    | 'already-migrated'
    | 'no-store'
    | 'no-candidates'
    | 'no-updates'
    | 'migrated'
    | 'partial'
    | 'pending'
    | 'failed'
  migratedRepoIds: readonly string[]
  pendingRepoIds: readonly string[]
  markerSet: boolean
  affectedBotIds: readonly string[]
}

export type RuntimeForkOriginProjectIdentityMigrationOptions = {
  probe?: (repo: Repo) => Promise<GitRemoteIdentityProbe>
  memoryRoot?: string
  botsRoot?: string
  migrateLocalMemory?: (
    migration: ForkProjectMemoryKeyMigration,
    memoryRoot: string
  ) => Promise<YardMemoryKeyMigrationResult>
  migrateRemoteMemory?: (
    memoryHost: string,
    migration: ForkProjectMemoryKeyMigration
  ) => Promise<YardMemoryKeyMigrationResult>
  syncBotHome?: (bot: Bot, botsRoot: string) => Promise<void>
  logger?: Pick<Console, 'info' | 'warn' | 'error'>
}

/** The canonical key a repo's `upstream` metadata names, lowercase `host/owner/repo`. */
export function upstreamCanonicalKey(repo: Pick<Repo, 'upstream'>): string | null {
  const owner = typeof repo.upstream?.owner === 'string' ? repo.upstream.owner.trim() : ''
  const name = typeof repo.upstream?.repo === 'string' ? repo.upstream.repo.trim() : ''
  if (!owner || !name) {
    return null
  }
  const host = (repo.upstream?.host?.trim() || 'github.com').toLowerCase()
  return `${host}/${owner}/${name}`.toLowerCase()
}

/** A saved repo whose identity still points at `upstream` rather than its own origin. */
export function isForkUpstreamIdentityCandidate(
  repo: Pick<Repo, 'kind' | 'gitRemoteIdentity' | 'upstream'>
): boolean {
  if (repo.kind === 'folder') {
    return false
  }
  const identity = repo.gitRemoteIdentity
  if (!identity) {
    return false
  }
  if (identity.remoteName === 'upstream') {
    return true
  }
  const upstreamKey = upstreamCanonicalKey(repo)
  return upstreamKey !== null && identity.canonicalKey.trim().toLowerCase() === upstreamKey
}

export async function defaultProbe(repo: Repo): Promise<GitRemoteIdentityProbe> {
  return probeGitRemoteIdentity(repo.path, getRepoExecutionHostId(repo))
}

export async function defaultMigrateLocalMemory(
  migration: ForkProjectMemoryKeyMigration,
  memoryRoot: string
): Promise<YardMemoryKeyMigrationResult> {
  return migrateYardMemoryKey(migration.fromKey, migration.toKey, memoryRoot, {
    fromProjectId: migration.fromProjectId,
    toProjectId: migration.toProjectId
  })
}

export async function defaultMigrateRemoteMemory(
  memoryHost: string,
  migration: ForkProjectMemoryKeyMigration
): Promise<YardMemoryKeyMigrationResult> {
  // Imported lazily: the remote channel drags the runtime-environment transport graph in.
  const { migrateProjectMemoryKeyOnHost } = await import('../../bots/bot-project-memory-remote')
  return migrateProjectMemoryKeyOnHost(memoryHost, migration.fromKey, migration.toKey)
}

export async function defaultSyncBotHome(bot: Bot, botsRoot: string): Promise<void> {
  const folder = botHomeFolder(bot, botsRoot)
  if ((await localBotHomeFilesystem.readText(join(folder, 'bot.json'))) === null) {
    console.warn(`[fork-identity] bot home mirror missing for ${bot.id}: ${folder}`)
    return
  }
  await writeBotHome(localBotHomeFilesystem, folder, bot)
}
