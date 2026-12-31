// item-as-handoff: best-effort count of bot handoff/question mail, never its body text.
import { appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isBotRecipient, isBotRequestType } from './item-handoff-body'

export type BotMessagingStat = {
  ts: string
  type: 'handoff' | 'question'
  from: string | null
  to: string
  bodyLength: number
  hasItem: boolean
  autoBody: boolean
}

/** `~/.yard/stats/bot-messaging.ndjson`; `YARD_STATS_ROOT` overrides the root for tests. */
export function botMessagingStatsPath(): string {
  return join(
    process.env.YARD_STATS_ROOT || join(homedir(), '.yard', 'stats'),
    'bot-messaging.ndjson'
  )
}

export async function recordBotMessagingStat(entry: Omit<BotMessagingStat, 'ts'>): Promise<void> {
  try {
    const file = botMessagingStatsPath()
    await mkdir(dirname(file), { recursive: true })
    await appendFile(
      file,
      `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`,
      'utf8'
    )
  } catch {
    // Stats are only for measuring handoff length; a failed write must never fail the send.
  }
}

export async function recordBotSendStat(input: {
  to: string | undefined
  from: string | undefined
  type: string | undefined
  item: string | undefined
  body: string | undefined
  autoBody: boolean
}): Promise<void> {
  if (!isBotRecipient(input.to) || !isBotRequestType(input.type)) {
    return
  }
  await recordBotMessagingStat({
    type: input.type,
    from: input.from ?? null,
    to: input.to,
    bodyLength: input.body?.length ?? 0,
    hasItem: input.item !== undefined && input.item.trim() !== '',
    autoBody: input.autoBody
  })
}
