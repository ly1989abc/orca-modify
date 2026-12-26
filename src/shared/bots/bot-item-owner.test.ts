import { expect, it } from 'vitest'
import type { AgentMessageSource } from '../agent-session/journal/agent-session-message-source'
import { BOT_ITEM_MAIL_SENDER } from './items/bot-item-mail-sender'
import { isOwnerCommentBotItemMail, isOwnerSourcedBotItemMail } from './items/bot-item-owner'

const itemMail = (
  entries: readonly { ownerSourced?: true; ownerComment?: true }[]
): AgentMessageSource => ({
  kind: 'agent',
  senders: [],
  orchestration: {
    message: 'mail-notice',
    mailbox: 'orca_session_id:s',
    dispatchId: null,
    messages: entries.map((entry, index) => ({
      messageId: `m${index}`,
      runId: '',
      from: BOT_ITEM_MAIL_SENDER,
      ...entry
    }))
  }
})

it('recognizes owner comment mail only when every entry is owner-sourced and one is a comment', () => {
  expect(isOwnerCommentBotItemMail(itemMail([{ ownerSourced: true, ownerComment: true }]))).toBe(
    true
  )
  expect(isOwnerCommentBotItemMail(itemMail([{ ownerSourced: true }]))).toBe(false)
  expect(isOwnerCommentBotItemMail(itemMail([{ ownerComment: true }]))).toBe(false)
  expect(
    isOwnerCommentBotItemMail(itemMail([{ ownerSourced: true }, { ownerSourced: true }]))
  ).toBe(false)
  expect(isOwnerSourcedBotItemMail(itemMail([{ ownerSourced: true }]))).toBe(true)
})
