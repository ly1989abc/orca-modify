import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import type { Project, ProjectHostSetup } from '../../../shared/project/project-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { YardMemoryKeyMigrationResult } from '../../../shared/yard-memory/memory-key-migration'
import { migrateYardMemoryKey } from '../../../shared/yard-memory/memory-key-migration'
import { botHomeFolder, localBotHomeFilesystem, writeBotHome } from '../../bots/workspaces/bot-home'
import { isWslMoveRepoBlocked } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-background-backoff'
import { isLocalGitRuntimeRouterInstalled } from '../../git/command-runner/host-routing/local-git-runtime-route'
import { blockedWslDistroForPath, wslDistroForPath } from '../../wsl/filesystem/wsl-unc-access-gate'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import { probeGitRemoteIdentity } from '../../workspaces/catalog/repo-git-remote-identity'
import { getProjectRuntimeReadGitOptions } from '../../workspaces/execution-host/project-runtime-git-options'
import type { ProjectRuntimeResolutionStore } from '../../workspaces/execution-host/local-project-runtime-resolution'
import type {
  ForkOriginProjectIdentityMigrationOutcome,
  ForkOriginProjectIdentityMigrationPlan,
  ForkProjectMemoryKeyMigration
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'
import {
  isForkUpstreamIdentityCandidate,
  upstreamCanonicalKey
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'

export { isForkUpstreamIdentityCandidate, upstreamCanonicalKey }

export type ForkOriginMigrationSettings = {
  memoryHost?: string | null
  forkOriginProjectIdentityMigrated?: boolean
  forkOriginProjectIdentityBotMirrorSyncPending?: boolean
  localWindowsRuntimeDefault?: GlobalSettings['localWindowsRuntimeDefault']
  experimentalWslHosts?: GlobalSettings['experimentalWslHosts']
  agentCmdOverrides?: GlobalSettings['agentCmdOverrides']
  wslDriveLegacyGitRepoIds?: GlobalSettings['wslDriveLegacyGitRepoIds']
}

export type ForkOriginMigrationStore = {
  getRepos(): Repo[]
  getProjects?(): Project[]
  getProjectHostSetups?(): ProjectHostSetup[]
  getBots?(): Bot[]
  getSettings?(): ForkOriginMigrationSettings
  updateSettings?(updates: Partial<GlobalSettings>): unknown
  applyForkOriginProjectIdentityMigration?(
    plan: ForkOriginProjectIdentityMigrationPlan
  ): ForkOriginProjectIdentityMigrationOutcome
  getForkOriginProjectIdentityMigrationState?(): PersistedState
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
  warnings: readonly string[]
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

export async function defaultProbe(
  store: ForkOriginMigrationStore,
  repo: Repo
): Promise<GitRemoteIdentityProbe> {
  const settings = store.getSettings?.()
  const runtimeStore: ProjectRuntimeResolutionStore = {
    getProjects: () => store.getProjects?.() ?? [],
    getSettings: () => ({
      localWindowsRuntimeDefault: settings?.localWindowsRuntimeDefault,
      experimentalWslHosts: settings?.experimentalWslHosts,
      agentCmdOverrides: settings?.agentCmdOverrides,
      wslDriveLegacyGitRepoIds: settings?.wslDriveLegacyGitRepoIds
    })
  }
  let git: { wslDistro?: string }
  try {
    git = getProjectRuntimeReadGitOptions(runtimeStore, repo)
  } catch {
    return { status: 'unavailable' }
  }
  if (
    wslDistroForPath(repo.path, git.wslDistro) &&
    (await blockedWslDistroForPath(repo.path, git.wslDistro))
  ) {
    return { status: 'unavailable' }
  }
  if (isWslMoveRepoBlocked(repo)) {
    return { status: 'unavailable' }
  }
  return probeGitRemoteIdentity(repo.path, getRepoExecutionHostId(repo), {
    ...git,
    ...(isLocalGitRuntimeRouterInstalled() ? { admissionTier: 'background' as const } : {})
  })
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
