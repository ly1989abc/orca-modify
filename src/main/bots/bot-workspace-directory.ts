import { existsSync, statSync } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import type { Bot } from '../../shared/bots/bot-record-schemas'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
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

/**
 * Where a new chat starts: the bot's configured workspace when it is usable, otherwise where the
 * workspace selector points (a floating workspace runs where its target does; a bot home is its folder).
 */
export async function resolveBotLaunchDirectory(args: {
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'workspace'>[]
  botFolderId: string | null
  botHomeFolder: string | undefined
  worktree: string
  floatingPath: () => Promise<string>
}): Promise<string | undefined> {
  const bot = args.botFolderId ? botOfHomeWorkspace(args.bots, args.botFolderId) : null
  const workspace = resolveBotWorkspaceDirectory(bot?.workspace)
  if (workspace) {
    return workspace
  }
  if (isFloatingWorkspaceSelector(args.worktree)) {
    return args.floatingPath()
  }
  return isLocalBotHomeDirectory(args.botHomeFolder) ? args.botHomeFolder : undefined
}
