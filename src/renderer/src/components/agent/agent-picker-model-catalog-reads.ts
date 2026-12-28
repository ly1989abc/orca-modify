import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import { usesModelSpecificAcpEfforts } from '../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import { hostReadsSavedModelCatalogsOnly } from '../../../../shared/agent-session/options/model-catalog/host-model-catalog-snapshot-rules'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { readModelMenuCatalog } from '@/runtime/native-chat/model-catalogs/model-menu-catalog-read'
import { agentPickerListsCliModels } from './agent-launch-picker-cli-model-catalog'
import { agentPickerModelCatalogReads as readBaseCatalogReads } from './agent-launch-picker-host-reads'

type CatalogReadsInput = Parameters<typeof readBaseCatalogReads>[0]

/** Adds Yard's saved-only reads on top of the upstream picker catalog reads. */
export function agentPickerModelCatalogReads(input: CatalogReadsInput) {
  const base = readBaseCatalogReads(input)
  if (!hostReadsSavedModelCatalogsOnly(input.hostCapabilities)) {
    return base
  }
  const { target, cliDiscoveryRuntime } = input
  return {
    ...base,
    catalog: async (
      entry: AgentPickerEntry,
      waitForListing: boolean,
      signal: AbortSignal,
      relist = false,
      selectedModel?: string,
      savedOnly = false
    ): Promise<AgentPickerEntry['catalog'] | undefined> => {
      if (!savedOnly || !target || (cliDiscoveryRuntime && agentPickerListsCliModels(entry))) {
        return base.catalog(entry, waitForListing, signal, relist, selectedModel)
      }
      // Saved-only reads never relist or wait, so they skip refresh tracking.
      if (entry.agent === 'antigravity') {
        return callStructuredAgentSession<AgentSessionModelCatalogResult>(
          target,
          'agentSession.modelCatalog',
          {
            ...(input.worktree ? { worktree: input.worktree } : {}),
            agent: entry.agent,
            ...(waitForListing ? { waitForListing } : {}),
            savedOnly: true
          }
        )
      }
      return readModelMenuCatalog(
        {
          ...input,
          target,
          agent: entry.agent,
          ...(base.canDiscoverEfforts && selectedModel && usesModelSpecificAcpEfforts(entry.agent)
            ? { selectedModel }
            : {}),
          savedOnly: true
        },
        waitForListing,
        signal
      )
    }
  }
}
