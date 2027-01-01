// Fork-only host bindings for item 198/197: project-scoped Claude identity and worker model fallback.
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { resolveReuseProjectChatCwd } from '#shared/settings/reuse-project-chat-cwd-settings'
import { structuredSessionProjectDirectory } from '../launch/structured-session-project-directory'
import { resolveStructuredWorkerIdentityForRoot } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { routerStateUrlForGateway } from '../../../router-gateway/router-failover-proxy'
import { effectiveRouterGatewayUrl } from '../../../router-gateway/router-health'
import { workerFallbackLaunchForLaunch } from '../../../router-gateway/worker-model-fallback'

export type WorkerLaunchBindingsContext = {
  requireStore: () => RuntimeStore
  getExistingOrchestrationDb: () => OrchestrationDb | null
}

export function resolveSessionProjectDirectoryForHost(
  context: WorkerLaunchBindingsContext
): (record: Pick<AgentSessionRecord, 'location' | 'sessionId'>) => Promise<string | null> {
  return async (record) => {
    const store = context.requireStore()
    return structuredSessionProjectDirectory(record, {
      getRepo: (repoId) => store.getRepo(repoId),
      isWorkerSession:
        resolveStructuredWorkerIdentityForRoot(
          record.sessionId,
          context.getExistingOrchestrationDb()
        ) !== null,
      reuseProjectChatCwd: resolveReuseProjectChatCwd(store.getSettings())
    })
  }
}

export function resolveSessionModelFallbackForHost(
  context: WorkerLaunchBindingsContext
): (
  record: AgentSessionRecord,
  model: string,
  agentName?: string
) => Promise<{ worker: boolean; primaryModel?: string; fallbackModels: readonly string[] }> {
  return async (record, model, agentName) => {
    if (record.provider !== 'claude') {
      return { worker: false, fallbackModels: [] }
    }
    if (
      resolveStructuredWorkerIdentityForRoot(
        record.sessionId,
        context.getExistingOrchestrationDb()
      ) === null
    ) {
      return { worker: false, fallbackModels: [] }
    }
    const settings = context.requireStore().getSettings()
    const launch = await workerFallbackLaunchForLaunch({
      stateUrl: routerStateUrlForGateway(
        effectiveRouterGatewayUrl(settings.routerGatewayUrl, settings.routerGatewayEnabled)
      ),
      model,
      ...(agentName ? { agentName } : {})
    })
    return { worker: true, ...launch }
  }
}
