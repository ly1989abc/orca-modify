import { readBots } from '@/lib/bot-catalog-snapshot'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import {
  resolveFileExplorerSourceWorktreeId,
  type FileExplorerSourceTab
} from '@/lib/workspace/explorer/file-explorer-source'
import type { AppState, AppStoreSet } from '../../types'

export type YardFileExplorerSourceState = {
  /** In memory: the Explorer/search source each bot chat chose; absent defaults to its workspace. */
  fileExplorerSourceByChatTabId: Record<string, FileExplorerSourceTab>
  setFileExplorerSource: (chatTabId: string, source: FileExplorerSourceTab) => void
}

export function createYardFileExplorerSource(set: AppStoreSet): YardFileExplorerSourceState {
  return {
    fileExplorerSourceByChatTabId: {},
    setFileExplorerSource: (chatTabId, source) =>
      set((s) =>
        s.fileExplorerSourceByChatTabId[chatTabId] === source
          ? {}
          : {
              fileExplorerSourceByChatTabId: {
                ...s.fileExplorerSourceByChatTabId,
                [chatTabId]: source
              }
            }
      )
  }
}

/** The worktree a sidebar search seed or reset targets: the shown source's, else the active one. */
export function resolveWorktreeId(state: AppState): string | null {
  return resolveFileExplorerSourceWorktreeId(state, selectBotsEnabled(state) ? readBots() : [])
}
