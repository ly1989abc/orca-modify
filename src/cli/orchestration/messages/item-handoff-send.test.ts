import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeClient } from '../../runtime/client'
import { RuntimeClientError } from '../../runtime/connection/types'
import { ORCHESTRATION_HANDLERS } from '../orchestration-handlers'
import { isolateBotMessagingStats } from './bot-messaging-stats.test-support'

const ITEM_BODY_5 =
  '[Fix the lint](item:5) Read it with `orca bot item show 5`, then do it and keep the item current.'

let statsRoot: string
let restoreStats: () => Promise<void>

beforeEach(async () => {
  const isolated = await isolateBotMessagingStats()
  statsRoot = isolated.root
  restoreStats = isolated.restore
})

afterEach(async () => {
  await restoreStats()
  vi.restoreAllMocks()
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clientCapturing(calls: { params: Record<string, unknown> }[], failWith?: Error) {
  return {
    call: async (method: string, params: unknown) => {
      if (method !== 'orchestration.send') {
        throw new Error(`unexpected ${method}`)
      }
      calls.push({ params: isRecord(params) ? params : {} })
      if (failWith) {
        throw failWith
      }
      return { result: { message: { id: 'msg_1' } } }
    }
  }
}

async function send(flags: Map<string, string | boolean>, options: { failWith?: Error } = {}) {
  const calls: { params: Record<string, unknown> }[] = []
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the send path only calls client.call.
  const client = clientCapturing(calls, options.failWith) as unknown as RuntimeClient
  await ORCHESTRATION_HANDLERS['orchestration send']({
    flags,
    client,
    cwd: statsRoot,
    json: false
  })
  return { calls, stderr }
}

async function statsRecords(): Promise<Record<string, unknown>[]> {
  const raw = await readFile(join(statsRoot, 'bot-messaging.ndjson'), 'utf8')
  return raw
    .trim()
    .split('\n')
    .map((line) => {
      const parsed: unknown = JSON.parse(line)
      return isRecord(parsed) ? parsed : {}
    })
}

describe('item-as-handoff：bot 传话短 body 与统计', () => {
  it('handoff 带 --item 且无 --body：自动生成 item 链接 + 一句提示的短 body', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint']
      ])
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.params.body).toBe(ITEM_BODY_5)
  })

  it('handoff 带 --item 且 --body 为空串：同样自动生成短 body', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint'],
        ['body', '']
      ])
    )
    expect(calls[0]!.params.body).toBe(ITEM_BODY_5)
  })

  it('handoff 带 --item 且 --body 为空白：按空白处理并自动生成短 body', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint'],
        ['body', '   ']
      ])
    )
    expect(calls[0]!.params.body).toBe(ITEM_BODY_5)
  })

  it('显式 --body 保留原样，不被模板覆盖', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint'],
        ['body', 'see item 5']
      ])
    )
    expect(calls[0]!.params.body).toBe('see item 5')
    expect((await statsRecords())[0]).toMatchObject({ autoBody: false, hasItem: true })
  })

  it('--subject 为空白时用 item <n> 兜底', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', '   ']
      ])
    )
    expect(calls[0]!.params.body).toBe(
      '[item 5](item:5) Read it with `orca bot item show 5`, then do it and keep the item current.'
    )
  })

  it('question + --item 且无 --body 不自动生成 body', async () => {
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'question'],
        ['item', '5'],
        ['subject', 'Ready?']
      ])
    )
    expect(calls[0]!.params.body).toBeUndefined()
    expect((await statsRecords())[0]).toMatchObject({
      type: 'question',
      bodyLength: 0,
      hasItem: true,
      autoBody: false
    })
  })

  it('非 bot 收件人不触发自动 body、警告或统计', async () => {
    const silent = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'term_peer'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint']
      ])
    )
    expect(silent.calls[0]!.params.body).toBeUndefined()
    expect(silent.stderr).not.toHaveBeenCalled()

    const longBody = 'x'.repeat(501)
    const warned = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'term_peer'],
        ['type', 'question'],
        ['subject', 'Ready?'],
        ['body', longBody]
      ])
    )
    expect(warned.calls[0]!.params.body).toBe(longBody)
    expect(warned.stderr).not.toHaveBeenCalled()
    await expect(readFile(join(statsRoot, 'bot-messaging.ndjson'), 'utf8')).rejects.toThrow()
  })

  it('handoff body 超过 500 字符时打印警告但仍正常发送', async () => {
    const longBody = 'x'.repeat(501)
    const { calls, stderr } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['subject', 'Too long'],
        ['body', longBody]
      ])
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.params.body).toBe(longBody)
    const warning = stderr.mock.calls.map((call) => String(call[0])).join('')
    expect(warning).toContain('501')
    expect(warning).toContain('500')
    expect(process.exitCode).toBeUndefined()
  })

  it('handoff body 恰好 500 字符不警告', async () => {
    const { stderr } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['subject', 'At the limit'],
        ['body', 'x'.repeat(500)]
      ])
    )
    expect(stderr).not.toHaveBeenCalled()
  })

  it('发送失败不写统计记录', async () => {
    await expect(
      send(
        new Map<string, string | boolean>([
          ['from', 'term_worker'],
          ['to', 'bot:Docs'],
          ['type', 'handoff'],
          ['item', '5'],
          ['subject', 'Fix the lint']
        ]),
        { failWith: new RuntimeClientError('runtime_unavailable', 'down') }
      )
    ).rejects.toThrow(RuntimeClientError)
    await expect(readFile(join(statsRoot, 'bot-messaging.ndjson'), 'utf8')).rejects.toThrow()
  })

  it('YARD_STATS_ROOT 不可写时发送仍成功', async () => {
    const blocker = join(statsRoot, 'not-a-dir')
    await writeFile(blocker, 'x', 'utf8')
    process.env.YARD_STATS_ROOT = blocker
    const { calls } = await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint']
      ])
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.params.body).toBe(ITEM_BODY_5)
    expect(process.exitCode).toBeUndefined()
  })

  it('发送成功后落一条计数记录：不含正文，含 type/from/to/长度/是否带 item/是否自动 body', async () => {
    await send(
      new Map<string, string | boolean>([
        ['from', 'term_worker'],
        ['to', 'bot:Docs'],
        ['type', 'handoff'],
        ['item', '5'],
        ['subject', 'Fix the lint']
      ])
    )
    await send(
      new Map<string, string | boolean>([
        ['from', 'orca_session_id:s_1'],
        ['to', 'bot:Runner'],
        ['type', 'question'],
        ['subject', 'Ready?'],
        ['body', 'secret body text']
      ])
    )
    const raw = await readFile(join(statsRoot, 'bot-messaging.ndjson'), 'utf8')
    expect(raw).not.toContain('secret body text')
    expect(raw).not.toContain('Fix the lint')
    const records = await statsRecords()
    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({
      type: 'handoff',
      from: 'term_worker',
      to: 'bot:Docs',
      bodyLength: ITEM_BODY_5.length,
      hasItem: true,
      autoBody: true
    })
    expect(typeof records[0]!.ts).toBe('string')
    expect(Number.isNaN(Date.parse(String(records[0]!.ts)))).toBe(false)
    expect(records[1]).toMatchObject({
      type: 'question',
      from: 'orca_session_id:s_1',
      to: 'bot:Runner',
      bodyLength: 'secret body text'.length,
      hasItem: false,
      autoBody: false
    })
  })
})
