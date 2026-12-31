import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Points `YARD_STATS_ROOT` at a fresh temp dir so handler tests never write the real ~/.yard/stats. */
export async function isolateBotMessagingStats(): Promise<{
  root: string
  restore: () => Promise<void>
}> {
  const previous = process.env.YARD_STATS_ROOT
  const root = await mkdtemp(join(tmpdir(), 'yard-bot-messaging-stats-'))
  process.env.YARD_STATS_ROOT = root
  return {
    root,
    restore: async () => {
      if (previous === undefined) {
        delete process.env.YARD_STATS_ROOT
      } else {
        process.env.YARD_STATS_ROOT = previous
      }
      await rm(root, { recursive: true, force: true })
    }
  }
}
