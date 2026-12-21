import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

type BotChatMigration = NonNullable<
  StructuredAgentSessionRuntimeDeps['migrateBotChatsToWorkspaces']
>
type BotChatRecordStore = Parameters<BotChatMigration>[0]

export async function migrateBotChatsBeforeHostOpens(
  deps: Pick<StructuredAgentSessionRuntimeDeps, 'migrateBotChatsToWorkspaces'>,
  recordStore: { store: BotChatRecordStore },
  logger: StructuredAgentSessionLogger,
  attempt: { stage: string }
): Promise<void> {
  if (!deps.migrateBotChatsToWorkspaces) {
    return
  }
  attempt.stage = 'migrating bot chats to workspaces'
  try {
    await deps.migrateBotChatsToWorkspaces(recordStore.store)
  } catch (error) {
    logger.warn('bot chat workspace migration failed', {
      scope: 'botChatWorkspaceMigration',
      error
    })
  }
}
