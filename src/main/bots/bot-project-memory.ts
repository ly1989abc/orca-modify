// A project's shared memory on this host: the index its lead keeps, read into every chat that runs
// in the project. Lives under ~/.yard/memory (or YARD_MEMORY_ROOT), in no repo and no bot home.
// The memory key is the project's git remote identity, so the same repository shares one memory
// across machines; a memoryHost setting points an executing host at the orchestrator's master copy.
import type { Bot } from '../../shared/bot-types'
import type { Project } from '../../shared/project/project-types'
import { memoryKeyOfProject } from '../../shared/project/project-memory-key'
import type { Repo } from '../../shared/repository/repo-types'
import { botMemoryRoleForProject } from './bot-session-env-wiring'
import type { BotProjectRuntimeEnvStore } from './workspaces/bot-project-runtime-env'
import { projectOfLaunchDirectory } from './bot-workspace-directory'
import { appendBotBoundProjectInstructions } from './workspaces/bot-project-session-context'
import { projectMemoryFolder, readYardMemoryIndex } from './bot-project-memory-io'

/**
 * A bot chat's instructions with its bound project's section and the project memory's appended:
 * the project's shared-memory index, read last so it ends the preamble. The store's
 * memoryHost setting names the orchestrating server holding the master copy; unset reads here.
 */
export async function appendBotProjectInstructions(
  base: string | null,
  bot: Pick<Bot, 'projectId' | 'name' | 'memoryRole' | 'hostProjects'> | null,
  store:
    | (BotProjectRuntimeEnvStore & {
        getRepos?: () => readonly Repo[]
        getSettings?: () => { memoryHost?: string | null }
      })
    | undefined,
  launchDirectory: string | undefined,
  /** The chat's execution host, so its folder matches the project's repos on that host. */
  executionHostId?: string
): Promise<string | null> {
  const withProject = await appendBotBoundProjectInstructions(base, bot, store)
  return appendBotProjectMemory(withProject, bot, store, launchDirectory, executionHostId)
}

/** Appends only the project's shared-memory section, for instructions already bound to the project. */
export async function appendBotProjectMemory(
  base: string | null,
  bot: Pick<Bot, 'name' | 'memoryRole' | 'hostProjects'> | null,
  store:
    | (BotProjectRuntimeEnvStore & {
        getRepos?: () => readonly Repo[]
        getSettings?: () => { memoryHost?: string | null }
      })
    | undefined,
  launchDirectory: string | undefined,
  /** The chat's execution host, so its folder matches the project's repos on that host. */
  executionHostId?: string
): Promise<string | null> {
  return appendProjectMemoryInstructions(
    base,
    bot,
    store?.getProjects?.() ?? [],
    store?.getRepos?.(),
    launchDirectory,
    undefined,
    readFromMemoryHost(store?.getSettings?.().memoryHost),
    executionHostId
  )
}

/** As appendBotProjectMemory, for a session record whose folder is the chat's execution host. */
export function appendBotProjectMemoryForRecord(
  base: string | null,
  bot: Parameters<typeof appendBotProjectMemory>[1],
  store: Parameters<typeof appendBotProjectMemory>[2],
  record: { location: { executionHostId?: string } },
  launchDirectory: string | undefined
): ReturnType<typeof appendBotProjectMemory> {
  return appendBotProjectMemory(base, bot, store, launchDirectory, record.location.executionHostId)
}

/** The memoryHost's master copy, read over RPC; undefined (no host set) reads this host's copy. */
function readFromMemoryHost(
  memoryHost: string | null | undefined
): ((key: string) => Promise<string | null>) | undefined {
  if (!memoryHost) {
    return undefined
  }
  return async (key) => {
    // Imported lazily: the remote channel drags the runtime-environment transport graph in.
    const { readProjectMemoryIndexFromHost } = await import('./bot-project-memory-remote.js')
    return readProjectMemoryIndexFromHost(memoryHost, key)
  }
}

/**
 * Appends the project memory section to a bot chat's instructions: the index of the project its
 * folder belongs to, read as-is, and who may write it. The base comes back untouched when the chat
 * is in no project, or the project has no index yet. `readFromHost` reads the orchestrator's
 * master copy (the memoryHost setting); its failure falls back to this host's cache folder.
 */
export async function appendProjectMemoryInstructions(
  base: string | null,
  bot: Pick<Bot, 'name' | 'memoryRole' | 'hostProjects'> | null,
  projects:
    | readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members' | 'config' | 'gitRemoteIdentity'>[]
    | undefined,
  repos:
    | readonly Pick<
        Repo,
        'id' | 'path' | 'connectionId' | 'executionHostId' | 'gitRemoteIdentity'
      >[]
    | undefined,
  launchDirectory: string | undefined,
  memoryRoot?: string,
  readFromHost?: (key: string) => Promise<string | null>,
  /** The chat's execution host, so its folder matches the project's repos on that host. */
  executionHostId?: string
): Promise<string | null> {
  if (!base || !bot || !launchDirectory) {
    return base
  }
  const projectId = projectOfLaunchDirectory(projects, repos, launchDirectory, executionHostId)
  const project = projectId ? (projects ?? []).find((entry) => entry.id === projectId) : undefined
  if (!projectId || !project) {
    return base
  }
  const key = memoryKeyOfProject(project, repos)
  const memory =
    (await readHostIndex(key, readFromHost)) ?? (await readLocalIndex(key, projectId, memoryRoot))
  if (memory === null) {
    return base
  }
  const index = memory.trim()
  if (!index) {
    return base
  }
  const role = botMemoryRoleForProject(bot, projectId)
  return [
    base,
    `## Project memory（项目共享记忆，路径：${projectMemoryFolder(key, memoryRoot)}）`,
    '',
    index,
    '',
    role === 'worker'
      ? `- 索引只有 lead（或 root）可写；你（worker）要沉淀事实就新建 \`${bot.name}-<topic>.md\` 并回执给 TL，不要动 MEMORY.md。`
      : `- 索引由你（${role}）维护：新事实先进事实文件 \`${bot.name}-<topic>.md\`，去重后并入本索引（一行一条）。`
  ].join('\n')
}

/** The orchestrator's master copy first; its absence or failure reads as "read the local cache". */
async function readHostIndex(
  key: string,
  readFromHost: ((key: string) => Promise<string | null>) | undefined
): Promise<string | null> {
  if (!readFromHost) {
    return null
  }
  try {
    return await readFromHost(key)
  } catch (error) {
    console.warn(
      '[bots] reading the project shared memory from its host failed; using the local copy',
      error
    )
    return null
  }
}

/** This host's copy: the memory key's folder, then the pre-key <projectId> folder it grew out of. */
async function readLocalIndex(
  key: string,
  projectId: string,
  memoryRoot: string | undefined
): Promise<string | null> {
  for (const folderKey of [key, projectId]) {
    try {
      const content = await readYardMemoryIndex(folderKey, memoryRoot)
      if (content !== null) {
        return content
      }
    } catch (error) {
      // A project without an index yet starts without one; only a broken read is worth a note.
      console.warn('[bots] the project shared memory could not be read', folderKey, error)
      return null
    }
  }
  return null
}
