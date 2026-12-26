import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { SessionEnvLaunch } from '../runtime/agent-session/launch/structured-session-env-resolver'
import { resolveBotSessionEnv } from './workspaces/bot-project-runtime-env'

type ResolveEnvBot = Parameters<typeof resolveBotSessionEnv>[0]
type ResolveEnvStore = Parameters<typeof resolveBotSessionEnv>[1]

/** Resolves a bot session's env, carrying the router gateway only for bot chats. */
export async function resolveBotSessionEnvForRecord(args: {
  bot: ResolveEnvBot
  store: ResolveEnvStore
  record: Pick<AgentSessionRecord, 'launchDirectory' | 'location' | 'provider'>
  launch?: SessionEnvLaunch
  routerEnv?: () => Promise<Record<string, string>>
}): Promise<Record<string, string>> {
  const { bot, store, record, launch, routerEnv } = args
  // Only a bot's session env carries the router here; every session's base
  // env already picked it up through resolveHostAgentBaseEnvironment.
  const router = bot && routerEnv ? await routerEnv() : undefined
  return resolveBotSessionEnv(
    bot,
    store,
    record.launchDirectory,
    router,
    record.location.executionHostId,
    { provider: record.provider, launch }
  )
}
