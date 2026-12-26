import type Database from '../../sqlite/sync-database'
import { optionalInteger, optionalText, text } from '../../bots/items/bot-items-rows'

export type QueueInsertPlan = {
  position: number
  /** Earlier cards whose positions moved to keep owner comments ahead of ordinary work. */
  placements: { messageId: string; position: number }[]
}

type QueueRow = { message_id: string; position: number; priority: string | null }

/** Owner comment cards enter ahead of ordinary work, in arrival order; every other card joins the tail. */
export function queueInsertPlan(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  frontOfQueue: boolean
): QueueInsertPlan {
  if (!frontOfQueue) {
    const last = db
      .prepare(
        `SELECT MAX(position) AS position FROM journal_queue_cards
          WHERE session_id=? AND epoch=?`
      )
      .get(target.sessionId, target.epoch)
    return { position: Math.max(0, Number(last?.position ?? 0)) + 1, placements: [] }
  }
  const rows: QueueRow[] = db
    .prepare(
      `SELECT message_id, position, json_extract(payload_json, '$.priority') AS priority
         FROM journal_queue_cards
         WHERE session_id=? AND epoch=? AND state IN ('waiting','returned')`
    )
    .all(target.sessionId, target.epoch)
    .flatMap((row) => {
      const messageId = text(row, 'message_id')
      const position = optionalInteger(row, 'position')
      return messageId && position !== null
        ? [{ message_id: messageId, position, priority: optionalText(row, 'priority') }]
        : []
    })
  const owner = rows.filter((row) => row.priority === 'owner-comment')
  const ordinary = rows.filter((row) => row.priority !== 'owner-comment')
  const ownerMax = owner.length ? Math.max(...owner.map((row) => Number(row.position))) : undefined
  const ordinaryMin = ordinary.length
    ? Math.min(...ordinary.map((row) => Number(row.position)))
    : undefined
  const position =
    ownerMax !== undefined ? ownerMax + 1 : ordinaryMin !== undefined ? ordinaryMin : 1
  const placements: QueueInsertPlan['placements'] = []
  if (ordinaryMin !== undefined && ordinaryMin <= position) {
    const delta = position + 1 - ordinaryMin
    const move = db.prepare(
      `UPDATE journal_queue_cards SET position = position + ?
        WHERE session_id=? AND epoch=? AND state IN ('waiting','returned') AND message_id=?`
    )
    for (const row of ordinary) {
      const next = Number(row.position) + delta
      move.run(delta, target.sessionId, target.epoch, row.message_id)
      placements.push({ messageId: row.message_id, position: next })
    }
  }
  return { position, placements }
}
