// Yard: the bot session env's fork half — shared-memory role, router gateway env, and the wiring
// entry point. The upstream resolver in workspaces/bot-project-runtime-env stays untouched.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { SessionEnvLaunch } from '../runtime/agent-session/launch/structured-session-env-resolver'
import { projectOfLaunchDirectory } from './bot-workspace-directory'
import { claudeConfigIsolationEnvForSession } from './claude-config-isolation/claude-project-config-session'
import {
  resolveBotSessionEnv,
  type BotProjectRuntimeEnvStore
} from './workspaces/bot-project-runtime-env'

type UpstreamEnvBot = Parameters<typeof resolveBotSessionEnv>[0]
type ResolveEnvStore = Parameters<typeof resolveBotSessionEnv>[1]

/** What the wiring reads off a session record; tests build this without a full record. */
export type BotSessionEnvRecord = Pick<AgentSessionRecord, 'launchDirectory' | 'provider'> & {
  location: { executionHostId?: string }
  sessionId?: string
}

/** A bot as the fork env wiring reads it: upstream's fields plus the shared-memory role. */
export type ResolveEnvBot =
  | (NonNullable<UpstreamEnvBot> & Pick<Bot, 'memoryRole' | 'hostProjects'>)
  | null

/** The chat's shared-memory role, given the project its folder belongs to: root everywhere, a lead
 *  in the projects it hosts, a worker otherwise. */
export function botMemoryRoleForProject(
  bot: Pick<Bot, 'memoryRole' | 'hostProjects'>,
  projectOfChat: string | undefined
): 'root' | 'lead' | 'worker' {
  if (bot.memoryRole === 'root') {
    return 'root'
  }
  return projectOfChat !== undefined && (bot.hostProjects ?? []).includes(projectOfChat)
    ? 'lead'
    : 'worker'
}

/** The chat's shared-memory role: root always; a lead when the chat runs inside one of the projects
 *  the bot hosts (one of the project's repos on the chat's execution host); a worker otherwise. */
export function botSessionMemoryRole(
  bot: Pick<Bot, 'memoryRole' | 'hostProjects'>,
  store: BotProjectRuntimeEnvStore | undefined,
  launchDirectory?: string,
  /** The chat's execution host, so its folder matches the project's repos on that host. */
  executionHostId?: string
): 'root' | 'lead' | 'worker' {
  if (bot.memoryRole === 'root') {
    return 'root'
  }
  if (!launchDirectory || !bot.hostProjects?.length || !store?.getProjects) {
    return 'worker'
  }
  const projects = store
    .getProjects()
    .filter((entry) => (bot.hostProjects ?? []).includes(entry.id))
  const project = projectOfLaunchDirectory(
    projects,
    hostedProjectRepos(store, projects),
    launchDirectory,
    executionHostId
  )
  return botMemoryRoleForProject(bot, project)
}

/** The repos of `projects` as the store knows them, for matching a chat's folder to a project. */
function hostedProjectRepos(
  store: BotProjectRuntimeEnvStore,
  projects: readonly Pick<Project, 'sourceRepoIds' | 'members'>[]
): Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] {
  const repos = new Map<string, Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>>()
  for (const project of projects) {
    const repoIds = [
      ...(project.sourceRepoIds ?? []),
      ...(project.members ?? [])
        .map((member) => member?.repoId)
        .filter((repoId): repoId is string => typeof repoId === 'string')
    ]
    for (const repoId of repoIds) {
      if (!repos.has(repoId)) {
        const repo = store.getRepo?.(repoId)
        if (repo) {
          repos.set(repoId, repo)
        }
      }
    }
  }
  return [...repos.values()]
}

/** Resolves a bot session's env, carrying the router gateway and shared-memory role only for bot
 *  chats. Upstream owns the project env and Claude auto-memory guard; this composes them. */
export async function resolveBotSessionEnvForRecord(args: {
  bot: ResolveEnvBot
  store: ResolveEnvStore
  record: BotSessionEnvRecord
  launch?: SessionEnvLaunch
  routerEnv?: () => Promise<Record<string, string>>
}): Promise<Record<string, string>> {
  const { bot, store, record, launch, routerEnv } = args
  if (!bot) {
    return resolveBotSessionEnv(null, store, record.provider, launch)
  }
  // Only a bot's session env carries the router here; every session's base
  // env already picked it up through resolveHostAgentBaseEnvironment.
  const router = routerEnv ? await routerEnv() : undefined
  const base = await resolveBotSessionEnv(bot, store, record.provider, launch)
  // Only Claude sessions get the isolated config dir and the source account's Anthropic auth env.
  const isolation =
    record.provider === 'claude'
      ? claudeConfigIsolationEnvForSession(record.sessionId, launch)
      : undefined
  return {
    ...isolation?.authEnv,
    ...base,
    ...router,
    ...(isolation ? { CLAUDE_CONFIG_DIR: isolation.configDir } : {}),
    // Shared-memory role: hooks use it to keep each project's index single-writer.
    YARD_BOT_ROLE: botSessionMemoryRole(
      bot,
      store,
      record.launchDirectory,
      record.location.executionHostId
    )
  }
}

/** Adds a prepared Claude isolation's config dir and in-memory auth env to a session's env. */
export function withClaudeConfigIsolationEnv(
  env: Record<string, string>,
  session: { provider?: string; sessionId?: string },
  launch?: SessionEnvLaunch
): Record<string, string> {
  const isolation =
    session.provider === 'claude'
      ? claudeConfigIsolationEnvForSession(session.sessionId, launch)
      : undefined
  return isolation ? { ...isolation.authEnv, ...env, CLAUDE_CONFIG_DIR: isolation.configDir } : env
}

/** The wiring's resolveSessionEnv: bot chats get the router gateway and shared-memory role. */
export function botSessionEnvResolver(args: {
  botOfRecord: (record: AgentSessionRecord) => ResolveEnvBot
  store: () => ResolveEnvStore
  routerEnv?: () => Promise<Record<string, string>>
}): (record: AgentSessionRecord, launch?: SessionEnvLaunch) => Promise<Record<string, string>> {
  return (record, launch) =>
    resolveBotSessionEnvForRecord({
      bot: args.botOfRecord(record),
      store: args.store(),
      record,
      launch,
      ...(args.routerEnv ? { routerEnv: args.routerEnv } : {})
    })
}
