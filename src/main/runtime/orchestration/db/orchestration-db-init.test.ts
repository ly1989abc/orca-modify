import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import SyncDatabase from '../../../sqlite/sync-database'
import { OrchestrationDb, initializeOrchestrationDatabaseFile } from './orchestration-db'
import {
  OrchestrationDbPrewarmClient,
  type OrchestrationDbInitWorker
} from './init-worker/orchestration-db-prewarm'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function tempDatabase(): string {
  const directory = mkdtempSync(join(tmpdir(), 'orca-orchestration-init-'))
  directories.push(directory)
  return join(directory, 'orchestration.db')
}

function readSchemaVersion(filename: string): number {
  const db = new SyncDatabase(filename)
  try {
    return Number(db.pragma('schema_version', { simple: true }))
  } finally {
    db.close()
  }
}

function initialized(outcome: ReturnType<typeof initializeOrchestrationDatabaseFile>): {
  schemaVersion: number
  userVersion: number
} {
  if (outcome.status !== 'initialized') {
    throw new Error(`expected initialized, got ${outcome.status}`)
  }
  return outcome
}

class FakeInitWorker extends EventEmitter {
  terminated = vi.fn(async () => 0)
  unref = vi.fn()
  terminate = this.terminated
}

function asInitWorker(worker: FakeInitWorker): OrchestrationDbInitWorker {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test worker exposes the listener/terminate surface the client uses.
  return worker as unknown as OrchestrationDbInitWorker
}

it('opens a preinitialized database without rebuilding persistent schema, keeping temp triggers and writes', () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  const prepared = initialized(initializeOrchestrationDatabaseFile(filename))
  const before = readSchemaVersion(filename)

  const db = new OrchestrationDb(filename, { preinitialized: prepared })
  try {
    const tempNotices = db.db
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_temp_master WHERE type = 'trigger' AND name LIKE 'orca_%_notice'"
      )
      .get()
    expect(Number(tempNotices?.n)).toBeGreaterThan(0)
    expect(Number(db.db.pragma('auto_vacuum', { simple: true }))).toBe(2)
    expect(String(db.db.pragma('journal_mode', { simple: true }))).toBe('wal')
    expect(
      db.runCoordinatorMail.rememberRunCoordinatorHandle('run-preinitialized', 'handle-1')
    ).toBe(true)
  } finally {
    db.close()
  }
  expect(readSchemaVersion(filename)).toBe(before)

  // A full open rebuilds the persistent triggers; without the fast path the assertion above fails.
  const full = new OrchestrationDb(filename)
  full.close()
  expect(readSchemaVersion(filename)).toBeGreaterThan(before)
})

it('falls back to full initialization when the prepared schema version does not match the file', () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  const prepared = initialized(initializeOrchestrationDatabaseFile(filename))
  const before = readSchemaVersion(filename)

  const db = new OrchestrationDb(filename, {
    preinitialized: { schemaVersion: prepared.schemaVersion + 1, userVersion: prepared.userVersion }
  })
  db.close()
  expect(readSchemaVersion(filename)).toBeGreaterThan(before)
})

it('cancels between initialization steps and leaves the file recoverable', () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')

  expect(initializeOrchestrationDatabaseFile(filename, { shouldContinue: () => false })).toEqual({
    status: 'cancelled'
  })
  expect(readSchemaVersion(filename)).toBe(0)

  let checks = 0
  expect(
    initializeOrchestrationDatabaseFile(filename, { shouldContinue: () => ++checks <= 2 })
  ).toEqual({ status: 'cancelled' })

  const prepared = initialized(initializeOrchestrationDatabaseFile(filename))
  const db = new OrchestrationDb(filename, { preinitialized: prepared })
  try {
    expect(Number(db.db.pragma('user_version', { simple: true }))).toBeGreaterThanOrEqual(56)
  } finally {
    db.close()
  }
})

it('does not create a missing database file when initializing', () => {
  const filename = tempDatabase()
  expect(initializeOrchestrationDatabaseFile(filename)).toEqual({ status: 'absent' })
  expect(existsSync(filename)).toBe(false)
})

