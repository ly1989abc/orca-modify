// A project's shared memory on this host: the index its lead keeps, read into every chat that runs
// in the project. Lives under ~/.yard/memory (or YARD_MEMORY_ROOT), in no repo and no bot home.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import { botMemoryRoleForProject, type BotProjectRuntimeEnvStore } from './bot-project-runtime-env'
import { projectOfLaunchDirectory } from './bot-workspace-directory'
import { appendBotBoundProjectInstructions } from './bot-project-session-context'

/** Default root of shared project memory: ~/.yard/memory, short enough to type and outside every repo. */
export function defaultProjectMemoryRoot(): string {
  return process.env.YARD_MEMORY_ROOT || join(homedir(), '.yard', 'memory')
}

/** <memoryRoot>/<projectId>: a project's shared memory. */
export function projectMemoryFolder(
  projectId: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): string {
  return join(memoryRoot, projectId)
}

/**
 * A bot chat's instructions with its bound project's section and the project memory's appended:
 * the project's shared-memory index, read last so it ends the preamble.
 */
export async function appendBotProjectInstructions(
  base: string | null,
  bot: Pick<Bot, 'projectId' | 'name' | 'memoryRole' | 'hostProjects'> | null,
  store: (BotProjectRuntimeEnvStore & { getRepos?: () => readonly Repo[] }) | undefined,
  launchDirectory: string | undefined
): Promise<string | null> {
  const withProject = await appendBotBoundProjectInstructions(base, bot, store)
  return appendProjectMemoryInstructions(
    withProject,
    bot,
    store?.getProjects?.() ?? [],
    store?.getRepos?.(),
    launchDirectory
  )
}

/**
 * Appends the project memory section to a bot chat's instructions: the index of the project its
 * folder belongs to, read as-is, and who may write it. The base comes back untouched when the chat
 * is in no project, or the project has no index yet. Writes go through the agent's own file tools
 * at the path the section names — no code path of ours writes it.
 */
export async function appendProjectMemoryInstructions(
  base: string | null,
  bot: Pick<Bot, 'name' | 'memoryRole' | 'hostProjects'> | null,
  projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] | undefined,
  repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[] | undefined,
  launchDirectory: string | undefined,
  memoryRoot?: string
): Promise<string | null> {
  if (!base || !bot || !launchDirectory) {
    return base
  }
  const projectId = projectOfLaunchDirectory(projects, repos, launchDirectory)
  if (!projectId) {
    return base
  }
  const folder = projectMemoryFolder(projectId, memoryRoot)
  let memory: string
  try {
    memory = await readFile(join(folder, 'MEMORY.md'), 'utf8')
  } catch (error) {
    // A project without an index yet starts without one; only a broken read is worth a note.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[bots] the project shared memory could not be read', folder, error)
    }
    return base
  }
  const index = memory.trim()
  if (!index) {
    return base
  }
  const role = botMemoryRoleForProject(bot, projectId)
  return [
    base,
    `## Project memory（项目共享记忆，路径：${folder}）`,
    '',
    index,
    '',
    role === 'worker'
      ? `- 索引只有 lead（或 root）可写；你（worker）要沉淀事实就新建 \`${bot.name}-<topic>.md\` 并回执给 TL，不要动 MEMORY.md。`
      : `- 索引由你（${role}）维护：新事实先进事实文件 \`${bot.name}-<topic>.md\`，去重后并入本索引（一行一条）。`
  ].join('\n')
}
