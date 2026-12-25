import type { AgentModelCatalogSuccess } from '../../../native-chat/agent-model-catalog/agent-model-catalog-entry'
import { applyCodexConfiguredLaunchDefaults } from '../launch/codex-configured-launch-defaults'
import type { CodexModelCatalogListing } from './codex-structured-model-catalog'

export function codexProbeCatalogSuccess(input: {
  listing: CodexModelCatalogListing
  unavailable: AgentModelCatalogSuccess['unavailable']
  cwd?: string
  configMirrorIncomplete?: boolean
}): AgentModelCatalogSuccess {
  const { listing, unavailable, cwd, configMirrorIncomplete } = input
  return {
    models: cwd
      ? listing.models
      : applyCodexConfiguredLaunchDefaults(listing.models, {
          model: listing.configured?.model ?? null,
          effort: listing.configured?.effort ?? null,
          ...(listing.configured?.serviceTier
            ? { serviceTier: listing.configured.serviceTier }
            : {})
        }),
    complete: listing.complete !== false,
    ...(listing.canPersistVerification === false || configMirrorIncomplete
      ? { canPersistVerification: false }
      : {}),
    ...(cwd && listing.configured ? { configured: listing.configured } : {}),
    origin: 'probe',
    ...(unavailable ? { unavailable } : {})
  }
}
