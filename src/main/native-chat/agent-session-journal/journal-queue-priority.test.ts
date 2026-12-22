import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import { ensureAgentSessionAttachmentClaimTables } from '../agent-session-attachments/agent-session-attachment-claims'
import { migrateJournalDomainSchema } from './journal-domain-schema'
import { applyJournalDomainQueueCommand } from './journal-domain-queue-command'
import { nextJournalDomainQueueCard } from './journal-domain-submission-consume'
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
  if (first.result.kind !== 'queue-insert' || owner.result.kind !== 'queue-insert') {
    throw new Error('expected inserted cards')
  }
  expect(owner.result.card.position).toBeLessThan(first.result.card.position)
  expect(second.result.kind).toBe('queue-insert')
  if (second.result.kind === 'queue-insert') {
    expect(second.result.card.position).toBeGreaterThan(first.result.card.position)
  }
  const picked = nextJournalDomainQueueCard(db, target, {
    reopenFloor: null,
    now: 0,
    steer: false,
    automatic: true
  })
  expect(picked).toMatchObject({ kind: 'selected', card: { messageId: 'owner' } })
})
