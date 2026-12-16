import { existsSync, statSync } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import type { Bot } from '../../shared/bots/bot-record-schemas'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { isFloatingWorkspaceSelector } from '../../shared/workspace/identity/floating-workspace-worktree'
import { isLocalBotHomeDirectory } from '../workspaces/cleanup/chat-history/deleted-bot-home-paths'

/**
 * A bot's configured workspace: an existing local directory, normalized; anything else is refused so a
 * bad value falls back to the bot's home folder instead of starting a chat in the wrong place.
 */
export function resolveBotWorkspaceDirectory(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) {
    return undefined
  }
  // A WSL path would move the chat to another host; the bot's location stays local.
  if (/^\\\\wsl(\$|\.localhost)\\/i.test(value)) {
    return undefined
  }
  if (!isAbsolute(value)) {
    return undefined
  }
  try {
    const resolved = resolvePath(value)
    return existsSync(resolved) && statSync(resolved).isDirectory() ? resolved : undefined
  } catch {
    return undefined
  }
}

/** The bound project's primary local repo path: its first source or member repo with a local checkout.
 *  Used as the default workspace, so binding a project alone already runs chats in its main folder. */
export function boundProjectRepoPath(
  bot: Pick<Bot, 'projectId' | 'workspace'>,
  projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] | undefined,
  repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[] | undefined
): string | undefined {
  if (bot.workspace || !bot.projectId) {
    return undefined
  }
  const project = (projects ?? []).find((entry) => entry.id === bot.projectId)
  if (!project) {
    return undefined
  }
  const byId = new Map((repos ?? []).map((repo) => [repo.id, repo]))
  const repoIds = [
    ...(project.sourceRepoIds ?? []),
    ...(project.members ?? [])
      .map((member) => member?.repoId)
      .filter((repoId): repoId is string => typeof repoId === 'string')
  ]
  for (const repoId of repoIds) {
    const repo = byId.get(repoId)
    if (!repo || repo.connectionId || !repo.path) {
      continue
    }
    try {
      if (existsSync(repo.path) && statSync(repo.path).isDirectory()) {
        return repo.path
      }
    } catch {
      // An unreadable path reads as no default; the bot falls back to its home folder.
    }
  }
  return undefined
}

/**
 * Where a new chat starts: the bot's configured workspace when it is usable, otherwise where the
 * workspace selector points (a floating workspace runs where its target does; a bot home is its folder).
 */
export async function resolveBotLaunchDirectory(args: {
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'workspace' | 'projectId'>[]
  botFolderId: string | null
  botHomeFolder: string | undefined
  worktree: string
  floatingPath: () => Promise<string>
  /** Bound projects and repos, for the default workspace of a project-bound bot. */
  projects?: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[]
  repos?: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[]
}): Promise<string | undefined> {
  const bot = args.botFolderId ? botOfHomeWorkspace(args.bots, args.botFolderId) : null
  const workspace =
    resolveBotWorkspaceDirectory(bot?.workspace) ??
    boundProjectRepoPath(
      bot ?? { projectId: undefined, workspace: undefined },
      args.projects,
      args.repos
    )
  if (workspace) {
    return workspace
  }
  if (isFloatingWorkspaceSelector(args.worktree)) {
    return args.floatingPath()
  }
  return isLocalBotHomeDirectory(args.botHomeFolder) ? args.botHomeFolder : undefined
}

/** The repo ids whose local checkouts place a chat inside `project`. */
function projectRepoIds(project: Pick<Project, 'sourceRepoIds' | 'members'>): string[] {
  return [
    ...(project.sourceRepoIds ?? []),
    ...(project.members ?? [])
      .map((member) => member?.repoId)
      .filter((repoId): repoId is string => typeof repoId === 'string')
  ]
}

/**
 * The project a chat belongs to: the one whose local repository folders contain its
 * `launchDirectory`. Drives the chat's shared-memory role and the project memory section.
 */
export function projectOfLaunchDirectory(
  projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] | undefined,
  repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[] | undefined,
  launchDirectory: string
): string | undefined {
  if (!launchDirectory) {
    return undefined
  }
  const launch = normalizeRuntimePathForComparison(launchDirectory)
  const byId = new Map((repos ?? []).map((repo) => [repo.id, repo]))
  for (const project of projects ?? []) {
    for (const repoId of projectRepoIds(project)) {
      const repo = byId.get(repoId)
      if (!repo || repo.connectionId || !repo.path) {
        continue
      }
      const root = normalizeRuntimePathForComparison(repo.path)
      // The repo folder itself or a folder inside it — not a sibling sharing its prefix (`repo-2`).
      if (launch === root || launch.startsWith(`${root}/`)) {
        return project.id
      }
    }
  }
  return undefined
}
