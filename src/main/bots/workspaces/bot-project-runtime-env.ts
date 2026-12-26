import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../../shared/bot-types'
import type { Project } from '../../../shared/project/project-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { readEnvironmentVariable } from '../../../shared/shell/launch/environment-overlay'
import { claudeAutoMemoryInUse } from '../../claude/configuration/claude-auto-memory-use'
import type { SessionEnvLaunch } from '../../runtime/agent-session/launch/structured-session-env-resolver'
import {
  resolveProjectRuntimeContext,
  type ProjectRuntimeContextStore,
  type ResolveProjectRuntimeContextArgs
} from '../../runtime/project-context/project-runtime-context-resolver'
import { projectOfLaunchDirectory } from '../bot-workspace-directory'

export type BotProjectRuntimeEnvStore = Partial<ProjectRuntimeContextStore>

export type ResolvedBotProjectRuntimeEnv = {
  env: Record<string, string>
  effectiveSkillRepoIds: string[]
}

function hasProjectStoreMethods(
  store: BotProjectRuntimeEnvStore | undefined
): store is ProjectRuntimeContextStore {
  return Boolean(store?.getRepo && store?.getProjects && store?.getProjectHostSetups)
}

export function mergeBotEffectiveSkillRepoIds(
  bot: Pick<Bot, 'projectId' | 'skillProjects'>,
  store: BotProjectRuntimeEnvStore | undefined
): string[] {
  const base = [...(bot.skillProjects ?? [])]
  if (!bot.projectId || !hasProjectStoreMethods(store)) {
    return base
  }
  const project = store.getProjects().find((entry) => entry.id === bot.projectId)
  if (!project) {
    return base
  }
  const seen = new Set<string>(base)
  const out: string[] = []
  const addRepoId = (repoId: string | null | undefined): void => {
    if (!repoId || seen.has(repoId)) {
      return
    }
    seen.add(repoId)
    out.push(repoId)
  }
  for (const member of project.members ?? []) {
    addRepoId(member.repoId)
  }
  for (const repoId of project.sourceRepoIds ?? []) {
    addRepoId(repoId)
  }
  for (const setup of store.getProjectHostSetups()) {
    if (setup.projectId === project.id) {
      addRepoId(setup.repoId)
    }
  }
  return [...out, ...base]
}

/** Returns the set of skill names explicitly disabled by the bot's bound Project config. */
export function getBotProjectDisabledSkills(
  bot: Pick<Bot, 'projectId'>,
  store: BotProjectRuntimeEnvStore | undefined
): ReadonlySet<string> {
  if (!bot.projectId || !store?.getProjects) {
    return new Set()
  }
  const project = store.getProjects().find((entry) => entry.id === bot.projectId)
  const disabled = project?.config?.disabledSkills
  if (!disabled) {
    return new Set()
  }
  return new Set(
    Object.entries(disabled)
      .filter(([, isDisabled]) => isDisabled === true)
      .map(([name]) => name)
  )
}

const DISABLE_AUTO_MEMORY_ENV = 'CLAUDE_CODE_DISABLE_AUTO_MEMORY'

/** Resolves a bot session's project envVars, and keeps a Claude bot to Orca's memory unless Claude's
 *  own is in use. Never seals owner secrets into long-lived bot processes. */
export async function resolveBotSessionEnv(
  bot: Pick<
    Bot,
    'id' | 'projectId' | 'projectSecretGrants' | 'skillProjects' | 'memoryRole' | 'hostProjects'
  > | null,
  store: BotProjectRuntimeEnvStore | undefined,
  /** The chat's folder, for its lead role: a bot leads the projects in its hostProjects. */
  launchDirectory?: string,
  /** The model-router gateway's env for this session; absent adds nothing. */
  routerEnv?: Record<string, string>,
  /** The chat's execution host, so its folder matches the project's repos on that host. */
  executionHostId?: string,
  /** Claude auto-memory guard: a Claude bot keeps Orca's memory unless Claude's own is in use. */
  autoMemory?: {
    provider: AgentSessionRecord['provider']
    launch: SessionEnvLaunch | undefined
    platform?: NodeJS.Platform
  }
): Promise<Record<string, string>> {
  if (!bot) {
    return {}
  }
  const resolved = bot.projectId
    ? await resolveBotProjectRuntimeEnv({ bot, store, isOwnerTurn: false })
    : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: empty env literal is a plain string map.
      { env: {} as Record<string, string> }
  // Shared-memory role: hooks use it to keep each project's index single-writer.
  const env: Record<string, string> = {
    ...resolved.env,
    ...routerEnv,
    YARD_BOT_ROLE: botSessionMemoryRole(bot, store, launchDirectory, executionHostId)
  }
  if (!autoMemory) {
    return env
  }
  const { provider, launch, platform = process.platform } = autoMemory
  if (
    provider !== 'claude' ||
    !launch?.configDir ||
    readEnvironmentVariable(env, DISABLE_AUTO_MEMORY_ENV, platform) !== undefined ||
    (await claudeAutoMemoryInUse(launch.configDir, launch.cwd))
  ) {
    return env
  }
  return { ...env, [DISABLE_AUTO_MEMORY_ENV]: '1' }
}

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

/** Resolves a Bot's Project envVars and granted secrets. Fails closed if an owner-turn granted secret is unbound or fails resolution. */
export async function resolveBotProjectRuntimeEnv(args: {
  bot: Pick<Bot, 'id' | 'projectId' | 'projectSecretGrants' | 'skillProjects'>
  store: BotProjectRuntimeEnvStore | undefined
  isOwnerTurn: boolean
  resolveSecrets?: ResolveProjectRuntimeContextArgs['resolveSecrets']
}): Promise<ResolvedBotProjectRuntimeEnv> {
  const { bot, store, isOwnerTurn } = args
  if (!bot.projectId || !hasProjectStoreMethods(store)) {
    return {
      env: {},
      effectiveSkillRepoIds: [...(bot.skillProjects ?? [])]
    }
  }

  const context = await resolveProjectRuntimeContext({
    store,
    projectId: bot.projectId,
    principal: {
      kind: 'bot',
      isOwnerTurn,
      secretGrants: bot.projectSecretGrants
    },
    stage: 'runtime',
    timeoutMs: 5_000,
    resolveSecrets: args.resolveSecrets
  })

  if (isOwnerTurn && context.timedOut) {
    throw new Error(
      'Bot cannot run because resolving granted Project secrets timed out on this host. Check your secret manager session and try again.'
    )
  }

  if (
    isOwnerTurn &&
    (context.missingRequiredSecrets.length > 0 || context.failedRequiredSecrets.length > 0)
  ) {
    const missing = context.missingRequiredSecrets
    const failed = context.failedRequiredSecrets.map((entry) => entry.name)
    const names = [...missing, ...failed].join(', ')
    throw new Error(
      `Bot cannot run with granted Project secrets unavailable on this host: ${names}. Bind them in Project Settings → Secrets & environment.`
    )
  }

  const seen = new Set<string>()
  const effectiveSkillRepoIds: string[] = []
  for (const id of [...context.primaryMemberRepoIds, ...(bot.skillProjects ?? [])]) {
    if (!seen.has(id)) {
      seen.add(id)
      effectiveSkillRepoIds.push(id)
    }
  }

  return {
    env: context.env,
    effectiveSkillRepoIds
  }
}
