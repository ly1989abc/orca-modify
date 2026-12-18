// Moves fork repos keyed by their `upstream` remote onto their origin identity, re-keys the
// project catalog/bots that referenced the old id, and moves the shared memory folder. Runs once
// in the background after a window attaches; probe failures keep the marker unset for retry.
import { defaultProjectMemoryRoot } from '../../../shared/yard-memory/memory-fs'
import { botsRootFolder } from '../../bots/bot-home'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import {
  planForkOriginProjectIdentityMigration,
  type ForkOriginProjectIdentityDiscoveryState,
  type ForkOriginProjectIdentityMigrationOutcome,
  type ForkOriginRepoIdentityPlan
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'
import { assessForkOriginMigrationRepos } from './runtime-fork-origin-project-identity-migration-assessment'
import type {
  ForkOriginMigrationRunResult,
  ForkOriginMigrationStore,
  RuntimeForkOriginProjectIdentityMigrationOptions
} from './runtime-fork-origin-project-identity-migration-support'
import {
  defaultMigrateLocalMemory,
  defaultMigrateRemoteMemory,
  defaultProbe,
  defaultSyncBotHome
} from './runtime-fork-origin-project-identity-migration-support'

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
      warnings: [],
      ...overrides
    }
  }

  private profileState(store: ForkOriginMigrationStore): ForkOriginProjectIdentityDiscoveryState {
    return (
      store.getForkOriginProjectIdentityMigrationState?.() ?? {
        repos: store.getRepos(),
        projects: store.getProjects?.() ?? [],
        projectHostSetups: store.getProjectHostSetups?.() ?? []
      }
    )
  }

  async run(): Promise<ForkOriginMigrationRunResult> {
    const store = this.getStore()
    if (!store) {
      return this.result('no-store')
    }
    let settings = store.getSettings?.() ?? {}
    if (settings.forkOriginProjectIdentityMigrated === true) {
      return this.result('already-migrated', { markerSet: true })
    }
    const memoryHost = settings.memoryHost?.trim() || null
    const memoryRoot = this.options.memoryRoot ?? defaultProjectMemoryRoot()

    if (settings.forkOriginProjectIdentityBotMirrorSyncPending === true) {
      const bots = store.getBots?.() ?? []
      const failed = await this.syncBotHomes(
        store,
        bots.map((bot) => bot.id)
      )
      if (failed.length > 0) {
        this.logger().warn(
          `[fork-identity] pending bot.json mirror refresh still failing for ${failed.join(', ')}; will retry next start`
        )
        return this.result('failed', { affectedBotIds: failed })
      }
      this.setPendingMirrorFlag(store, false)
      settings = { ...settings, forkOriginProjectIdentityBotMirrorSyncPending: false }
    }

    const state = this.profileState(store)
    const assessments = assessForkOriginMigrationRepos(state, { memoryHost, memoryRoot })
    const candidates = assessments.filter((assessment) => assessment.candidate)
    if (candidates.length === 0) {
      return this.result('no-candidates', { markerSet: this.markMigrated(store) })
    }

    const repoUpdates: ForkOriginRepoIdentityPlan[] = []
    const pendingRepoIds: string[] = []
    const settledNoOriginRepoIds = new Set<string>()
    for (const assessment of candidates) {
      const { repo } = assessment
      if (!assessment.probeNeeded) {
        if (assessment.knownOriginIdentity) {
          repoUpdates.push({ repoId: repo.id, identity: assessment.knownOriginIdentity })
        }
        continue
      }
      let probe: GitRemoteIdentityProbe
      try {
        probe = this.options.probe
          ? await this.options.probe(repo)
          : await defaultProbe(store, repo)
      } catch (error) {
        this.logger().warn(`[fork-identity] origin probe threw for repo ${repo.id}`, error)
        pendingRepoIds.push(repo.id)
        continue
      }
      if (probe.status !== 'resolved') {
        pendingRepoIds.push(repo.id)
        this.logger().warn(
          `[fork-identity] origin probe did not resolve for repo ${repo.id} (${repo.path}): ${probe.status}; will retry next start`
        )
        continue
      }
      if (probe.identity.remoteName !== 'origin') {
        settledNoOriginRepoIds.add(repo.id)
        this.logger().info(
          `[fork-identity] repo ${repo.id} has no origin remote (probed ${probe.identity.remoteName}); keeping its upstream identity`
        )
        continue
      }
      repoUpdates.push({ repoId: repo.id, identity: probe.identity })
    }

    if (repoUpdates.length === 0) {
      if (pendingRepoIds.length > 0) {
        return this.result('pending', { pendingRepoIds })
      }
      return this.result('no-updates', { markerSet: this.markMigrated(store) })
    }

    const plan = planForkOriginProjectIdentityMigration(this.profileState(store), repoUpdates)
    for (const migration of plan.memoryKeyMigrations) {
      try {
        const result = memoryHost
          ? await (this.options.migrateRemoteMemory ?? defaultMigrateRemoteMemory)(
              memoryHost,
              migration
            )
          : await (this.options.migrateLocalMemory ?? defaultMigrateLocalMemory)(
              migration,
              memoryRoot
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

    let outcome: ForkOriginProjectIdentityMigrationOutcome
    try {
      const apply = store.applyForkOriginProjectIdentityMigration?.bind(store)
      if (!apply) {
        throw new Error('profile store cannot apply the fork project identity migration')
      }
      outcome = apply(plan)
    } catch (error) {
      this.logger().warn(
        '[fork-identity] applying the state migration failed; will retry next start',
        error
      )
      return this.result('failed', { pendingRepoIds })
    }
    const warnings = [...outcome.warnings]
    for (const warning of warnings) {
      this.logger().warn(`[fork-identity] ${warning}`)
    }

    if (outcome.changed) {
      const failedBotIds = await this.syncBotHomes(store, outcome.affectedBotIds)
      if (failedBotIds.length > 0) {
        this.setPendingMirrorFlag(store, true)
        this.logger().warn(
          `[fork-identity] state migrated but bot.json mirror refresh failed for ${failedBotIds.join(', ')}; marker left unset for retry`
        )
        this.onChanged()
        return this.result('failed', {
          pendingRepoIds,
          affectedBotIds: outcome.affectedBotIds,
          warnings
        })
      }
    }

    const remainingCandidates = assessForkOriginMigrationRepos(this.profileState(store), {
      memoryHost,
      memoryRoot
    })
      .filter((assessment) => !settledNoOriginRepoIds.has(assessment.repo.id))
      .filter((assessment) => assessment.candidate)
      .map((assessment) => assessment.repo.id)
    const allPendingRepoIds = [...new Set([...pendingRepoIds, ...remainingCandidates])]
    if (pendingRepoIds.length === 0 && remainingCandidates.length > 0) {
      warnings.push(
        `fork origin state still needs migration for repo(s) ${remainingCandidates.join(', ')}; marker left unset`
      )
      this.logger().warn(`[fork-identity] ${warnings.at(-1)}`)
    }
    const markerSet = allPendingRepoIds.length === 0 ? this.markMigrated(store) : false
    if (outcome.changed) {
      this.onChanged()
    }
    const migratedRepoIds = outcome.repoUpdates.map((update) => update.repoId)
    this.logger().info(
      `[fork-identity] migrated ${migratedRepoIds.length} repo(s); project remaps: ${outcome.projectRemaps
        .map((remap) => `${remap.fromProjectId} -> ${remap.toProjectId}`)
        .join(', ')}; marker ${markerSet ? 'set' : 'pending'}`
    )
    return this.result(
      allPendingRepoIds.length === 0
        ? 'migrated'
        : pendingRepoIds.length > 0
          ? 'partial'
          : 'pending',
      {
        migratedRepoIds,
        pendingRepoIds: allPendingRepoIds,
        markerSet,
        affectedBotIds: outcome.affectedBotIds,
        warnings
      }
    )
  }

  private async syncBotHomes(
    store: ForkOriginMigrationStore,
    botIds: readonly string[]
  ): Promise<string[]> {
    if (botIds.length === 0) {
      return []
    }
    const bots = store.getBots?.() ?? []
    const botsRoot = this.options.botsRoot ?? botsRootFolder()
    const sync = this.options.syncBotHome ?? defaultSyncBotHome
    const failed: string[] = []
    for (const botId of botIds) {
      const bot = bots.find((entry) => entry.id === botId)
      if (!bot) {
        continue
      }
      try {
        await sync(bot, botsRoot)
      } catch (error) {
        failed.push(bot.id)
        this.logger().warn(`[fork-identity] could not refresh bot.json mirror for ${bot.id}`, error)
      }
    }
    return failed
  }

  private setPendingMirrorFlag(store: ForkOriginMigrationStore, pending: boolean): boolean {
    try {
      if (!store.updateSettings) {
        return false
      }
      store.updateSettings({ forkOriginProjectIdentityBotMirrorSyncPending: pending })
      return true
    } catch (error) {
      this.logger().warn('[fork-identity] could not update the bot mirror pending flag', error)
      return false
    }
  }

  private markMigrated(store: ForkOriginMigrationStore): boolean {
    try {
      if (!store.updateSettings) {
        return false
      }
      store.updateSettings({
        forkOriginProjectIdentityMigrated: true,
        forkOriginProjectIdentityBotMirrorSyncPending: false
      })
      return true
    } catch (error) {
      this.logger().warn('[fork-identity] could not set the migration marker', error)
      return false
    }
  }
}
