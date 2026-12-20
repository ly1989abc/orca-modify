import { existsSync } from 'node:fs'
import { CrewChanges } from '../crew/crew-changes'
import Database from '../../../sqlite/sync-database'
import { SqliteIdleShrinkTimer } from '../../../sqlite/row-cache/sqlite-idle-shrink-timer'
import { SCHEMA_VERSION } from './contract-constants'
import { attachOrchestrationDbMethods } from './attach-orchestration-db-methods'
import type { MailHandBack } from './messages/helper-mailbox-hand-back'
import { hardenOrchestrationDatabaseFiles } from './database-file-permissions'
import { backfillFederatedStubHomeRuns } from './federation/federated-stub-home-run-backfill'
import { migratePairedServerAccessFromAllowances } from './federation/paired-server-access-migration'
import type { OrchestrationDbMethods } from './orchestration-db-methods'
import {
  installRemovedWorkCapture,
  isRemovedWorkCaptureIntact
} from './reset/removed-orchestration-work-store'
import {
  createCoordinatorMailRoutingTrigger,
  createRunCoordinatorAddressTriggers,
  rememberCurrentRunCoordinatorHandles
} from './runs/run-coordinator-mail-routing'
import { createTables } from './schema/create-tables'
import { createPeerRunQueueTriggers } from './peer-runs/peer-run-queue-sql'
import { migrate } from './schema/migrate'
import { backfillStructuredWorkerOrcaSessionIds } from './schema/structured-worker-orca-session-backfill'
import { reconcileSettledWorkerDispatches } from './worker-dispatch/worker-dispatch-settlement'
import { installWorkerTerminalPriorOwnerIndex } from './worker-terminal/worker-terminal-prior-owner-index'
import { installWorkerTerminalReleaseAttempts } from './worker-terminal/worker-terminal-release-attempt'
import { installWorkerStatusNotice, type DispatchRowChange } from './worker-status-notice'
import { refreshOutstandingDeliveryTrigger } from './schema/migrate-v41'
import { revokeAgentSessionPublicationFences } from '../../agent-session/agent-session-publication-fence'
import {
  ensurePostMigrationColumns,
  ensureRuntimeIndexesAndTriggers
} from './schema/ensure-runtime-schema-indexes'
import { installWorkerDockSchema } from './schema/worker-dock-schema'
import { installOrchestrationCacheRevisions } from './cache-revisions/orchestration-cache-revisions'
import { installUnreadWorkerReportDispatchesSchema } from './messages/unread-worker-report-dispatches-schema'
import { installOpenBotRequestsSchema } from './bot-requests/bot-request-open-index'
import { WorkerDockSourcePresence } from './worker-dock-source-presence'

export type OrchestrationDbPreparedSchema = {
  schemaVersion: number
  userVersion: number
}

export type OrchestrationDbOptions = {
  /** A worker thread already ran the persistent schema setup for this file. */
  preinitialized?: OrchestrationDbPreparedSchema
}

export type OrchestrationDbInitOutcome =
  | { status: 'initialized'; schemaVersion: number; userVersion: number }
  | { status: 'cancelled' }
  | { status: 'absent' }

