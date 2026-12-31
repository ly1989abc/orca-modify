// One Claude config directory per project: ~/.yard/claude-config/<encoded memory key>.
// The key is the project's shared-memory key (git remote identity / manual / local id).
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Project, ProjectHostSetup } from '#shared/project/project-types'
import { memoryKeyOfProject } from '#shared/project/project-memory-key'
import type { Repo } from '#shared/repository/repo-types'
import { projectMemoryFolder } from '#shared/yard-memory/memory-fs'
import { splitWorktreeId } from '#shared/worktree/id'
import { projectOfLaunchDirectory } from '../bot-workspace-directory'

type ConfigProject = Pick<
  Project,
  'id' | 'config' | 'gitRemoteIdentity' | 'sourceRepoIds' | 'members'
>
type ConfigRepo = Pick<
  Repo,
  'id' | 'path' | 'connectionId' | 'executionHostId' | 'gitRemoteIdentity'
>
type ConfigProjectSetup = Pick<ProjectHostSetup, 'repoId' | 'projectId' | 'hostId'>

export type ClaudeConfigProjectStore = {
  getProjects?: () => readonly ConfigProject[]
  getRepos?: () => readonly ConfigRepo[]
  getProjectHostSetups?: () => readonly ConfigProjectSetup[]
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
  return keyFromLaunchDirectory(args.store, args.launchDirectory, args.executionHostId)
}

/**
 * The project key a structured worker's Claude sessions isolate under: the project owning the
 * repo its worktree belongs to (host setup first, then project membership), else the launch folder.
 */
export function claudeProjectConfigKeyForWorker(args: {
  worktreeId?: string
  store?: ClaudeConfigProjectStore
  launchDirectory?: string
  executionHostId?: string
}): string | undefined {
  const projects = args.store?.getProjects?.() ?? []
  const repos = args.store?.getRepos?.() ?? []
  const repoId = args.worktreeId ? splitWorktreeId(args.worktreeId)?.repoId : undefined
  if (repoId && projects.length > 0) {
    const setup = (args.store?.getProjectHostSetups?.() ?? []).find(
      (entry) =>
        entry.repoId === repoId &&
        (args.executionHostId === undefined || entry.hostId === args.executionHostId)
    )
    const project =
      (setup ? projects.find((entry) => entry.id === setup.projectId) : undefined) ??
      projects.find((entry) => projectIncludesRepo(entry, repoId))
    if (project) {
      return memoryKeyOfProject(project, repos)
    }
  }
  return keyFromLaunchDirectory(args.store, args.launchDirectory, args.executionHostId)
}

function keyFromLaunchDirectory(
  store: ClaudeConfigProjectStore | undefined,
  launchDirectory: string | undefined,
  executionHostId: string | undefined
): string | undefined {
  const projects = store?.getProjects?.() ?? []
  if (!launchDirectory || projects.length === 0) {
    return undefined
  }
  const repos = store?.getRepos?.() ?? []
  const projectId = projectOfLaunchDirectory(projects, repos, launchDirectory, executionHostId)
  const project = projectId ? projects.find((entry) => entry.id === projectId) : undefined
  return project ? memoryKeyOfProject(project, repos) : undefined
}

function projectIncludesRepo(project: ConfigProject, repoId: string): boolean {
  return (
    (project.sourceRepoIds ?? []).includes(repoId) ||
    (project.members ?? []).some((member) => member?.repoId === repoId)
  )
}
