import type { AgentMessageSource } from '../../../../shared/agent-session/journal/agent-session-message-source'
import { isOwnerCommentBotItemMail } from '../../../../shared/bots/items/bot-item-owner'

/** Owner item comments steer a running Claude turn; other mail notices wait for it. */
export function claudeSteers(
  openTurnHasInputWork: boolean | undefined,
  from: AgentMessageSource | undefined
): boolean {
  return (
    openTurnHasInputWork === true &&
    (from?.orchestration?.message !== 'mail-notice' || isOwnerCommentBotItemMail(from))
  )
}