const BUSY_TIMEOUT_SQL = 'PRAGMA busy_timeout = 5000;'
// First, so opening beside another connection's checkpoint waits rather than failing.
// auto_vacuum before WAL and any table so a new file returns free pages in bounded steps.
// Truncate WAL back to 8 MiB after checkpoint; temp_store=MEMORY avoids temp-dir failures (#38123).
// Keep hot B-tree pages resident (32 MiB); avoid mmap_size which conflicts with Windows quit-time
// file truncation (ERROR_USER_MAPPED_FILE) and POSIX external-connection truncation (SIGBUS).
const INCREMENTAL_AUTO_VACUUM_SQL = 'PRAGMA auto_vacuum = INCREMENTAL;'
const CONNECTION_PRAGMAS_SQL = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA journal_size_limit = 8388608;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -32768;
`

function hasPreparedSchema(
  db: Database.Database,
  prepared: OrchestrationDbPreparedSchema
): boolean {
  const userVersion = Number(db.pragma('user_version', { simple: true }))
  if (userVersion !== prepared.userVersion || userVersion < SCHEMA_VERSION) {
    return false
  }
  return Number(db.pragma('schema_version', { simple: true })) === prepared.schemaVersion
}

class OrchestrationDbCore {
  readonly crewChanges = new CrewChanges()
  db: Database.Database
  // Keep the 32 MiB page cache warm across active read-heavy periods; shrink after 5m of write idleness.
  private readonly idleShrink = new SqliteIdleShrinkTimer(5 * 60_000)
  private readonly getShrinkableDb = (): Database.Database | null => (this.closed ? null : this.db)
  readonly workerDockSources: WorkerDockSourcePresence

  // Cache Dispatch emptiness to skip per-terminal queries on 16ms graph ticks for users without orchestration.
  hasAnyDispatchContextsCache: boolean | undefined
  // Armed auto-release pane keys, invalidated on any worker_terminal_resources write via TEMP triggers.
  armedAutoReleasePaneKeys: Set<string> | null = null
  localMutationCallerFingerprint: string | undefined
  // Restart recovery reads durable re-armed rows; only the post-transaction notification queue is in memory.
  pendingMailHandBacks: MailHandBack[] = []
  /** The runtime's wake for mail a settlement handed to a Run, called once the transaction ends. */
  mailHandBackListener: ((handBack: MailHandBack) => void) | undefined
  /** Told after a Run binds or changes its coordinator so pending gone reports and escalations redrive. */
  runCoordinatorBoundListener: ((runId: string) => void) | undefined
  /** Told which mailboxes mail was read from, after the consuming write commits. */
  mailReadListener: ((mailboxes: string[]) => void) | undefined
  /** Whether that listener wants reads now; false skips reading which mailboxes they came from. */
  mailReadWanted: () => boolean = () => true
  /** The runtime's auto-release timer, re-armed whenever a deadline moves. */
  workerTerminalAutoReleaseListener: (() => void) | undefined
  /** Told, with its id, of every change to what places or shows a Dispatch (see worker-status-notice),
   *  by any writer; bots' chats trees and Activity re-read on it. */
  workerStatusListener: ((dispatchId: string | null, change: DispatchRowChange) => void) | undefined
  /** Set by a crew-notified mutation while it runs, to learn which Dispatches it wrote. */
  crewDispatchNotice: ((dispatchId: string | null, change: DispatchRowChange) => void) | undefined
  /** Told of the creating chat session whenever one of its Dispatches or workers is written. */
  sessionWorkersListener: ((sessionId: string) => void) | undefined
  /** Told when a paired server's answer for these Dispatches' workers changed; no row was written. */
  federatedWorkersListener: ((dispatchIds: readonly string[]) => void) | undefined
  /** Told after a mutation receipt write commits so write-triggered WAL checkpointing can probe. */
  receiptWriteListener: (() => void) | undefined
  private closed = false
  private readonly closeListeners = new Set<() => void>()
  private changedDispatchIds: Set<string> | null = null
  private workerStatusNoticeSuppressedDepth = 0
  private workerProgressOnlyNoticeDepth = 0
  /** The user's auto-close switch; this runtime's choice also governs the remote workers it coordinates. */
  workerAutoReleaseEnabled: (() => boolean) | undefined
  /** PTYs whose pointers were released this session; title edges skip the release write for them. */
  readonly releasedPointerPtyIds = new Set<string>()
  /** In-memory listeners woken when `orchestration.brief` stamps `brief_fetched_at`. */
  readonly briefFetchedListeners = new Map<string, Set<(fetchedAt: string) => void>>()

  constructor(dbPath: (string & {}) | ':memory:', options?: OrchestrationDbOptions) {
    this.db = new Database(dbPath)
    this.db.exec(BUSY_TIMEOUT_SQL)
    const preinitialized =
      dbPath !== ':memory:' &&
      options?.preinitialized !== undefined &&
      hasPreparedSchema(this.db, options.preinitialized)
    if (preinitialized) {
      this.db.exec(CONNECTION_PRAGMAS_SQL)
    } else {
      this.db.exec(INCREMENTAL_AUTO_VACUUM_SQL)
      this.db.exec(CONNECTION_PRAGMAS_SQL)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: attached schema methods are installed before any DB instance is constructed.
      initializeOrchestrationPersistentSchema(this as unknown as OrchestrationDb)
    }
    this.workerDockSources = new WorkerDockSourcePresence(this.db)
    installWorkerStatusNotice(
      this.db,
      (dispatchId, change) => {
        this.idleShrink.schedule(this.getShrinkableDb)
        if (this.workerStatusNoticeSuppressedDepth > 0) {
          return
        }
        const effectiveChange: DispatchRowChange =
          change === 'written' && this.workerProgressOnlyNoticeDepth > 0 ? 'progress' : change
        if (dispatchId) {
          revokeAgentSessionPublicationFences([JSON.stringify(['worker', dispatchId])])
        }
        this.workerStatusListener?.(dispatchId, effectiveChange)
        this.crewDispatchNotice?.(dispatchId, effectiveChange)
        if (dispatchId) {
          this.noteWorkerChanged(dispatchId)
        }
      },
      () => {
        this.armedAutoReleasePaneKeys = null
      }
    )
    hardenOrchestrationDatabaseFiles(dbPath)
    this.idleShrink.schedule(this.getShrinkableDb)
  }

  /** Runs a write without firing worker-status triggers (used for heartbeat-only timestamp updates). */
  withoutWorkerStatusNotice<T>(operation: () => T): T {
    this.workerStatusNoticeSuppressedDepth += 1
    try {
      return operation()
    } finally {
      this.workerStatusNoticeSuppressedDepth -= 1
      if (!this.closed) {
        this.idleShrink.schedule(this.getShrinkableDb)
      }
    }
  }

  /** Runs a progress-note-only update so listeners refresh progress displays without fleet-wide rebuilds. */
  withProgressOnlyWorkerStatusNotice<T>(operation: () => T): T {
    this.workerProgressOnlyNoticeDepth += 1
    try {
      return operation()
    } finally {
      this.workerProgressOnlyNoticeDepth -= 1
    }
  }

  /** After the writes that fired it, so the read sees committed rows and never runs inside a trigger;
   *  one read per Dispatch per tick, one notice per session. */
  private noteWorkerChanged(dispatchId: string): void {
    if (!this.sessionWorkersListener) {
      return
    }
    if (this.changedDispatchIds) {
      this.changedDispatchIds.add(dispatchId)
      return
    }
    const changed = new Set([dispatchId])
    this.changedDispatchIds = changed
    queueMicrotask(() => {
      this.changedDispatchIds = null
      if (this.closed) {
        return
      }
      const db = this as unknown as OrchestrationDb
      const sessions = new Set<string>()
      for (const id of changed) {
        const sessionId = db.getDispatchContextById(id)?.creator_orca_session_id
        if (sessionId) {
          sessions.add(sessionId)
        }
      }
      for (const sessionId of sessions) {
        this.sessionWorkersListener?.(sessionId)
      }
    })
  }

  /** Runs once, just before the connection closes; returns its removal. */
  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  close(): void {
    this.closed = true
    this.idleShrink.clear()
    for (const listener of this.closeListeners) {
      listener()
    }
    this.closeListeners.clear()
    this.briefFetchedListeners.clear()
    this.armedAutoReleasePaneKeys = null
    this.db.close()
  }
}

export type OrchestrationDb = OrchestrationDbCore & OrchestrationDbMethods

/** Only the connection: what read queries need, so a reader thread's read-only one runs them too. */
export type OrchestrationDbConnection = Pick<OrchestrationDb, 'db'>

attachOrchestrationDbMethods(OrchestrationDbCore)

// Prototype installation supplies the methods modeled by this construct type.
export const OrchestrationDb = OrchestrationDbCore as new (
  dbPath: (string & {}) | ':memory:',
  options?: OrchestrationDbOptions
) => OrchestrationDb

/** Persistent schema setup shared by main's constructor and the off-main initializer. */
export function initializeOrchestrationPersistentSchema(
  host: OrchestrationDb,
  shouldContinue: () => boolean = () => true
): boolean {
  const { db } = host
  let removedWorkCaptureWasIntact = false
  const steps: (() => void)[] = [
    () => createTables.call(host),
    // Read before migrate, which drops the capture triggers it may need to rebuild around.
    () => {
      removedWorkCaptureWasIntact = isRemovedWorkCaptureIntact(db)
    },
    () => migrate.call(host),
    () => migratePairedServerAccessFromAllowances(db),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: attached schema methods are installed before any DB instance is constructed.
    () => installWorkerDockSchema.call(host as unknown as OrchestrationDb),
    () => refreshOutstandingDeliveryTrigger(db),
    () => installWorkerTerminalPriorOwnerIndex(host),
    () => installWorkerTerminalReleaseAttempts(host),
    () => ensurePostMigrationColumns(db),
    () => createRunCoordinatorAddressTriggers(db),
    () => createPeerRunQueueTriggers(db),
    () => backfillFederatedStubHomeRuns(db),
    // After every open step that creates Runs, before any step that deletes work.
    () => installRemovedWorkCapture(db, removedWorkCaptureWasIntact),
    () => backfillStructuredWorkerOrcaSessionIds(db),
    () => ensureRuntimeIndexesAndTriggers(db),
    () => installUnreadWorkerReportDispatchesSchema(db),
    () => installOpenBotRequestsSchema(db),
    () => reconcileSettledWorkerDispatches(db),
    () => createCoordinatorMailRoutingTrigger.call(host),
    () => rememberCurrentRunCoordinatorHandles.call(host),
    () => installOrchestrationCacheRevisions(db)
  ]
  for (const step of steps) {
    if (!shouldContinue()) {
      return false
    }
    step()
  }
  return true
}

/** Runs on a worker thread: prepares an existing database file without touching main's event loop. */
export function initializeOrchestrationDatabaseFile(
  filename: string,
  options?: { shouldContinue?: () => boolean }
): OrchestrationDbInitOutcome {
  if (!existsSync(filename)) {
    return { status: 'absent' }
  }
  const shouldContinue = options?.shouldContinue ?? (() => true)
  if (!shouldContinue()) {
    return { status: 'cancelled' }
  }
  const db = new Database(filename)
  try {
    db.exec(BUSY_TIMEOUT_SQL)
    if (!shouldContinue()) {
      return { status: 'cancelled' }
    }
    db.exec(INCREMENTAL_AUTO_VACUUM_SQL)
    db.exec(CONNECTION_PRAGMAS_SQL)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: schema setup only reads db and prototype-attached methods.
    const host = Object.create(OrchestrationDb.prototype) as OrchestrationDb
    host.db = db
    if (!initializeOrchestrationPersistentSchema(host, shouldContinue)) {
      return { status: 'cancelled' }
    }
    hardenOrchestrationDatabaseFiles(filename)
    return {
      status: 'initialized',
      schemaVersion: Number(db.pragma('schema_version', { simple: true })),
      userVersion: Number(db.pragma('user_version', { simple: true }))
    }
  } finally {
    db.close()
  }
}
