import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import { ensureAgentSessionAttachmentClaimTables } from '../agent-session-attachments/agent-session-attachment-claims'
import { migrateJournalDomainSchema } from './database/journal-domain-schema'
import { applyJournalDomainQueueCommand } from './queued-messages/journal-domain-queue-command'
import { nextJournalDomainQueueCard } from './submissions/journal-domain-submission-consume'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'

const target = { sessionId: 'chat', epoch: 'epoch' }
const message = (text: string): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text }]
})

let directory = ''
let db: Database

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-journal-priority-'))
  db = new Database(join(directory, 'journal.sqlite'))
  migrateJournalDomainSchema(db)
  ensureAgentSessionAttachmentClaimTables(db)
  db.prepare(
    `INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
     VALUES('chat','workspace','epoch',0,1)`
  ).run()
})
afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

function insert(messageId: string, frontOfQueue = false) {
  let result: ReturnType<typeof applyJournalDomainQueueCommand> | undefined
  db.exec('BEGIN')
  try {
    result = applyJournalDomainQueueCommand(
      db,
      directory,
      target,
      {
        kind: 'queue-insert',
        input: {
          messageId,
          body: message(messageId),
          ...(frontOfQueue ? { frontOfQueue: true as const } : {})
        }
      },
      1
    )
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return result!
}

it('puts a front-of-queue card ahead of earlier waiting cards', () => {
  const first = insert('first')
  const second = insert('second')
  const owner = insert('owner', true)

  expect(first.result.kind).toBe('queue-insert')
  expect(owner.result.kind).toBe('queue-insert')
  expect(second.result.kind).toBe('queue-insert')
  const ordered = db
    .prepare(
      `SELECT message_id FROM journal_queue_cards
       WHERE session_id='chat' AND epoch='epoch' AND state IN ('waiting','returned')
       ORDER BY position, message_id`
    )
    .all()
    .map((row) => String(row.message_id))
  expect(ordered).toEqual(['owner', 'first', 'second'])
  const picked = nextJournalDomainQueueCard(db, target, {
    reopenFloor: null,
    now: 0,
    steer: false,
    automatic: true
  })
  expect(picked).toMatchObject({ kind: 'selected', card: { messageId: 'owner' } })
})

it('keeps multiple owner comment cards in arrival order while ordinary cards stay in order', () => {
  const first = insert('first')
  const second = insert('second')
  const owner1 = insert('owner-1', true)
  const owner2 = insert('owner-2', true)
  const owner3 = insert('owner-3', true)
  expect(owner1.result.kind).toBe('queue-insert')
  expect(owner2.result.kind).toBe('queue-insert')
  expect(owner3.result.kind).toBe('queue-insert')

  const ordered = db
    .prepare(
      `SELECT message_id FROM journal_queue_cards
       WHERE session_id='chat' AND epoch='epoch' AND state IN ('waiting','returned')
       ORDER BY position, message_id`
    )
    .all()
    .map((row) => String(row.message_id))
  expect(ordered).toEqual(['owner-1', 'owner-2', 'owner-3', 'first', 'second'])

  const pick = () =>
    nextJournalDomainQueueCard(db, target, {
      reopenFloor: null,
      now: 0,
      steer: false,
      automatic: true
    })
  const picked: string[] = []
  for (let index = 0; index < 5; index++) {
    const selection = pick()
    expect(selection.kind).toBe('selected')
    if (selection.kind !== 'selected' || !selection.card) {
      break
    }
    picked.push(selection.card.messageId)
    db.prepare(`UPDATE journal_queue_cards SET state='dispatched' WHERE message_id=?`).run(
      selection.card.messageId
    )
  }
  expect(picked).toEqual(['owner-1', 'owner-2', 'owner-3', 'first', 'second'])
  expect(second.result.kind).toBe('queue-insert')
  expect(first.result.kind).toBe('queue-insert')
})
