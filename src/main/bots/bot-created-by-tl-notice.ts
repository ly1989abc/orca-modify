// The client event that tells the owner's window a TL created a bot directly.
import type { Bot } from '../../shared/bot-types'
import type { RuntimeClientEvent } from '../../shared/remote-runtime/session-graph/runtime-client-events'

export type BotCreatedByTlSource = Pick<Bot, 'id' | 'name' | 'createdBy'>

export function botCreatedByTlEvent(
  bot: BotCreatedByTlSource
): Extract<RuntimeClientEvent, { type: 'botCreatedByTl' }> | null {
  const by = bot.createdBy
  if (!by || 'kind' in by) {
    return null
  }
  return {
    type: 'botCreatedByTl',
    botId: bot.id,
    botName: bot.name,
    createdBy: { botId: by.botId, role: by.role, name: by.name }
  }
}
