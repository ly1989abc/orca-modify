import type Database from '../../sqlite/sync-database'

/** Owner item comment cards enter ahead of waiting work; every other card joins the tail. */
export function queueInsertPosition(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  frontOfQueue: boolean
): number {
  const row = db
    .prepare(
      frontOfQueue
        ? `SELECT MIN(position) AS position FROM journal_queue_cards
            WHERE session_id=? AND epoch=? AND state IN ('waiting','returned')`
        : `SELECT MAX(position) AS position FROM journal_queue_cards
            WHERE session_id=? AND epoch=?`
    )
    .get(target.sessionId, target.epoch)
  if (!frontOfQueue) {
    return Math.max(0, Number(row?.position ?? 0)) + 1
  }
  return row?.position == null ? 1 : Number(row.position) - 1
}
