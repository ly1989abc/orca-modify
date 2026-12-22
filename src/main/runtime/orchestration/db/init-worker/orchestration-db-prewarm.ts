// Prepares an existing orchestration database on a worker thread so the runtime's first synchronous
// open only attaches connection-local state. A failed or cancelled prewarm falls back to the full open.
import { access } from 'node:fs/promises'
import type { Worker } from 'node:worker_threads'
import { spawnWorkerThread } from '../../../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../../../worker-threads/worker-thread-entry-path'
import type { OrchestrationDbPreparedSchema } from '../orchestration-db'

const WORKER_ENTRY_FILENAME = 'orchestration-db-init-entry.js'
const PREWARM_TIMEOUT_MS = 30_000

export type PreparedOrchestrationDb = OrchestrationDbPreparedSchema & { path: string }

export type OrchestrationDbInitWorker = Pick<Worker, 'on' | 'off' | 'terminate' | 'unref'>

export type OrchestrationDbInitSpawn = (
  filename: string,
  cancel: SharedArrayBuffer
) => Promise<OrchestrationDbInitWorker | null>

type InitWorkerMessage = {
  status?: unknown
  schemaVersion?: unknown
  userVersion?: unknown
  error?: unknown
}

async function fileExists(filename: string): Promise<boolean> {
  try {
    await access(filename)
    return true
  } catch {
    return false
  }
}

async function spawnOrchestrationDbInitWorker(
  filename: string,
  cancel: SharedArrayBuffer
): Promise<OrchestrationDbInitWorker | null> {
  const entry = resolveWorkerThreadEntryPath(
    currentWorkerEntryLayout(__dirname),
    WORKER_ENTRY_FILENAME
  )
  if (!(await fileExists(entry))) {
    return null
  }
  return spawnWorkerThread(entry, {
    name: 'orca-orchestration-db-init',
    workerData: { filename, cancel }
  })
}

type PrewarmFlight = {
  readonly path: string
  readonly cancelBuffer: SharedArrayBuffer
  readonly cancel: Int32Array
  readonly promise: Promise<PreparedOrchestrationDb | null>
  worker: OrchestrationDbInitWorker | null
  cleanup: () => void
  settle: (value: PreparedOrchestrationDb | null) => void
}

export class OrchestrationDbPrewarmClient {
  private prepared: PreparedOrchestrationDb | null = null
  private inFlight: PrewarmFlight | null = null

  constructor(
    private readonly spawn: OrchestrationDbInitSpawn = spawnOrchestrationDbInitWorker,
    private readonly timeoutMs: number = PREWARM_TIMEOUT_MS
  ) {}

  /** Single-flight: concurrent callers share one worker and one promise. */
  prewarm(path: string): Promise<PreparedOrchestrationDb | null> {
    if (path === ':memory:') {
      return Promise.resolve(null)
    }
    if (this.prepared?.path === path) {
      return Promise.resolve(this.prepared)
    }
    if (this.inFlight?.path === path) {
      return this.inFlight.promise
    }
    this.cancelInFlight()
    const cancelBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
    const cancel = new Int32Array(cancelBuffer)
    let resolveFlight: (value: PreparedOrchestrationDb | null) => void = () => {}
    const promise = new Promise<PreparedOrchestrationDb | null>((resolve) => {
      resolveFlight = resolve
    })
    let settled = false
    const flight: PrewarmFlight = {
      path,
      cancelBuffer,
      cancel,
      promise,
      worker: null,
      cleanup: () => {},
      settle: (value) => {
        if (settled) {
          return
        }
        settled = true
        const current = this.inFlight === flight
        if (current) {
          this.inFlight = null
        }
        flight.cleanup()
        if (current && value !== null && value.path === flight.path) {
          this.prepared = value
        }
        resolveFlight(value)
      }
    }
    this.inFlight = flight
    void this.run(flight)
    return promise
  }

  /** Returns and consumes the prepared schema for this path, if one is ready. */
  takePrepared(path: string): PreparedOrchestrationDb | null {
    if (this.prepared?.path !== path) {
      return null
    }
    const prepared = this.prepared
    this.prepared = null
    return prepared
  }

  /** Stops an in-flight worker before a synchronous open takes over the file. */
  cancelInFlight(): void {
    const flight = this.inFlight
    if (!flight) {
      return
    }
    this.inFlight = null
    Atomics.store(flight.cancel, 0, 1)
    if (flight.worker) {
      void flight.worker.terminate().catch(() => {})
    }
    flight.settle(null)
  }

  dispose(): void {
    this.cancelInFlight()
    this.prepared = null
  }

  private async run(flight: PrewarmFlight): Promise<void> {
    if (!(await fileExists(flight.path))) {
      flight.settle(null)
      return
    }
    if (this.inFlight !== flight || Atomics.load(flight.cancel, 0) !== 0) {
      flight.settle(null)
      return
    }
    let worker: OrchestrationDbInitWorker | null
    try {
      worker = await this.spawn(flight.path, flight.cancelBuffer)
    } catch {
      worker = null
    }
    if (!worker) {
      flight.settle(null)
      return
    }
    flight.worker = worker
    if (this.inFlight !== flight || Atomics.load(flight.cancel, 0) !== 0) {
      void worker.terminate().catch(() => {})
      flight.settle(null)
      return
    }
    worker.unref()
    let timer: ReturnType<typeof setTimeout> | undefined
    const onMessage = (message: unknown): void => {
      const reply =
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker message fields are validated just below.
        typeof message === 'object' && message !== null ? (message as InitWorkerMessage) : {}
      if (
        reply.status === 'initialized' &&
        typeof reply.schemaVersion === 'number' &&
        typeof reply.userVersion === 'number'
      ) {
        flight.settle({
          path: flight.path,
          schemaVersion: reply.schemaVersion,
          userVersion: reply.userVersion
        })
        return
      }
      if (reply.status === 'failed') {
        console.warn('[orchestration] database prewarm failed', reply.error)
      }
      flight.settle(null)
    }
    const onError = (): void => flight.settle(null)
    const onExit = (): void => flight.settle(null)
    flight.cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      worker.off('message', onMessage)
      worker.off('error', onError)
      worker.off('exit', onExit)
    }
    timer = setTimeout(() => {
      void worker.terminate().catch(() => {})
      flight.settle(null)
    }, this.timeoutMs)
    timer.unref?.()
    worker.on('message', onMessage)
    worker.on('error', onError)
    worker.on('exit', onExit)
  }
}
