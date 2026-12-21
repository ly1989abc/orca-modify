import { existsSync } from 'node:fs'
import Database from '../../../sqlite/sync-database'
import { SCHEMA_VERSION } from './contract-constants'
import { hardenOrchestrationDatabaseFiles } from './database-file-permissions'
import { backfillFederatedStubHomeRuns } from './federation/federated-stub-home-run-backfill'
import { migratePairedServerAccessFromAllowances } from './federation/paired-server-access-migration'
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
import { refreshOutstandingDeliveryTrigger } from './schema/migrate-v41'
import {
  ensurePostMigrationColumns,
  ensureRuntimeIndexesAndTriggers
} from './schema/ensure-runtime-schema-indexes'
import { installWorkerDockSchema } from './schema/worker-dock-schema'
import { installOrchestrationCacheRevisions } from './cache-revisions/orchestration-cache-revisions'
import { installUnreadWorkerReportDispatchesSchema } from './messages/unread-worker-report-dispatches-schema'
import { installOpenBotRequestsSchema } from './bot-requests/bot-request-open-index'
import type { OrchestrationDb } from './orchestration-db'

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

export const BUSY_TIMEOUT_SQL = 'PRAGMA busy_timeout = 5000;'
// First, so opening beside another connection's checkpoint waits rather than failing.
// auto_vacuum before WAL and any table so a new file returns free pages in bounded steps.
// Truncate WAL back to 8 MiB after checkpoint; temp_store=MEMORY avoids temp-dir failures (#38123).
// Keep hot B-tree pages resident (32 MiB); avoid mmap_size which conflicts with Windows quit-time
// file truncation (ERROR_USER_MAPPED_FILE) and POSIX external-connection truncation (SIGBUS).
export const INCREMENTAL_AUTO_VACUUM_SQL = 'PRAGMA auto_vacuum = INCREMENTAL;'
export const CONNECTION_PRAGMAS_SQL = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA journal_size_limit = 8388608;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -32768;
`
export const ANALYZE_PRAGMAS_SQL = `
  PRAGMA analysis_limit = 400;
  PRAGMA optimize = 0x10002;
`

export function hasPreparedSchema(
  db: Database.Database,
  prepared: OrchestrationDbPreparedSchema
): boolean {
  const userVersion = Number(db.pragma('user_version', { simple: true }))
  if (userVersion !== prepared.userVersion || userVersion < SCHEMA_VERSION) {
    return false
  }
  return Number(db.pragma('schema_version', { simple: true })) === prepared.schemaVersion
}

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
export function initializeOrchestrationDatabaseFileWithClass(
  OrchestrationDbClass: new (
    dbPath: (string & {}) | ':memory:',
    options?: OrchestrationDbOptions
  ) => OrchestrationDb,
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
    const host = Object.create(OrchestrationDbClass.prototype) as OrchestrationDb
    host.db = db
    if (!initializeOrchestrationPersistentSchema(host, shouldContinue)) {
      return { status: 'cancelled' }
    }
    db.exec(ANALYZE_PRAGMAS_SQL)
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
