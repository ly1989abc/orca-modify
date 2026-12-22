import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentPickerCatalogJob } from './agent-picker-catalog-jobs'

export type ReadKind = 'catalog' | 'refresh' | 'support'

export type AgentPickerAcquisitionActionsHost = {
  observers: ReadonlySet<unknown>
  jobs: AgentPickerCatalogJob[]
  entries: AgentPickerEntry[]
  full: Set<number>
  requeueCatalogs(
    matches: (view: AgentPickerEntry) => boolean,
    mode?: 'relist' | 'invalidate' | 'demand'
  ): void
  publish(): void
  admit(kind: ReadKind): void
}

/** Re-reads an agent's models while the picker stays open, as reopening it would; with
 *  `relist`, the host lists them again first. */
export function retryAgentPickerWork(
  host: AgentPickerAcquisitionActionsHost,
  agent: string,
  relist: boolean
): void {
  if (host.observers.size) {
    host.jobs.forEach((job, index) => {
      if (host.entries[job.index]?.agent === agent) {
        host.full.add(index)
      }
    })
    host.requeueCatalogs((view) => view.agent === agent, relist ? 'relist' : undefined)
    host.publish()
    host.admit('catalog')
  }
}

/** The selected agent may start a listing; other agents stay saved-only until selected. */
export function selectAgentPickerWork(
  host: AgentPickerAcquisitionActionsHost,
  agent: string
): void {
  if (!host.observers.size) {
    return
  }
  let changed = false
  host.jobs.forEach((job, index) => {
    const view = host.entries[job.index]
    if (view?.agent !== agent) {
      return
    }
    if (!host.full.has(index) || view.catalogRead === 'failed') {
      host.full.add(index)
      changed = true
    }
  })
  if (!changed) {
    return
  }
  host.requeueCatalogs((view) => view.agent === agent, 'demand')
  host.publish()
  host.admit('catalog')
}