it('shares one prewarm attempt across concurrent callers and exposes one prepared handle', async () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  const workers: FakeInitWorker[] = []
  const spawn = vi.fn(async () => {
    const worker = new FakeInitWorker()
    workers.push(worker)
    return asInitWorker(worker)
  })
  const prewarm = new OrchestrationDbPrewarmClient(spawn)

  const first = prewarm.prewarm(filename)
  const second = prewarm.prewarm(filename)
  expect(first).toBe(second)
  expect(spawn).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  expect(spawn).toHaveBeenCalledTimes(1)

  workers[0]?.emit('message', {
    status: 'initialized',
    schemaVersion: 12,
    userVersion: 56
  })
  await expect(first).resolves.toEqual({ path: filename, schemaVersion: 12, userVersion: 56 })
  expect(prewarm.takePrepared(filename)).toEqual({
    path: filename,
    schemaVersion: 12,
    userVersion: 56
  })
  expect(prewarm.takePrepared(filename)).toBeNull()
})

it('treats spawn errors, worker errors and early exits as unavailable and keeps retrying', async () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  const workers: FakeInitWorker[] = []
  const spawn = vi.fn(async () => {
    if (workers.length < 1) {
      workers.push(new FakeInitWorker())
      throw new Error('spawn failed')
    }
    const worker = new FakeInitWorker()
    workers.push(worker)
    return asInitWorker(worker)
  })
  const prewarm = new OrchestrationDbPrewarmClient(spawn)

  await expect(prewarm.prewarm(filename)).resolves.toBeNull()

  const errored = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(2))
  workers[1]?.emit('error', new Error('crash'))
  await expect(errored).resolves.toBeNull()

  const exited = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(3))
  workers[2]?.emit('exit', 1)
  await expect(exited).resolves.toBeNull()

  const retried = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(4))
  workers[3]?.emit('message', { status: 'initialized', schemaVersion: 15, userVersion: 56 })
  await expect(retried).resolves.toEqual({ path: filename, schemaVersion: 15, userVersion: 56 })
  expect(spawn).toHaveBeenCalledTimes(4)
})

it('retries prewarm after a failed attempt and reports no prepared state', async () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  const workers: FakeInitWorker[] = []
  const spawn = vi.fn(async () => {
    const worker = new FakeInitWorker()
    workers.push(worker)
    return asInitWorker(worker)
  })
  const prewarm = new OrchestrationDbPrewarmClient(spawn)

  const failed = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  workers[0]?.emit('message', { status: 'failed', error: 'disk full' })
  await expect(failed).resolves.toBeNull()
  expect(prewarm.takePrepared(filename)).toBeNull()

  const retried = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(2))
  workers[1]?.emit('message', { status: 'initialized', schemaVersion: 13, userVersion: 56 })
  await expect(retried).resolves.toEqual({ path: filename, schemaVersion: 13, userVersion: 56 })
})

it('cancels an in-flight prewarm before a synchronous open and ignores its late result', async () => {
  const filename = tempDatabase()
  writeFileSync(filename, '')
  let cancelBuffer: SharedArrayBuffer | undefined
  const workers: FakeInitWorker[] = []
  const spawn = vi.fn(async (_filename: string, cancel: SharedArrayBuffer) => {
    cancelBuffer = cancel
    const worker = new FakeInitWorker()
    workers.push(worker)
    return asInitWorker(worker)
  })
  const prewarm = new OrchestrationDbPrewarmClient(spawn)

  const pending = prewarm.prewarm(filename)
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  prewarm.cancelInFlight()
  expect(Atomics.load(new Int32Array(cancelBuffer!), 0)).toBe(1)
  expect(workers[0]?.terminated).toHaveBeenCalled()
  await expect(pending).resolves.toBeNull()

  workers[0]?.emit('message', { status: 'initialized', schemaVersion: 14, userVersion: 56 })
  expect(prewarm.takePrepared(filename)).toBeNull()
})

it('skips prewarm without spawning for in-memory or missing databases', async () => {
  const filename = join(tempDatabase(), 'missing.db')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  const spawn = vi.fn(async () => new FakeInitWorker() as unknown as OrchestrationDbInitWorker)
  const prewarm = new OrchestrationDbPrewarmClient(spawn)

  await expect(prewarm.prewarm(':memory:')).resolves.toBeNull()
  await expect(prewarm.prewarm(filename)).resolves.toBeNull()
  expect(spawn).not.toHaveBeenCalled()
})
