import type { AgentModelCatalogService } from './agent-model-catalog-service-contract'

/** Stale catalogs warm one at a time, following each listing until it settles. */
export function staggeredPrewarmRead(
  read: AgentModelCatalogService['read'],
  signal: AbortSignal
): { limit: number; read: (agent: string) => Promise<void> } {
  return {
    limit: 1,
    read: async (agent) => {
      for (;;) {
        const answer = await read({ agent, waitForListing: true })
        if (signal.aborted || answer.waitExpired || !answer.listingInProgress) {
          return
        }
      }
    }
  }
}
