import { existsSync, statSync } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import type { Bot } from '../../shared/bots/core/bot-record-schemas'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { botOfHomeWorkspace } from '../../shared/bots/workspaces/bot-homes'
import {
  folderIdOfSelector,
  folderWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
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
  repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] | undefined,
  /** The chat's execution host: its project repo is the one on that host. Absent keeps local-only. */
  executionHostId?: string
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
    if (!repo || !repo.path) {
      continue
    }
    const onSessionHost =
      executionHostId === undefined
        ? !repo.connectionId
        : getRepoExecutionHostId(repo) === executionHostId
    if (!onSessionHost) {
      continue
    }
    if (executionHostId !== undefined && executionHostId !== LOCAL_EXECUTION_HOST_ID) {
      // The folder lives on that host, so this machine cannot stat it; the row is the proof it exists.
      return repo.path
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

/** The bot's configured workspace, else its bound project's primary repo; undefined when neither is usable. */
export function resolveBotConfiguredWorkspace(args: {
  bot?: Pick<Bot, 'workspace' | 'projectId'> | null
  /** Bound projects and repos, for the default workspace of a project-bound bot. */
  projects?: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[]
  repos?: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[]
  /** The chat's execution host; its project repo is the one on that host. Absent reads local repos only. */
  executionHostId?: string
}): string | undefined {
  return (
    resolveBotWorkspaceDirectory(args.bot?.workspace) ??
    boundProjectRepoPath(
      // A workspace that failed validation must not block the bound project's default.
      { projectId: args.bot?.projectId, workspace: undefined },
      args.projects,
      args.repos,
      args.executionHostId
    )
  )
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
  repos?: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[]
  /** The chat's execution host; its project repo is the one on that host. Absent reads local repos only. */
  executionHostId?: string
}): Promise<string | undefined> {
  const botFolderKey = args.botFolderId
    ? folderWorkspaceKey(folderIdOfSelector(args.botFolderId) ?? args.botFolderId)
    : null
  const bot = botOfHomeWorkspace(args.bots, botFolderKey)
  const workspace = resolveBotConfiguredWorkspace({
    bot,
    projects: args.projects,
    repos: args.repos,
    executionHostId: args.executionHostId
  })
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
 * The project a chat belongs to: the one whose repository folders on the chat's execution host
 * contain its `launchDirectory`. Drives the chat's shared-memory role and the project memory section.
 * Without `executionHostId` only local repositories match (a remote repo's path is a path on that
 * host, reachable only by a chat running there); with it, the project's repos on that host match.
 */
export function projectOfLaunchDirectory(
  projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] | undefined,
  repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] | undefined,
  launchDirectory: string,
  executionHostId?: string
): string | undefined {
  if (!launchDirectory) {
    return undefined
  }
  const launch = normalizeRuntimePathForComparison(launchDirectory)
  const byId = new Map((repos ?? []).map((repo) => [repo.id, repo]))
  for (const project of projects ?? []) {
    for (const repoId of projectRepoIds(project)) {
      const repo = byId.get(repoId)
      if (!repo || !repo.path) {
        continue
      }
      const onSessionHost =
        executionHostId === undefined
          ? !repo.connectionId
          : getRepoExecutionHostId(repo) === executionHostId
      if (!onSessionHost) {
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

type BotLaunchTargetStore = {
  getBots?: () => readonly Pick<Bot, 'folderWorkspaceId' | 'workspace' | 'projectId'>[]
  getFolderWorkspace?: (
    id: string
  ) => { id: string; folderPath: string; connectionId?: string | null } | undefined
  getFolderWorkspaces?: () => readonly {
    id: string
    folderPath: string
    connectionId?: string | null
  }[]
  getProjects?: () => readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[]
  getRepos: () => readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[]
}

/** The bot workspace for a worktree selector, shared by new-chat creation and its precheck. */
export async function resolveBotWorktreeLaunchDirectory(
  deps: {
    requireStore: () => BotLaunchTargetStore
    resolveRuntimeFileTarget: (worktree: string) => Promise<{
      worktree: { path: string }
      executionHostId?: string
    }>
  },
  worktree: string
): Promise<string | undefined> {
  const store = deps.requireStore()
  const botFolderId = folderIdOfSelector(worktree)
  const botFolder = botFolderId
    ? (store.getFolderWorkspace?.(botFolderId) ??
      store.getFolderWorkspaces?.().find((entry) => entry.id === botFolderId))
    : undefined
  const target = await deps.resolveRuntimeFileTarget(worktree).catch(() => undefined)
  return resolveBotLaunchDirectory({
    bots: store.getBots?.() ?? [],
    botFolderId: botFolder?.id ?? null,
    botHomeFolder: botFolder && !botFolder.connectionId ? botFolder.folderPath : undefined,
    worktree,
    floatingPath: async () => (await deps.resolveRuntimeFileTarget(worktree)).worktree.path,
    projects: store.getProjects?.() ?? [],
    repos: store.getRepos(),
    ...(target?.executionHostId ? { executionHostId: target.executionHostId } : {})
  })
}
