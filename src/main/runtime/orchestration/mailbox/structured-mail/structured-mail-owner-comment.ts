/** Owner item comments travel as item mail and may steer the owning chat ahead of other mail. */
import type { MessageRow } from '../../db/orchestration-records'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/bot-item-mail-sender'
import {
  parseBotItemMailOwnerComment,
  parseBotItemMailOwnerSourced
} from '../../../../../shared/bots/bot-item-owner'

export function isOwnerCommentMail(message: Pick<MessageRow, 'from_handle' | 'payload'>): boolean {
  return (
    message.from_handle === BOT_ITEM_MAIL_SENDER &&
    parseBotItemMailOwnerSourced(message.payload) &&
    parseBotItemMailOwnerComment(message.payload)
  )
}
