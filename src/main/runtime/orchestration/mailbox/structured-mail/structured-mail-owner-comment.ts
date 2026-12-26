/** Owner item comments travel as item mail and may steer the owning chat ahead of other mail. */
import type { MessageRow } from '../../db/orchestration-records'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/items/bot-item-mail-sender'
import {
  parseBotItemMailOwnerComment,
  parseBotItemMailOwnerSourced
} from '../../../../../shared/bots/items/bot-item-owner'

/** Whether a row's sender can carry an owner item comment: the cheap test before loading its payload. */
export function isOwnerCommentMailSource(message: Pick<MessageRow, 'from_handle'>): boolean {
  return message.from_handle === BOT_ITEM_MAIL_SENDER
}

export function isOwnerCommentMail(message: Pick<MessageRow, 'from_handle' | 'payload'>): boolean {
  return (
    isOwnerCommentMailSource(message) &&
    parseBotItemMailOwnerSourced(message.payload) &&
    parseBotItemMailOwnerComment(message.payload)
  )
}
