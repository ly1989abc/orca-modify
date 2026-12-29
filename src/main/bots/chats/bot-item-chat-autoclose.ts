// Closes the chat an item belongs to when the item is done or canceled and the chat owes nothing.
import type { Bot } from '../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../shared/bots/groups/bot-group'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '../../../shared/agent-session/identity/orca-session-address'
import { botHomeOfSession } from '../../../shared/bots/chats/bot-home-of'
import { botOfHomeWorkspace } from '../../../shared/bots/workspaces/bot-homes'
import { resolveBotItemChatAutoClose } from '../../../shared/settings/bot-item-chat-autoclose-settings'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { closeStructuredAgentSessionChild } from '../../runtime/agent-session/lifecycle/structured-agent-session-close'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  canonicalOrcaSessionId,
  createChatOrcaSessionIdResolver
} from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { resolveStructuredWorkerIdentityForSession } from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { isBotBackgroundRun } from '../automations/bot-background-run-records'
import { closedItemsHaveLiveWork } from './bot-closed-item-work'
import {
  isThreadLinkedChat,
  newestItemCloseAt,
  sideChatOwesNothingSync,
  taskChatInUse
} from './bot-finished-chat-close'
import { hasQueuedRecoverableSubmission } from './bot-finished-chat-eligibility'

type PinnedChatRuntime = {
  parts: {
    tabs: Pick<OrcaRuntimeService['parts']['tabs'], 'mobileSessionTabsByWorktree'>
    workspaces: Pick<OrcaRuntimeService['parts']['workspaces'], 'savedTabsForWorktree'>
  }
}

/** Whether the chat's tab is pinned, in the host's snapshot or the workspace session it saved. */
export function isPinnedBotChatTab(
  runtime: PinnedChatRuntime,
  bot: Pick<Bot, 'folderWorkspaceId'>,
  chatIds: readonly string[]
): boolean {
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const snapshot = runtime.parts.tabs.mobileSessionTabsByWorktree.get(workspaceId)
  if (
    snapshot?.tabs.some(
      (tab) =>
        tab.type === 'agent-session' && tab.isPinned === true && chatIds.includes(tab.sessionId)
    )
  ) {
    return true
  }
  const saved = runtime.parts.workspaces.savedTabsForWorktree(workspaceId) ?? []
  return saved.some(
    (tab) =>
      tab.contentType === 'agent-session' && tab.isPinned === true && chatIds.includes(tab.entityId)
  )
}

/** Closes the side chat `chatId` after one of its items closed, when it is unpinned, idle and owes nothing. */
export async function closeBotItemChatOnItemClosed(
  runtime: OrcaRuntimeService,
  botId: string,
  chatId: string
): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  if (
    !host ||
    host.deps.store.readOnly ||
    !isOrcaSessionId(chatId) ||
    !resolveBotItemChatAutoClose(runtime.parts.host.requireStore().getSettings())
  ) {
    return false
  }
  // Taken before any async item read: a write during the reads below refuses the close.
  const itemsRev = runtime.parts.bots.botItems?.itemWrites?.value
  const bot = runtime.parts.bots.records.list().find((entry) => entry.id === botId)
  if (!bot) {
    return false
  }
  const store = readAgentSessionRecordStore()
  if (!store) {
    return false
  }
  const resolved = resolveLineageRunningSession(store, chatId)
  if (resolved.kind !== 'here') {
    return false
  }
  const { record, sessionId } = resolved
  // A live viewer keeps the chat open, as the finished-chat close does.
  if (!isOrcaSessionId(sessionId) || host.reads.subscriberCount(sessionId) > 0) {
    return false
  }
  const rootId = canonicalOrcaSessionId(sessionId, store)
  const fromIds: OrcaSessionId[] = [...new Set([rootId, sessionId])]
  const matchIds = new Set<string>([...fromIds, chatId])
  const chatIds = [...matchIds]
  if (
    botHomeOfSession(bot, rootId, createChatOrcaSessionIdResolver(store)) !== null ||
    isBotGroupMemberSession(sessionId) ||
    isBotGroupMemberSession(rootId) ||
    !botOfHomeWorkspace([bot], record.location.workspaceId) ||
    isBotBackgroundRun(runtime.parts.bots.lookAround, record) ||
    isThreadLinkedChat(runtime, chatIds) ||
    isPinnedBotChatTab(runtime, bot, chatIds) ||
    runtime.parts.chats.chatTabPeople(sessionId).some((person) => person !== 'owner') ||
    resolveStructuredWorkerIdentityForSession(
      sessionId,
      runtime.parts.orchestration.getExistingOrchestrationDb()
    )
  ) {
    return false
  }
  const items = await runtime.parts.bots.botItems?.existingStore?.().catch(() => null)
  if (!items) {
    return false
  }
  const held = await items.chatsHoldingItems(bot.id, chatIds).catch(() => null)
  if (!held) {
    return false
  }
  const { withOpenItems, lastClosedAt, closedItemUids } = held
  const closedAt = newestItemCloseAt(chatIds, lastClosedAt)
  if (
    withOpenItems.length > 0 ||
    closedAt === null ||
    (await closedItemsHaveLiveWork(runtime, items, closedItemUids)) ||
    (await taskChatInUse(host, store, sessionId, closedAt)) ||
    (await hasQueuedRecoverableSubmission(host, sessionId)) ||
    !sideChatOwesNothingSync(runtime, bot.id, fromIds, matchIds)
  ) {
    return false
  }
  const recheck = (): boolean => {
    const live = resolveLineageRunningSession(store, sessionId)
    return (
      live.kind === 'here' &&
      live.sessionId === sessionId &&
      (live.record.reopenedAt ?? 0) <= closedAt &&
      host.reads.subscriberCount(sessionId) === 0 &&
      runtime.parts.bots.botItems?.itemWrites?.value === itemsRev &&
      !isThreadLinkedChat(runtime, chatIds) &&
      !isPinnedBotChatTab(runtime, bot, chatIds) &&
      sideChatOwesNothingSync(runtime, bot.id, fromIds, matchIds)
    )
  }
  const outcome = await closeStructuredAgentSessionChild(sessionId, {
    evictedBy: 'bot-chat-finished',
    runtime,
    closesHeldTab: true,
    admitClose: (work) => work.state === 'idle' && recheck(),
    keepPersonInputAfter: closedAt
  })
  return outcome.stopped
}
