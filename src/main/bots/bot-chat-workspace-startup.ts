// Production wiring for the startup migration: Claude projects roots, legacy bot homes root,
// AI Vault cache invalidation, and a one-line summary with any conflicts or failures.
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { StructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { claudeProfileHistoryDirs } from '../claude-accounts/profiles/routing/claude-profile-installed-router'
import { invalidateMovedAiVaultSessionPaths } from '../ai-vault/listing/ai-vault-moved-session-cache'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { botsRootFolder } from './workspaces/bot-home'
import {
  migrateBotChatsToWorkspaces,
  type BotChatMigrationRecordStore,
  type BotChatMigrationStore,
  type BotChatTranscriptMove,
  type BotChatWorkspaceMigrationSummary
} from './bot-chat-workspace-migration'

function comparableDir(path: string): string {
  const normalized = normalizeRuntimePathForLocalPlatform(path, process.platform)
  return process.platform === 'linux' ? normalized : normalized.toLowerCase()
}

/** Claude Code project bucket roots: default profile, observed/account homes, and CLAUDE_CONFIG_DIR. */
export function claudeProjectsDirsForBotMigration(): string[] {
  const dirs: string[] = [join(homedir(), '.claude', 'projects')]
  try {
    dirs.push(...claudeProfileHistoryDirs('projects'))
  } catch {
    // A profile router that is not installed yet leaves the default root.
  }
  const envDir = process.env.CLAUDE_CONFIG_DIR?.trim()
  if (envDir) {
    dirs.push(join(envDir, 'projects'))
  }
  const seen = new Set<string>()
  return dirs.filter((dir) => {
    const key = comparableDir(dir)
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

function logSummary(
  summary: BotChatWorkspaceMigrationSummary,
  logger: StructuredAgentSessionLogger
): void {
  const fields = {
    migratedRecords: summary.migratedRecords,
    repairedRecords: summary.repairedRecords,
    movedTranscripts: summary.movedTranscripts,
    movedMemoryFiles: summary.movedMemoryFiles,
    invalidationPairs: summary.invalidationPairs,
    skipped: summary.skipped,
    conflicts: summary.conflicts.length,
    failures: summary.failures.length
  }
  if (summary.changed || summary.failures.length > 0 || summary.conflicts.length > 0) {
    console.info('[bots] bot chat workspace migration', fields)
  }
  if (summary.failures.length > 0 || summary.conflicts.length > 0) {
    logger.warn('bot chat workspace migration finished with conflicts or failures', {
      scope: 'botChatWorkspaceMigration',
      ...fields,
      conflictDetails: summary.conflicts.slice(0, 10).map((conflict) => ({
        sessionIdTail: conflict.sessionIdTail,
        sourcePath: conflict.sourcePath,
        targetPath: conflict.targetPath
      })),
      failureDetails: summary.failures.slice(0, 10).map((failure) => ({
        stage: failure.stage,
        sessionIdTail: failure.sessionIdTail,
        path: failure.path,
        error: failure.error
      }))
    })
  }
}

export async function migrateBotChatsOnStartup(args: {
  store: BotChatMigrationStore
  records: BotChatMigrationRecordStore
  logger: StructuredAgentSessionLogger
  botsRoot?: string
  legacyBotsRoot?: string | null
  claudeProjectsDirs?: readonly string[]
  invalidateAiVault?: (moves: readonly BotChatTranscriptMove[]) => Promise<void>
}): Promise<BotChatWorkspaceMigrationSummary> {
  const summary = await migrateBotChatsToWorkspaces({
    store: args.store,
    records: args.records,
    botsRoot: args.botsRoot ?? botsRootFolder(),
    legacyBotsRoot:
      args.legacyBotsRoot !== undefined
        ? args.legacyBotsRoot
        : join(getCanonicalUserDataPath(), 'bots'),
    claudeProjectsDirs: args.claudeProjectsDirs ?? claudeProjectsDirsForBotMigration(),
    invalidateAiVault:
      args.invalidateAiVault ?? ((moves) => invalidateMovedAiVaultSessionPaths(moves))
  })
  logSummary(summary, args.logger)
  return summary
}
