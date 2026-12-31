// One Claude config directory per project: ~/.yard/claude-config/<encoded memory key>.
// The key is the project's shared-memory key (git remote identity / manual / local id).
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Project } from '#shared/project/project-types'
import { memoryKeyOfProject } from '#shared/project/project-memory-key'
import type { Repo } from '#shared/repository/repo-types'
import { projectMemoryFolder } from '#shared/yard-memory/memory-fs'
import { projectOfLaunchDirectory } from '../bot-workspace-directory'

type ConfigProject = Pick<
  Project,
  'id' | 'config' | 'gitRemoteIdentity' | 'sourceRepoIds' | 'members'
>
type ConfigRepo = Pick<
  Repo,
  'id' | 'path' | 'connectionId' | 'executionHostId' | 'gitRemoteIdentity'
>

export type ClaudeConfigProjectStore = {
  getProjects?: () => readonly ConfigProject[]
  getRepos?: () => readonly ConfigRepo[]
}

export type ClaudeConfigProjectBot = {
  projectId?: string
  hostProjects?: readonly string[]
}

export function defaultClaudeConfigRoot(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.YARD_CLAUDE_CONFIG_ROOT?.trim()
  return override || join(homedir(), '.yard', 'claude-config')
}

/** Reuses the shared-memory folder encoding so a key never fans out or escapes the root. */
export function claudeProjectConfigDir(
  key: string,
  root: string = defaultClaudeConfigRoot()
): string {
  return projectMemoryFolder(key, root)
}

export function claudeProfileOverridesDir(root: string = defaultClaudeConfigRoot()): string {
  return join(root, 'profiles')
}

export function sameClaudeConfigPath(
  left: string,
  right: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const a = resolve(left)
  const b = resolve(right)
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** The project key a bot's Claude sessions isolate under; undefined means "do not isolate". */
export function claudeProjectConfigKeyForBot(args: {
  bot: ClaudeConfigProjectBot
  store?: ClaudeConfigProjectStore
  launchDirectory?: string
  executionHostId?: string
}): string | undefined {
  const projects = args.store?.getProjects?.() ?? []
  const repos = args.store?.getRepos?.() ?? []
  const boundIds = [args.bot.projectId, ...(args.bot.hostProjects ?? [])].filter(
    (id): id is string => typeof id === 'string' && id.length > 0
  )
  for (const id of boundIds) {
    const project = projects.find((entry) => entry.id === id)
    if (project) {
      return memoryKeyOfProject(project, repos)
    }
  }
  if (args.launchDirectory && projects.length > 0) {
    const projectId = projectOfLaunchDirectory(
      projects,
      repos,
      args.launchDirectory,
      args.executionHostId
    )
    const project = projectId ? projects.find((entry) => entry.id === projectId) : undefined
    if (project) {
      return memoryKeyOfProject(project, repos)
    }
  }
  return undefined
}
