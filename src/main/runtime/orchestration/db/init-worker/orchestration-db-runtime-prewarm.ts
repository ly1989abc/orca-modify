// Runtime-side wiring: starts off-main schema preparation, awaits it on startup paths, and opens
// the database with what the worker prepared so the synchronous open stays light.
import type { OrchestrationDb } from '../orchestration-db'
import { constructOrchestrationDb } from '../orchestration-db-class'
import { OrchestrationDbPrewarmClient } from './orchestration-db-prewarm'

export class RuntimeOrchestrationDbPrewarm {
  private readonly client = new OrchestrationDbPrewarmClient()

  constructor(
    private readonly filename: () => string,
    private readonly idle: () => boolean
  ) {}

  start(): void {
    const path = this.filename()
    if (this.idle() || path === ':memory:') {
      return
    }
    void this.client.prewarm(path).catch(() => {})
  }

  async awaitReady(): Promise<void> {
    const path = this.filename()
    if (this.idle() || path === ':memory:') {
      return
    }
    try {
      await this.client.prewarm(path)
    } catch (error) {
      console.warn('[orchestration] database prewarm failed', error)
    }
  }

  /** Consumes prepared schema state and stops any in-flight worker before a synchronous open. */
  open(): OrchestrationDb {
    const path = this.filename()
    const prepared = this.client.takePrepared(path)
    this.client.cancelInFlight()
    return constructOrchestrationDb(path, prepared ? { preinitialized: prepared } : undefined)
  }

  dispose(): void {
    this.client.dispose()
  }
}
