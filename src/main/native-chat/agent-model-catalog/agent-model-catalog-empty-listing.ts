import type { AgentModelCatalogSuccess } from './agent-model-catalog-entry'
import { AgentModelCatalogUnavailableError } from './agent-model-catalog-unavailable'

/** Empty listings are failures too, so their TTL/backoff stops repeated probes. */
export function emptyAgentModelCatalogListingError(
  agent: string,
  success: Pick<AgentModelCatalogSuccess, 'unavailable'>
): Error {
  return success.unavailable
    ? new AgentModelCatalogUnavailableError(success.unavailable)
    : new Error(`${agent} listed no models`)
}
