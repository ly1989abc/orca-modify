// item-as-handoff: bot handoffs carry a short item pointer, and long bot bodies get a warning.
import { parseBotAddress } from '#shared/bot-roster'
import { botItemReference } from '#shared/bots/items/bot-item-references'

export const BOT_HANDOFF_BODY_WARN_CHARS = 500

export function isBotRecipient(to: string | undefined): to is string {
  return to !== undefined && parseBotAddress(to) !== null
}

export function isBotRequestType(type: string | undefined): type is 'handoff' | 'question' {
  return type === 'handoff' || type === 'question'
}

function isBlankBody(body: string | undefined): boolean {
  return body === undefined || body.trim() === ''
}

/** The short body a `--to bot:<name> --type handoff --item <n>` send gets when the caller wrote none. */
export function itemHandoffBody(item: string, subject: string): string {
  const ref = item.trim()
  const number = /^\d+$/.test(ref) ? Number(ref) : 0
  const words = subject.trim() || `item ${ref}`
  const pointer = number > 0 ? botItemReference(words, number) : `item ${ref}`
  return `${pointer} Read it with \`orca bot item show ${ref}\`, then do it and keep the item current.`
}

/** Keeps an explicit body; fills in an item pointer only for an item handoff to a bot with no body. */
export function resolveBotHandoffBody(input: {
  to: string | undefined
  type: string | undefined
  item: string | undefined
  body: string | undefined
  subject: string
}): { body: string | undefined; autoBody: boolean } {
  if (
    input.type === 'handoff' &&
    isBotRecipient(input.to) &&
    input.item !== undefined &&
    input.item.trim() !== '' &&
    isBlankBody(input.body)
  ) {
    return { body: itemHandoffBody(input.item, input.subject), autoBody: true }
  }
  return { body: input.body, autoBody: false }
}

/** A non-blocking warning for a bot handoff/question whose body is too long. */
export function botHandoffBodyWarning(input: {
  to: string | undefined
  type: string | undefined
  body: string | undefined
}): string | undefined {
  if (
    !isBotRecipient(input.to) ||
    !isBotRequestType(input.type) ||
    input.body === undefined ||
    input.body.length <= BOT_HANDOFF_BODY_WARN_CHARS
  ) {
    return undefined
  }
  return `body is ${input.body.length} characters (over ${BOT_HANDOFF_BODY_WARN_CHARS}); keep bot handoffs to the item link plus one conclusion and put the details in the item.`
}
