// Moves fork repos keyed by their `upstream` remote onto their origin identity, re-keys the
// project catalog/bots that referenced the old id, and moves the shared memory folder. Runs once
// in the background after a window attaches; probe failures keep the marker unset for retry.
import type { GitRemoteIdentity } from '../../../shared/git/remotes/git-remote-identity'
import { defaultProjectMemoryRoot } from '../../../shared/yard-memory/memory-fs'
import { botsRootFolder } from '../../bots/bot-home'
import { planForkOriginProjectIdentityMigration } from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'
import type {
  ForkOriginMigrationRunResult,
  ForkOriginMigrationStore,
  RuntimeForkOriginProjectIdentityMigrationOptions
} from './runtime-fork-origin-project-identity-migration-support'
import {
  defaultMigrateLocalMemory,
  defaultMigrateRemoteMemory,
  defaultProbe,
  defaultSyncBotHome,
  isForkUpstreamIdentityCandidate
} from './runtime-fork-origin-project-identity-migration-support'
import type { ForkOriginRepoIdentityPlan } from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'

export type {
  ForkOriginMigrationRunResult,
  ForkOriginMigrationStore,
  RuntimeForkOriginProjectIdentityMigrationOptions
} from './runtime-fork-origin-project-identity-migration-support'
export {
  isForkUpstreamIdentityCandidate,
  upstreamCanonicalKey
} from './runtime-fork-origin-project-identity-migration-support'

export class RuntimeForkOriginProjectIdentityMigration {
  private started = false

  constructor(
    private readonly getStore: () => ForkOriginMigrationStore | null,
    private readonly onChanged: () => void,
    private readonly options: RuntimeForkOriginProjectIdentityMigrationOptions = {}
  ) {}

  start(): void {
    if (this.started) {
      return
    }
    this.started = true
    void this.run().catch((error) => {
      this.logger().error('[fork-identity] startup migration failed; will retry next start', error)
    })
  }

  private logger() {
    return this.options.logger ?? console
  }

  private result(
    status: ForkOriginMigrationRunResult['status'],
    overrides: Partial<ForkOriginMigrationRunResult> = {}
  ): ForkOriginMigrationRunResult {
    return {
      status,
      migratedRepoIds: [],
      pendingRepoIds: [],
      markerSet: false,
      affectedBotIds: [],
      ...overrides
    }
  }

  async run(): Promise<ForkOriginMigrationRunResult> {
    const store = this.getStore()
    if (!store) {
      return this.result('no-store')
    }
    const settings = store.getSettings?.()
    if (settings?.forkOriginProjectIdentityMigrated === true) {
      return this.result('already-migrated', { markerSet: true })
    }
    const candidates = store.getRepos().filter(isForkUpstreamIdentityCandidate)
    if (candidates.length === 0) {
      return this.result('no-candidates', { markerSet: this.markMigrated(store) })
    }

    const probe = this.options.probe ?? defaultProbe
    const repoUpdates: ForkOriginRepoIdentityPlan[] = []
    const pendingRepoIds: string[] = []
    for (const repo of candidates) {
      const result = await probe(repo)
      if (result.status !== 'resolved') {
        pendingRepoIds.push(repo.id)
        this.logger().warn(
          `[fork-identity] origin probe did not resolve for repo ${repo.id} (${repo.path}): ${result.status}; will retry next start`
        )
        continue
      }
      const next: GitRemoteIdentity = result.identity
      const current = repo.gitRemoteIdentity
      if (!current || next.remoteName !== 'origin' || next.canonicalKey === current.canonicalKey) {
        this.logger().info(
          `[fork-identity] repo ${repo.id} keeps its project identity (probed ${next.remoteName}:${next.canonicalKey})`
        )
        continue
      }
      repoUpdates.push({ repoId: repo.id, identity: next })
    }

    if (repoUpdates.length === 0) {
      return this.result(pendingRepoIds.length > 0 ? 'pending' : 'no-updates', {
        pendingRepoIds,
        markerSet: pendingRepoIds.length === 0 ? this.markMigrated(store) : false
      })
    }

    const plan = planForkOriginProjectIdentityMigration(
      { repos: store.getRepos(), projects: store.getProjects?.() ?? [] },
      repoUpdates
    )
    const memoryHost = settings?.memoryHost?.trim() || null
    for (const migration of plan.memoryKeyMigrations) {
      try {
        const result = memoryHost
          ? await (this.options.migrateRemoteMemory ?? defaultMigrateRemoteMemory)(
              memoryHost,
              migration
            )
          : await (this.options.migrateLocalMemory ?? defaultMigrateLocalMemory)(
              migration,
              this.options.memoryRoot ?? defaultProjectMemoryRoot()
            )
        this.logger().info(
          `[fork-identity] memory key ${migration.fromKey} -> ${migration.toKey}: ${result.status}${
            result.conflicts.length > 0 ? ` (conflicts: ${result.conflicts.join(', ')})` : ''
          }${result.backupFolder ? ` (backup: ${result.backupFolder})` : ''}`
        )
      } catch (error) {
        this.logger().warn(
          `[fork-identity] memory key migration ${migration.fromKey} -> ${migration.toKey} on ${
            memoryHost ?? 'local'
          } failed; leaving state untouched for retry`,
          error
        )
        return this.result('failed', { pendingRepoIds })
      }
    }

    let outcome
    try {
      const apply = store.applyForkOriginProjectIdentityMigration?.bind(store)
      if (!apply) {
        throw new Error('profile store cannot apply the fork project identity migration')
      }
      outcome = apply(repoUpdates)
    } catch (error) {
      this.logger().warn(
        '[fork-identity] applying the state migration failed; will retry next start',
        error
      )
      return this.result('failed', { pendingRepoIds })
    }

    if (outcome.changed) {
      await this.syncBotHomes(store, outcome.affectedBotIds)
    }
    const markerSet = pendingRepoIds.length === 0 ? this.markMigrated(store) : false
    if (outcome.changed) {
      this.onChanged()
    }
    const migratedRepoIds = outcome.repoUpdates.map((update) => update.repoId)
    this.logger().info(
      `[fork-identity] migrated ${migratedRepoIds.length} repo(s); project remaps: ${outcome.projectRemaps
        .map((remap) => `${remap.fromProjectId} -> ${remap.toProjectId}`)
        .join(', ')}; marker ${markerSet ? 'set' : 'pending'}`
    )
    return this.result(pendingRepoIds.length > 0 ? 'partial' : 'migrated', {
      migratedRepoIds,
      pendingRepoIds,
      markerSet,
      affectedBotIds: outcome.affectedBotIds
    })
  }

  private async syncBotHomes(
    store: ForkOriginMigrationStore,
    botIds: readonly string[]
  ): Promise<void> {
    if (botIds.length === 0) {
      return
    }
    const bots = store.getBots?.() ?? []
    const botsRoot = this.options.botsRoot ?? botsRootFolder()
    const sync = this.options.syncBotHome ?? defaultSyncBotHome
    for (const botId of botIds) {
      const bot = bots.find((entry) => entry.id === botId)
      if (!bot) {
        continue
      }
      try {
        await sync(bot, botsRoot)
      } catch (error) {
        this.logger().warn(`[fork-identity] could not refresh bot.json mirror for ${bot.id}`, error)
      }
    }
  }

  private markMigrated(store: ForkOriginMigrationStore): boolean {
    try {
      if (!store.updateSettings) {
        return false
      }
      store.updateSettings({ forkOriginProjectIdentityMigrated: true })
      return true
    } catch (error) {
      this.logger().warn('[fork-identity] could not set the migration marker', error)
      return false
    }
  }
}
