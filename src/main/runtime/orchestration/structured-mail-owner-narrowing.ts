// A session owner's say over its mail (group rooms): what one pass carries, and cards it no longer wants.

import { setImmediate } from 'node:timers/promises'
import type { MessageRow } from './db/orchestration-records'
import type { OrchestrationDb } from './db/orchestration-db'
import { ORCHESTRATION_DELIVERY_BATCH_LIMIT } from './db/messages/mailbox-routing-page'
import type { MailQueuePosition } from './db/messages/message-priority-order'
import { getMessagesByIds } from './db/messages/messages-by-id'
import type { MailOwnershipRow } from './db/messages/undelivered-inbox-query'
import { selectOrchestrationPointerOwnership } from './mailbox/terminal-pointer/mailbox-pointer-eligibility'
import type { StructuredMailboxPointerHost } from './mailbox/structured-pointer/structured-mailbox-pointer-host-contract'
import type { QueuedMessageOwed } from '../../native-chat/agent-session-journal/queued-messages/queued-message-consume-error'

type Owner = Pick<StructuredMailboxPointerHost, 'narrowBatch' | 'mailHeld'>
type Selection = Omit<
  Parameters<typeof selectOrchestrationPointerOwnership>[0],
  'waiters' | 'after'
> & {
  sessionId: string
  offerable: (message: MailOwnershipRow) => boolean
  /** Applied to hydrated rows, for rules that need fields ownership selection leaves out. */
  hydratedOfferable?: (message: MessageRow) => boolean
}

/** The next mail a pass may offer `sessionId`; null when the owner changed. Held mail stays
 *  undelivered and must not hide later mail; pages yield so a backlog can't stall main. */
export async function selectOwnedMail(
  deps: {
    host: Owner
    resolveStructuredTarget: (mailboxHandle: string) => { sessionId: string } | null
    getMessageWaiters: (
      handle: string
    ) => Parameters<typeof selectOrchestrationPointerOwnership>[0]['waiters']
  },
  { sessionId, offerable, hydratedOfferable, ...selection }: Selection
): Promise<MessageRow[] | null> {
  const { mailboxHandle } = selection
  let after: MailQueuePosition | undefined
  for (;;) {
    if (deps.host.mailHeld?.(sessionId, mailboxHandle)) {
      return []
    }
    const waiters = deps.getMessageWaiters(mailboxHandle)
    const page = selectOrchestrationPointerOwnership({ ...selection, waiters, after })
    const ownershipSelected = page.filter(offerable)
    const last = page.at(-1)
    if (hydratedOfferable) {
      const offered = getMessagesByIds(
        selection.db,
        ownershipSelected.map(({ id }) => id)
      )
      const selected = ownershipSelected.flatMap((row) => {
        const full = offered.get(row.id)
        return full && hydratedOfferable(full) ? [full] : []
      })
      const narrowed = deps.host.narrowBatch?.(sessionId, selected, mailboxHandle)
      const { messages, ended, held } = narrowed ?? { messages: selected, ended: [], held: false }
      if (ended.length) {
        selection.db.inbox.markAsDelivered(ended, mailboxHandle)
      }
      if (messages.length || held || !last || page.length < ORCHESTRATION_DELIVERY_BATCH_LIMIT) {
        return messages
      }
    } else {
      const narrowed = deps.host.narrowBatch?.(sessionId, ownershipSelected, mailboxHandle)
      const { messages, ended, held } = narrowed ?? {
        messages: ownershipSelected,
        ended: [],
        held: false
      }
      if (ended.length) {
        selection.db.inbox.markAsDelivered(ended, mailboxHandle)
      }
      if (messages.length || held || !last || page.length < ORCHESTRATION_DELIVERY_BATCH_LIMIT) {
        const offered = getMessagesByIds(
          selection.db,
          messages.map(({ id }) => id)
        )
        return messages.flatMap(({ id }) => offered.get(id) ?? [])
      }
    }
    if (!last) {
      return []
    }
    after = last
    await setImmediate()
    if (deps.resolveStructuredTarget(mailboxHandle)?.sessionId !== sessionId) {
      return null
    }
  }
}

/** A waiting card the owner would no longer carry (a stopped group request's mail) is stale, so the
 *  queue withdraws it by the same test a pass retires uncarded mail with, not failing it at handover.
 *  One the owner holds stays in place, unavailable, until its owner takes mail again. */
export function ownerAdjustedOwed(
  owed: QueuedMessageOwed,
  { narrowBatch: narrow, mailHeld }: Owner,
  sessionId: string,
  messageIds: readonly string[],
  db: OrchestrationDb | null,
  mailboxHandle?: string
): QueuedMessageOwed {
  if (owed !== 'owed' || messageIds.length === 0) {
    return owed
  }
  if (mailHeld?.(sessionId, mailboxHandle)) {
    return 'unavailable'
  }
  if (!narrow || !db) {
    return owed
  }
  const rows = messageIds.flatMap((messageId) => db.inbox.getMessageById(messageId) ?? [])
  if (!rows.length) {
    return owed
  }
  const narrowed = narrow(sessionId, rows, mailboxHandle)
  if (narrowed.held) {
    return 'unavailable'
  }
  return narrowed.ended.length === rows.length ? 'stale' : owed
}
