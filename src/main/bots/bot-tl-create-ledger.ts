// Rolling 24-hour ledger of bots TLs created directly: deleting a bot does not give its slot back.
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'

export const BOT_TL_CREATE_DAY_MS = 24 * 60 * 60 * 1000
const LEDGER_ENTRIES_MAX = 10_000

export type BotTlCreateLedgerEntry = {
  /** The TL bot that created the bot. */
  botId: string
  at: number
}

export function botTlCreateLedgerFile(userDataPath: string): string {
  return join(userDataPath, 'bot-tl-create-ledger.json')
}

function parseEntries(text: string): BotTlCreateLedgerEntry[] {
  try {
    const parsed: unknown = JSON.parse(text)
    const raw =
      typeof parsed === 'object' && parsed !== null && 'entries' in parsed
        ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the `in` check proves an object with an entries property; each entry is validated below.
          (parsed as { entries: unknown }).entries
        : null
    if (!Array.isArray(raw)) {
      return []
    }
    return raw.flatMap((entry): BotTlCreateLedgerEntry[] => {
      if (typeof entry !== 'object' || entry === null) {
        return []
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the `typeof`/non-null check above proves an object; both fields are type-checked next.
      const { botId, at } = entry as { botId?: unknown; at?: unknown }
      return typeof botId === 'string' &&
        botId.length > 0 &&
        typeof at === 'number' &&
        Number.isFinite(at)
        ? [{ botId, at }]
        : []
    })
  } catch {
    return []
  }
}

export class BotTlCreateLedger {
  private entries: BotTlCreateLedgerEntry[] | null = null

  constructor(
    private readonly filePath: string | (() => string) = () =>
      botTlCreateLedgerFile(getProfileUserDataPath())
  ) {}

  private path(): string {
    return typeof this.filePath === 'function' ? this.filePath() : this.filePath
  }

  private async current(): Promise<BotTlCreateLedgerEntry[]> {
    if (this.entries) {
      return this.entries
    }
    let text: string | null = null
    try {
      text = await readFile(this.path(), 'utf8')
    } catch {
      text = null
    }
    this.entries = text === null ? [] : parseEntries(text)
    return this.entries
  }

  /** Creations by `botId` within the rolling 24 hours ending at `now`. */
  async countForTl(botId: string, now = Date.now()): Promise<number> {
    const cutoff = now - BOT_TL_CREATE_DAY_MS
    return (await this.current()).filter((entry) => entry.botId === botId && entry.at > cutoff)
      .length
  }

  /** Records one successful creation; entries older than 24 hours are dropped as it saves. */
  async record(botId: string, now = Date.now()): Promise<void> {
    const cutoff = now - BOT_TL_CREATE_DAY_MS
    const entries = (await this.current()).filter((entry) => entry.at > cutoff)
    entries.push({ botId, at: now })
    const kept = entries.slice(-LEDGER_ENTRIES_MAX)
    const target = this.path()
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify({ entries: kept })}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
    this.entries = kept
  }
}

/** The host's shared ledger, resolving its profile user-data path when first used. */
export const botTlCreateLedger = new BotTlCreateLedger()
