import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BOT_TL_CREATE_DAY_MS, BotTlCreateLedger } from './bot-tl-create-ledger'

const dirs: string[] = []
function tempLedgerFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-tl-ledger-'))
  dirs.push(dir)
  return join(dir, 'ledger.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('BotTlCreateLedger', () => {
  it('counts one TL in a rolling 24h window, persists across restarts, and drops expired entries', async () => {
    const file = tempLedgerFile()
    const at = 1_700_000_000_000
    const first = new BotTlCreateLedger(file)
    await first.record('tl-a', at)
    await first.record('tl-a', at + 1000)
    await first.record('tl-b', at)

    const reopened = new BotTlCreateLedger(file)
    expect(await reopened.countForTl('tl-a', at + 2000)).toBe(2)
    expect(await reopened.countForTl('tl-b', at + 2000)).toBe(1)

    // Entries still count without any bot record: deleting the created bot never frees the slot.
    expect(await reopened.countForTl('tl-a', at + BOT_TL_CREATE_DAY_MS - 1)).toBe(2)
    expect(await reopened.countForTl('tl-a', at + 1000 + BOT_TL_CREATE_DAY_MS - 1)).toBe(1)
    expect(await reopened.countForTl('tl-a', at + 2000 + BOT_TL_CREATE_DAY_MS)).toBe(0)

    await reopened.record('tl-a', at + 2000 + BOT_TL_CREATE_DAY_MS)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the ledger wrote this JSON shape itself in the previous line.
    const saved = JSON.parse(readFileSync(file, 'utf8')) as {
      entries: { botId: string; at: number }[]
    }
    expect(saved.entries).toEqual([{ botId: 'tl-a', at: at + 2000 + BOT_TL_CREATE_DAY_MS }])
  })

  it('treats a missing or malformed ledger as empty and ignores malformed entries', async () => {
    const file = tempLedgerFile()
    expect(await new BotTlCreateLedger(file).countForTl('tl-a', 1)).toBe(0)
    writeFileSync(file, 'not json')
    expect(await new BotTlCreateLedger(file).countForTl('tl-a', 1)).toBe(0)
    writeFileSync(
      file,
      JSON.stringify({ entries: [{ botId: 'tl-a', at: 10 }, { botId: '', at: 10 }, { at: 10 }] })
    )
    expect(await new BotTlCreateLedger(file).countForTl('tl-a', 20)).toBe(1)
  })

  it('serializes concurrent records without losing entries', async () => {
    const file = tempLedgerFile()
    const at = 1_700_000_000_000
    const ledger = new BotTlCreateLedger(file)
    await Promise.all(Array.from({ length: 25 }, (_, index) => ledger.record('tl-a', at + index)))
    expect(await ledger.countForTl('tl-a', at + 1000)).toBe(25)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the ledger wrote this JSON shape itself.
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { entries: unknown[] }
    expect(saved.entries).toHaveLength(25)
  })

  it('rejects a failed write but still counts the entry in this run', async () => {
    const missingFile = join(dirname(tempLedgerFile()), 'missing-dir', 'ledger.json')
    const ledger = new BotTlCreateLedger(missingFile)
    await expect(ledger.record('tl-a', 100)).rejects.toThrow()
    expect(await ledger.countForTl('tl-a', 200)).toBe(1)
  })
})
