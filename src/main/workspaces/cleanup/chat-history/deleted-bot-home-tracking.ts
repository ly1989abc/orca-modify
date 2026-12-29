import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botHomeFolder } from '../../../bots/workspaces/bot-home'
import type { RuntimeStore } from '../../../runtime/construction/runtime-store-contract'
import { resolveChatHistoryBotsRoot } from './deleted-bot-home-paths'

export type DeletedBotHome = { folderWorkspaceId: string; folderPath: string }

/** Where a deleted bot's home workspace stays mapped, so its chats still read as bot chats after delete. */
export const DELETED_BOT_HOMES_FILE = '.deleted-bot-homes.json'
const DELETED_BOT_HOMES_MAX = 64

export function deletedBotHomesFile(botsRoot: string): string {
  return join(botsRoot, DELETED_BOT_HOMES_FILE)
}

export function readDeletedBotHomes(botsRoot?: string | null): DeletedBotHome[] {
  const root = resolveChatHistoryBotsRoot(botsRoot)
  if (!root || parseWslUncPath(root)) {
    return []
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(deletedBotHomesFile(root), 'utf8'))
    const entries =
      typeof raw === 'object' && raw !== null && 'botHomes' in raw ? raw.botHomes : raw
    if (!Array.isArray(entries)) {
      return []
    }
    return entries.flatMap((entry): DeletedBotHome[] => {
      if (typeof entry !== 'object' || entry === null) {
        return []
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: persisted entry fields are type-checked on the next line.
      const { folderWorkspaceId, folderPath } = entry as Partial<DeletedBotHome>
      return typeof folderWorkspaceId === 'string' && typeof folderPath === 'string'
        ? [{ folderWorkspaceId, folderPath }]
        : []
    })
  } catch {
    return []
  }
}

export function rememberDeletedBotHome(botsRoot: string, entry: DeletedBotHome): void {
  if (!botsRoot || parseWslUncPath(botsRoot)) {
    return
  }
  const kept = readDeletedBotHomes(botsRoot).filter(
    (existing) => existing.folderWorkspaceId !== entry.folderWorkspaceId
  )
  const botHomes = [...kept, entry].slice(-DELETED_BOT_HOMES_MAX)
  mkdirSync(botsRoot, { recursive: true })
  writeFileSync(deletedBotHomesFile(botsRoot), `${JSON.stringify({ botHomes }, null, 2)}\n`)
}

type BotHomeWorkspaceStore = Pick<
  RuntimeStore,
  'getBots' | 'getBotsIncludingPending' | 'getFolderWorkspace' | 'getFolderWorkspaces'
>

function lookupFolderWorkspace(
  store: Pick<RuntimeStore, 'getFolderWorkspace' | 'getFolderWorkspaces'>,
  id: string
) {
  return typeof store.getFolderWorkspace === 'function'
    ? store.getFolderWorkspace(id)
    : store.getFolderWorkspaces?.().find((entry) => entry.id === id)
}

/** Bot home folder workspaces still (or formerly) belonging to bots, by folder workspace key. */
export function botHomeWorkspaceFolders(
  store: BotHomeWorkspaceStore,
  botsRoot?: string | null
): Map<string, string> {
  const folders = new Map<string, string>()
  for (const entry of readDeletedBotHomes(botsRoot)) {
    folders.set(folderWorkspaceKey(entry.folderWorkspaceId), entry.folderPath)
  }
  const root = resolveChatHistoryBotsRoot(botsRoot)
  const bots: readonly Pick<Bot, 'folderWorkspaceId' | 'hostId' | 'folder'>[] =
    store.getBotsIncludingPending?.() ?? store.getBots?.() ?? []
  for (const bot of bots) {
    if (bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    const workspace = lookupFolderWorkspace(store, bot.folderWorkspaceId)
    const path = workspace?.folderPath ?? (root ? botHomeFolder(bot, root) : undefined)
    if (path) {
      folders.set(folderWorkspaceKey(bot.folderWorkspaceId), path)
    }
  }
  return folders
}

/** Records a deleted bot's home workspace; a cleanup must never block the delete itself. */
export function rememberDeletedBotHomeOnDelete(
  botsRoot: string,
  folderWorkspaceId: string,
  folderPath: string
): void {
  try {
    rememberDeletedBotHome(botsRoot, { folderWorkspaceId, folderPath })
  } catch (error) {
    console.warn('[bots] could not remember the deleted bot home', folderWorkspaceId, error)
  }
}
