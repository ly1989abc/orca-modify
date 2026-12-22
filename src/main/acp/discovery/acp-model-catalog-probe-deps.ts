import type { AgentCliVersionReader } from '../../agent-launch/preflight/agent-cli-version-probe'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { ProviderAcquisitionConnection } from '../../provider-process/provider-acquisition-starts'
import type { AcpAgentConnectionOptions } from '../process/acp-agent-connection'
import type { AcpLaunchInvocationDeps } from '../launch/acp-launch-invocation'
import type {
  AgentModelCatalogListingLaunch,
  AgentModelCatalogRunnerOptions
} from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import type {
  AcpModelCatalogConnection,
  AcpModelCatalogSessionConnection
} from './acp-listing-session-models'

export type AcpListingConnect<C> = (
  launch: ProviderProcessLaunch,
  options: AcpAgentConnectionOptions
) => C & ProviderAcquisitionConnection

export type AcpModelCatalogProbeDeps = AcpLaunchInvocationDeps & {
  resolveSavedEnvironment?: () => Promise<Record<string, string>>
  probeVersion?: AgentCliVersionReader
  connect?: AcpListingConnect<AcpModelCatalogConnection>
  connectSession?: AcpListingConnect<AcpModelCatalogSessionConnection>
  runListing?: (
    launch: AgentModelCatalogListingLaunch,
    options: AgentModelCatalogRunnerOptions
  ) => Promise<string>
  discardExitWaitMs?: number
  /** Test seam for the listing/version timeout; production uses the shared probe timeout. */
  probeTimeoutMs?: number
}
