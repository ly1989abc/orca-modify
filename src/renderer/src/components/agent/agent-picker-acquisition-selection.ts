import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  resetAgentPickerJob,
  updateAgentPickerCatalog,
  type AgentPickerCatalogJob
} from './agent-picker-catalog-jobs'
import type {
  AgentPickerAcquisitionObserver as Observer,
  AgentPickerAcquisitionReads as Reads
} from './agent-picker-inventory-source'

type ReadKind = 'catalog' | 'refresh' | 'support'

type YardCatalogRead = (
  entry: AgentPickerEntry,
  waitForListing: boolean,
  signal: AbortSignal,
  relist?: boolean,
  selectedModel?: string,
  savedOnly?: boolean
) => Promise<AgentPickerEntry['catalog'] | undefined>

type YardAcquisitionBase = {
  readonly observers: Set<Observer>
  entries: AgentPickerEntry[]
  retry(agent: string, relist?: boolean): void
}

type YardAcquisitionInternals = {
  jobs: AgentPickerCatalogJob[]
  queued: { catalog: Set<number>; refresh: Set<number> }
  publish(): void
  admit(kind: ReadKind): void
}

type SelectableAcquisition = { select?(agent: string): void }
type YardAcquisition = YardAcquisitionBase & SelectableAcquisition

let acquisitions: ReadonlyMap<string, YardAcquisition> | undefined

function acquisitionInternals(
  host: YardAcquisitionBase
): YardAcquisitionBase & YardAcquisitionInternals {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the upstream acquisition instance carries these private runtime fields.
  return host as unknown as YardAcquisitionBase & YardAcquisitionInternals
}

/** Wraps the upstream acquisition with Yard's selected-agent demand and saved-only reads. */
export function createAgentPickerAcquisition<T extends YardAcquisitionBase>(
  key: string,
  entries: AgentPickerEntry[],
  reads: Reads,
  Base: new (key: string, initial: AgentPickerEntry[], reads: Reads) => T,
  pending: ReadonlyMap<string, YardAcquisition>
): T {
  acquisitions = pending
  const full = new Set<number>()
  let instance: T
  const catalog: YardCatalogRead = reads.catalog
  const wrappedReads: Reads = {
    ...reads,
    catalog: (entry, waitForListing, signal, relist, selectedModel) => {
      const index = instance.entries.indexOf(entry)
      const listing =
        relist === true ||
        full.has(index) ||
        [...instance.observers].some((observer) => observer.selected() === entry.agent)
      if (listing) {
        full.add(index)
      }
      return catalog(entry, waitForListing, signal, relist, selectedModel, !listing)
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Base is the concrete upstream constructor passed by the seam, whose instances have the same shape as T.
  class YardAgentPickerAcquisition extends (Base as new (
    key: string,
    initial: AgentPickerEntry[],
    reads: Reads
  ) => YardAcquisitionBase) {
    retry(agent: string, relist = false) {
      if (this.observers.size) {
        const host = acquisitionInternals(this)
        host.jobs.forEach((job, index) => {
          if (host.entries[job.index]?.agent === agent) {
            full.add(index)
          }
        })
      }
      super.retry(agent, relist)
    }

    select(agent: string) {
      if (!this.observers.size) {
        return
      }
      const host = acquisitionInternals(this)
      let changed = false
      host.jobs.forEach((job, index) => {
        const view = host.entries[job.index]
        if (view?.agent !== agent) {
          return
        }
        if (!full.has(index) || view.catalogRead === 'failed') {
          full.add(index)
          changed = true
        }
      })
      if (!changed) {
        return
      }
      host.jobs.forEach((job, index) => {
        if (host.entries[job.index]?.agent !== agent) {
          return
        }
        host.jobs[index] = resetAgentPickerJob(job)
        host.queued.refresh.delete(index)
        host.queued.catalog.add(index)
        host.entries = updateAgentPickerCatalog(host.entries, job, { catalogRead: 'pending' })
      })
      host.publish()
      host.admit('catalog')
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Base constructs T; the subclass only adds the select method.
  instance = new YardAgentPickerAcquisition(key, entries, wrappedReads) as unknown as T
  return instance
}

export function selectAgentPickerCatalog(key: string, agent: string) {
  acquisitions?.get(key)?.select?.(agent)
}
