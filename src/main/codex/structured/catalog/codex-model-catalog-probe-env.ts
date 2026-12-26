import type { ProcessSpec } from '@orca/process-host/process-spec'
import { modelCatalogWorkerSpawner } from '../../../native-chat/agent-model-catalog/agent-model-catalog-worker-spawn'
import { runCodexAppServerSession } from '../../app-server/codex-app-server-session'

export function definedEnv(env: NodeJS.ProcessEnv | undefined): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(env ?? {})) {
    if (value !== undefined) {
      next[key] = value
    }
  }
  return next
}

export function codexCatalogSessionRunner(
  runSession: typeof runCodexAppServerSession | undefined
): typeof runCodexAppServerSession {
  const spawn = modelCatalogWorkerSpawner()
  const codexSpawn = spawn
    ? (program: string, spawnArgs: string[], options: Record<string, unknown>) =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: matches spawnCodexAppServerProcess.
        spawn({ program, args: spawnArgs, ...options } as ProcessSpec)
    : undefined
  return runSession ?? ((inv, body) => runCodexAppServerSession(inv, body, codexSpawn))
}
