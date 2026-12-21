import type { Bot } from '../../shared/bot-types'

/** What a demoted bot's own update carries, handed to `bots.update` as-is. */
export type BotMemoryRoleDemotion = {
  botId: string
  updates: { memoryRole?: 'lead' | 'worker'; hostProjects?: string[] | null }
}

/**
 * Demotions that follow a role change, as per-bot updates:
 * - root is unique: promoting a bot demotes every other root to lead, keeping the projects it hosts;
 * - each project has one lead: a promoted lead's `hostProjects` are taken from any other lead by
 *   dropping them from its `hostProjects` — the session role (YARD_BOT_ROLE) is granted from
 *   `hostProjects` alone, so that ends its lead there while the projects it still keeps stay put.
 *   A lead that loses its last project also loses the role itself.
 */
export function demotedMemoryRoles(bots: readonly Bot[], promoted: Bot): BotMemoryRoleDemotion[] {
  if (promoted.memoryRole === 'root') {
    return bots
      .filter((bot) => bot.id !== promoted.id && bot.memoryRole === 'root')
      .map((bot) => ({ botId: bot.id, updates: { memoryRole: 'lead' } }))
  }
  if (promoted.memoryRole !== 'lead' || !promoted.hostProjects?.length) {
    return []
  }
  const claimed = new Set(promoted.hostProjects)
  const demotions: BotMemoryRoleDemotion[] = []
  for (const bot of bots) {
    if (bot.id === promoted.id || bot.memoryRole !== 'lead' || !bot.hostProjects?.length) {
      continue
    }
    const kept = bot.hostProjects.filter((projectId) => !claimed.has(projectId))
    if (kept.length === bot.hostProjects.length) {
      continue
    }
    demotions.push(
      kept.length > 0
        ? { botId: bot.id, updates: { hostProjects: kept } }
        : { botId: bot.id, updates: { memoryRole: 'worker', hostProjects: null } }
    )
  }
  return demotions
}
