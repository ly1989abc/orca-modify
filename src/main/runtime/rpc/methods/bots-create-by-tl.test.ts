import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/core/bot.test-fixture'
import { partitionPersistedBots, type Bot } from '../../../../shared/bot-types'
import { BotCreateByTlRequest } from '../../../../shared/rpc-contract/bots-lifecycle-params'
import {
  applyBotUpdates,
  type BotHostUpdates,
  type BotCreateParams
} from '../../../../shared/rpc-contract/bots-params'
import { BOT_TOKEN_ENDED } from '../../../bots/access/bot-of-caller'
import type { BotOrigin } from '../../../bots/core/bot-controller'
import { newBotRecord } from '../../../bots/create/bot-new-record'
import { BotTlCreateLedger, botTlCreateLedger } from '../../../bots/bot-tl-create-ledger'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { LOCAL_CLI_RPC_CALLER } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { BOT_CREATE_BY_TL_METHOD } from './bots-create-by-tl'
import { BOT_CALLER_MISMATCH, BOT_TOKEN_REQUIRED } from './bots-direct-caller'
import { BOT_CREATE_METHOD } from './bots/roster/bots-create'

const { sendToChat } = vi.hoisted(() => ({ sendToChat: vi.fn() }))
vi.mock('../../../bots/chats/bot-chat-session', () => ({
  runtimeBotChats: () => ({ sendToChat })
}))

const TOKENS: Record<string, string> = {
  'tok-root': 'root-1',
  'tok-lead': 'lead-1',
  'tok-worker': 'worker-1'
}
const SESSIONS: Record<string, string> = {
  'sess-root': 'root-1',
  'sess-lead': 'lead-1',
  'sess-worker': 'worker-1'
}

const rng = { n: 0 }
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-create-by-tl-'))
  sendToChat.mockReset().mockResolvedValue({ outcome: { kind: 'sent' } })
  vi.spyOn(botToolRelay, 'botOf').mockImplementation((token) => TOKENS[token] ?? null)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const rootBot = (overrides: Partial<Bot> = {}) =>
  makeTestBot({ id: 'root-1', name: '总管家', memoryRole: 'root', ...overrides })
const leadBot = (overrides: Partial<Bot> = {}) =>
  makeTestBot({
    id: 'lead-1',
    name: '项目TL',
    memoryRole: 'lead',
    hostProjects: ['p1'],
    ...overrides
  })
const workerBot = (overrides: Partial<Bot> = {}) =>
  makeTestBot({ id: 'worker-1', name: '工人', ...overrides })

function makeHost(
  options: {
    settings?: Record<string, unknown>
    bots?: Bot[]
    projects?: string[] | null
    sessions?: Record<string, string>
  } = {}
) {
  const bots: Bot[] = options.bots ?? [rootBot(), leadBot(), workerBot()]
  const settings: Record<string, unknown> = {
    botsTlCreateEnabled: true,
    ...options.settings
  }
  const ledger = new BotTlCreateLedger(join(dir, `ledger-${(rng.n += 1)}.json`))
  vi.spyOn(botTlCreateLedger, 'countForTl').mockImplementation((botId, now) =>
    ledger.countForTl(botId, now)
  )
  vi.spyOn(botTlCreateLedger, 'record').mockImplementation((botId, now) =>
    ledger.record(botId, now)
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake host lists only project ids, the one field the handler reads.
  const projects = (options.projects ?? ['p1', 'p2', 'p3']).map((id) => ({ id }) as never)
  const sessions = options.sessions ?? SESSIONS
  const created: { input: BotCreateParams; origin?: BotOrigin }[] = []
  const updates: { botId: string; updates: BotHostUpdates }[] = []
  const runtime = {
    parts: {
      bots: {
        records: {
          assertEnabled: vi.fn(),
          enabled: () => true,
          list: () => bots,
          create: vi.fn(async (input: BotCreateParams, origin?: BotOrigin) => {
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: newBotRecord returns every field of a stored bot except its home folder, added next.
            const base = newBotRecord(input, Date.now()) as Bot
            const bot: Bot = {
              ...base,
              folder: base.id,
              folderWorkspaceId: `ws-${base.id}`,
              ...origin
            }
            bots.push(bot)
            created.push({ input, origin })
            return bot
          }),
          update: vi.fn(async (botId: string, update: BotHostUpdates) => {
            const index = bots.findIndex((bot) => bot.id === botId)
            const next = { ...applyBotUpdates(bots[index]!, update), updatedAt: Date.now() }
            bots[index] = next
            updates.push({ botId, updates: update })
            return next
          })
        },
        lookAround: { botOfLook: (sessionId: string) => sessions[sessionId] ?? null },
        notifyBotCreatedByTl: vi.fn()
      },
      host: { requireStore: () => ({ getSettings: () => settings }) },
      events: { notifyMcpServersChanged: vi.fn() }
    },
    ...(options.projects === null ? {} : { listProjects: () => projects })
  }
  const call = (params: unknown, context: { pairedDeviceId?: string } = {}) =>
    Promise.resolve(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only runtime and pairedDeviceId, both supplied.
      BOT_CREATE_BY_TL_METHOD.handler(BOT_CREATE_BY_TL_METHOD.params.parse(params), {
        runtime,
        pairedDeviceId: context.pairedDeviceId
      } as unknown as RpcContext)
    )
  return { bots, settings, ledger, runtime, created, updates, call }
}

const rootParams = (overrides: Record<string, unknown> = {}) => ({
  botToken: 'tok-root',
  name: '新助手',
  seed: { purpose: '整理周报' },
  ...overrides
})

describe('bots.createByTl access control', () => {
  it('refuses bot callers while the owner switch is off, pointing to --offer, with no side effects', async () => {
    const host = makeHost({ settings: { botsTlCreateEnabled: false } })
    await expect(host.call(rootParams())).rejects.toThrow(/Settings → Bots/)
    await expect(host.call(rootParams())).rejects.toThrow(/--offer/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
    expect(sendToChat).not.toHaveBeenCalled()
    expect(await host.ledger.countForTl('root-1')).toBe(0)
  })

  it('refuses an ended token', async () => {
    const host = makeHost()
    await expect(host.call(rootParams({ botToken: 'tok-ended' }))).rejects.toThrow(BOT_TOKEN_ENDED)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('refuses a worker even when the switch is on', async () => {
    const host = makeHost()
    await expect(host.call(rootParams({ botToken: 'tok-worker' }))).rejects.toThrow(/--offer/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('refuses paired devices, including the owner’s', async () => {
    const host = makeHost()
    await expect(host.call(rootParams(), { pairedDeviceId: 'phone-1' })).rejects.toThrow(
      /paired devices/i
    )
    await expect(
      host.call({ name: '独立', seed: { purpose: '测试' } }, { pairedDeviceId: 'phone-1' })
    ).rejects.toThrow(/paired devices/i)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('refuses the owner’s own terminal while the switch is off', async () => {
    const host = makeHost({ settings: { botsTlCreateEnabled: false } })
    await expect(host.call({ name: 'Owner bot', seed: { purpose: '本地入口' } })).rejects.toThrow(
      /Settings → Bots/
    )
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('lets the owner’s own terminal create a worker with owner audit when enabled', async () => {
    const host = makeHost()
    const result = await host.call({
      name: 'Owner bot',
      seed: { purpose: '本地入口' },
      projectId: 'p1'
    })
    expect(result.bot.name).toBe('Owner bot')
    expect(result.bot.createdBy).toEqual({ kind: 'owner', at: expect.any(Number) })
    expect(result.bot.memoryRole).toBeUndefined()
    expect(host.created[0]?.origin).toEqual({
      createdBy: { kind: 'owner', at: expect.any(Number) }
    })
    expect(host.created[0]?.input).toMatchObject({
      name: 'Owner bot',
      agent: 'claude',
      projectId: 'p1'
    })
    expect(host.runtime.parts.bots.notifyBotCreatedByTl).not.toHaveBeenCalled()
    expect(sendToChat).toHaveBeenCalledTimes(1)
  })

  it('refuses the owner terminal creating a lead or choosing host projects', async () => {
    const host = makeHost()
    await expect(
      host.call({
        name: 'Lead',
        seed: { purpose: 'lead' },
        memoryRole: 'lead',
        hostProjects: ['p1']
      })
    ).rejects.toThrow(/owner terminal can create only worker/)
    await expect(
      host.call({ name: 'Lead 2', seed: { purpose: 'lead' }, hostProjects: ['p1'] })
    ).rejects.toThrow(/owner terminal can create only worker/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('applies the host-wide cap to the owner terminal but not per-TL limits', async () => {
    const host = makeHost({
      bots: [rootBot(), leadBot(), workerBot()],
      settings: {
        botsTlCreateMaxTotalBots: 3,
        botsTlCreateMaxLivePerTl: 1,
        botsTlCreateMaxPerTlPerDay: 1
      }
    })
    await expect(host.call({ name: 'Owner bot', seed: { purpose: '本地入口' } })).rejects.toThrow(
      /this computer has 3\/3 bots/
    )
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
    host.settings.botsTlCreateAllowOverQuota = true
    await expect(
      host.call({ name: 'Owner bot', seed: { purpose: '本地入口' } })
    ).resolves.toMatchObject({ bot: { name: 'Owner bot', createdBy: { kind: 'owner' } } })
  })
})

describe('bots.createByTl roles', () => {
  it('lets root create a worker in any chat and records who created it', async () => {
    const host = makeHost()
    const result = await host.call(rootParams({ projectId: 'p2' }))
    expect(result.bot).toMatchObject({
      name: '新助手',
      agent: 'codex',
      projectId: 'p2',
      createdBy: { botId: 'root-1', role: 'root', name: '总管家', at: expect.any(Number) }
    })
    expect(result.bot.memoryRole).toBeUndefined()
    expect(result.bot.hostProjects).toBeUndefined()
    expect(host.created[0]?.input).toEqual({
      name: '新助手',
      agent: 'codex',
      seed: { purpose: '整理周报' },
      projectId: 'p2'
    })
    expect(host.created[0]?.origin).toEqual({
      createdBy: { botId: 'root-1', role: 'root', name: '总管家', at: expect.any(Number) }
    })
    expect(host.runtime.parts.events.notifyMcpServersChanged).toHaveBeenCalled()
    expect(host.runtime.parts.bots.notifyBotCreatedByTl).toHaveBeenCalledWith(result.bot)
    expect(await host.ledger.countForTl('root-1')).toBe(1)
    expect(sendToChat).toHaveBeenCalledWith(
      result.bot.id,
      'owner',
      expect.any(String),
      'bot-created'
    )
  })

  it('lets a bot caller pass a matching chat session with its token', async () => {
    const host = makeHost()
    const result = await host.call(rootParams({ callerSessionId: 'sess-root' }))
    expect(result.bot.createdBy).toMatchObject({ botId: 'root-1', role: 'root' })
  })

  it.each<[string, Record<string, unknown>]>([
    ['no token with a bot chat session', { callerSessionId: 'sess-root' }],
    ['an empty token with a bot chat session', { botToken: '', callerSessionId: 'sess-root' }]
  ])('refuses a bot chat (%s) instead of treating it as the owner', async (_label, overrides) => {
    const host = makeHost()
    await expect(
      host.call({
        name: '无令牌',
        seed: { purpose: '越权' },
        ...overrides
      })
    ).rejects.toThrow(BOT_TOKEN_REQUIRED)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('refuses a token and chat session naming different bots', async () => {
    const host = makeHost()
    await expect(
      host.call(rootParams({ botToken: 'tok-root', callerSessionId: 'sess-worker' }))
    ).rejects.toThrow(BOT_CALLER_MISMATCH)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('refuses an ended token even when the chat session names a bot', async () => {
    const host = makeHost()
    await expect(
      host.call(rootParams({ botToken: 'tok-ended', callerSessionId: 'sess-root' }))
    ).rejects.toThrow(BOT_TOKEN_ENDED)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('inherits the calling bot’s agent when --agent is omitted, and honours an explicit agent', async () => {
    const host = makeHost()
    const inherited = await host.call(rootParams({ name: '继承代理' }))
    expect(inherited.bot.agent).toBe('codex')
    expect(host.created[0]?.input.agent).toBe('codex')
    const explicit = await host.call(rootParams({ name: '指定代理', agent: 'claude' }))
    expect(explicit.bot.agent).toBe('claude')
    expect(host.created[1]?.input.agent).toBe('claude')
  })

  it('accepts flat purpose, watches, does, reports and templateId as the seed', async () => {
    const host = makeHost()
    const result = await host.call({
      botToken: 'tok-root',
      name: '平面参数',
      purpose: '整理周报',
      watches: '问题列表',
      does: '汇总',
      reports: '每周五',
      templateId: 'support'
    })
    expect(result.bot.name).toBe('平面参数')
    expect(host.created[0]?.input.seed).toEqual({
      purpose: '整理周报',
      watches: '问题列表',
      does: '汇总',
      reports: '每周五',
      templateId: 'support'
    })
  })

  it('lets root create a lead with host projects and takes those projects from another lead', async () => {
    const host = makeHost()
    const result = await host.call(
      rootParams({ memoryRole: 'lead', hostProjects: ['p1', 'p2'], projectId: 'p1' })
    )
    expect(result.bot).toMatchObject({
      memoryRole: 'lead',
      hostProjects: ['p1', 'p2'],
      createdBy: { botId: 'root-1', role: 'root' }
    })
    expect(host.updates).toContainEqual({
      botId: 'lead-1',
      updates: { memoryRole: 'worker', hostProjects: null }
    })
    expect(host.bots.find((bot) => bot.id === 'lead-1')).toMatchObject({
      memoryRole: 'worker'
    })
  })

  it('refuses a lead creation without host projects, and host projects without lead', async () => {
    const host = makeHost()
    await expect(host.call(rootParams({ memoryRole: 'lead' }))).rejects.toThrow(
      /at least one --host-project/
    )
    await expect(
      host.call(rootParams({ memoryRole: 'worker', hostProjects: ['p1'] }))
    ).rejects.toThrow(/only for a new lead/)
    await expect(
      host.call(rootParams({ memoryRole: 'lead', hostProjects: ['missing'] }))
    ).rejects.toThrow(/Unknown host project/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('lets a lead create a worker bound to one of its host projects', async () => {
    const host = makeHost()
    const result = await host.call({
      botToken: 'tok-lead',
      name: '项目助手',
      seed: { purpose: '跟进 p1' },
      projectId: 'p1'
    })
    expect(result.bot).toMatchObject({
      name: '项目助手',
      projectId: 'p1',
      createdBy: { botId: 'lead-1', role: 'lead', name: '项目TL' }
    })
    expect(result.bot.memoryRole).toBeUndefined()
    expect(result.bot.hostProjects).toBeUndefined()
    expect(host.created[0]?.input).toMatchObject({ projectId: 'p1' })
    expect(host.created[0]?.input.memoryRole).toBeUndefined()
  })

  it.each<[string, Record<string, unknown>]>([
    ['a standalone bot (no project)', {}],
    ['a project outside hostProjects', { projectId: 'p2' }],
    ['a lead role', { projectId: 'p1', memoryRole: 'lead' }],
    ['host projects', { projectId: 'p1', hostProjects: ['p1'] }]
  ])('refuses a lead creating %s', async (_label, overrides) => {
    const host = makeHost()
    await expect(
      host.call({
        botToken: 'tok-lead',
        name: '越权助手',
        seed: { purpose: '越权' },
        ...overrides
      })
    ).rejects.toThrow(/project TL|host projects/i)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })

  it('strictly refuses offer, share, import, takeover, workspace, createdBy and root fields', () => {
    const base = { name: '严格', seed: { purpose: '测试' } }
    for (const extra of [
      { fromOffer: { botId: 'root-1', offerId: 'o1' } },
      { fromShare: { reviewId: 'r', toolIds: [] } },
      { fromTemplate: { id: 'support', skills: [] } },
      { importFrom: { app: 'openclaw', path: '/tmp/x' } },
      { takingOver: true },
      { handOff: [{ id: 'w1', name: 'w' }] },
      { workspace: '/tmp/x' },
      { createdBy: { botId: 'root-1', role: 'root', name: 'x', at: 1 } },
      { memoryRole: 'root' },
      { botToken: 'tok-root', root: true }
    ]) {
      expect(BotCreateByTlRequest.safeParse({ ...base, ...extra }).success).toBe(false)
    }
  })

  it('refuses a name another bot already holds', async () => {
    const host = makeHost()
    await expect(host.call(rootParams({ name: '工人' }))).rejects.toThrow(/already exists/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })
})

describe('bots.createByTl quotas', () => {
  it('counts a TL’s living bots and frees the slot when one is deleted', async () => {
    const created = makeTestBot({
      id: 'made-1',
      name: '旧助手',
      createdBy: { botId: 'root-1', role: 'root', name: '总管家', at: 1 }
    })
    const host = makeHost({
      bots: [rootBot(), leadBot(), workerBot(), created],
      settings: {
        botsTlCreateMaxLivePerTl: 1,
        botsTlCreateMaxPerTlPerDay: 100,
        botsTlCreateMaxTotalBots: 100
      }
    })
    await expect(host.call(rootParams())).rejects.toThrow(/over quota/)
    await expect(host.call(rootParams())).rejects.toThrow(/Settings → Bots/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
    host.bots.splice(host.bots.indexOf(created), 1)
    await expect(host.call(rootParams())).resolves.toMatchObject({ bot: { name: '新助手' } })
  })

  it('keeps the rolling 24h count after a bot is deleted and drops it after 24h', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const host = makeHost({
      settings: {
        botsTlCreateMaxLivePerTl: 100,
        botsTlCreateMaxPerTlPerDay: 1,
        botsTlCreateMaxTotalBots: 100
      }
    })
    const first = await host.call(rootParams())
    const made = first.bot
    host.bots.splice(host.bots.indexOf(made), 1)
    await expect(host.call(rootParams({ name: '第二次' }))).rejects.toThrow(/over quota/)
    expect(host.runtime.parts.bots.records.create).toHaveBeenCalledTimes(1)
    vi.setSystemTime(1_700_000_000_000 + 24 * 60 * 60 * 1000 + 1)
    await expect(host.call(rootParams({ name: '第二次' }))).resolves.toMatchObject({
      bot: { name: '第二次' }
    })
  })

  it('enforces the host-wide bot cap, and the temporary override allows creation while still recording it', async () => {
    const host = makeHost({
      settings: {
        botsTlCreateMaxTotalBots: 3,
        botsTlCreateMaxLivePerTl: 100,
        botsTlCreateMaxPerTlPerDay: 100
      }
    })
    await expect(host.call(rootParams())).rejects.toThrow(/this computer has 3\/3 bots/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
    host.settings.botsTlCreateAllowOverQuota = true
    const result = await host.call(rootParams())
    expect(result.bot.createdBy).toMatchObject({ botId: 'root-1', role: 'root' })
    expect(await host.ledger.countForTl('root-1')).toBe(1)
    expect(sendToChat).toHaveBeenCalledTimes(1)
  })

  it('applies changed settings immediately', async () => {
    const host = makeHost({
      settings: {
        botsTlCreateMaxLivePerTl: 1,
        botsTlCreateMaxPerTlPerDay: 100,
        botsTlCreateMaxTotalBots: 100
      }
    })
    await host.call(rootParams())
    await expect(host.call(rootParams({ name: '第二个' }))).rejects.toThrow(/over quota/)
    host.settings.botsTlCreateMaxLivePerTl = 2
    await expect(host.call(rootParams({ name: '第二个' }))).resolves.toMatchObject({
      bot: { name: '第二个' }
    })
  })

  it('serializes concurrent creations under the live limit and keeps the ledger count accurate', async () => {
    const host = makeHost({
      settings: {
        botsTlCreateMaxLivePerTl: 3,
        botsTlCreateMaxPerTlPerDay: 10,
        botsTlCreateMaxTotalBots: 100
      }
    })
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) => host.call(rootParams({ name: `并发-${index}` })))
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(3)
    const live = host.bots.filter(
      (bot) => bot.createdBy && 'botId' in bot.createdBy && bot.createdBy.botId === 'root-1'
    )
    expect(live).toHaveLength(3)
    expect(await host.ledger.countForTl('root-1')).toBe(3)
  })

  it('serializes concurrent creations under the rolling 24h limit', async () => {
    const host = makeHost({
      settings: {
        botsTlCreateMaxLivePerTl: 100,
        botsTlCreateMaxPerTlPerDay: 2,
        botsTlCreateMaxTotalBots: 100
      }
    })
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, index) => host.call(rootParams({ name: `每日-${index}` })))
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    expect(await host.ledger.countForTl('root-1')).toBe(2)
  })

  it('serializes concurrent owner creations under the global bot cap', async () => {
    const host = makeHost({
      bots: [rootBot()],
      settings: {
        botsTlCreateMaxTotalBots: 3,
        botsTlCreateMaxLivePerTl: 100,
        botsTlCreateMaxPerTlPerDay: 100
      }
    })
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, index) =>
        host.call({ name: `主人-${index}`, seed: { purpose: '并发' } })
      )
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    expect(host.bots).toHaveLength(3)
  })
})

describe('bots.createByTl review hardening', () => {
  it('strictly checks projects when the catalog is empty, and skips only when it is unavailable', async () => {
    const empty = makeHost({ projects: [] })
    await expect(empty.call(rootParams({ projectId: 'p1' }))).rejects.toThrow(/Unknown project p1/)
    await expect(
      empty.call(rootParams({ name: 'Lead', memoryRole: 'lead', hostProjects: ['p1'] }))
    ).rejects.toThrow(/Unknown host project p1/)
    await expect(
      empty.call({
        botToken: 'tok-lead',
        name: 'Lead worker',
        seed: { purpose: 'x' },
        projectId: 'p1'
      })
    ).rejects.toThrow(/Unknown project p1/)
    const unavailable = makeHost({ projects: null })
    const result = await unavailable.call(rootParams({ projectId: 'whatever' }))
    expect(result.bot.projectId).toBe('whatever')
  })

  it('still finishes kickoff and notices when demoting a prior lead fails', async () => {
    const host = makeHost()
    host.runtime.parts.bots.records.update.mockRejectedValueOnce(new Error('demote failed'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await host.call(
      rootParams({ memoryRole: 'lead', hostProjects: ['p1'], projectId: 'p1' })
    )
    expect(result.bot.memoryRole).toBe('lead')
    expect(sendToChat).toHaveBeenCalledTimes(1)
    expect(host.runtime.parts.bots.notifyBotCreatedByTl).toHaveBeenCalledWith(result.bot)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('could not demote'),
      expect.anything()
    )
  })

  it('keeps createdBy through bot updates and record reload', async () => {
    const host = makeHost()
    const { bot } = await host.call(rootParams())
    const updated = applyBotUpdates(bot, { name: '改名' })
    const reloaded = partitionPersistedBots(JSON.parse(JSON.stringify([updated])), []).bots[0]
    expect(reloaded?.name).toBe('改名')
    expect(reloaded?.createdBy).toEqual(bot.createdBy)
    const ownerHost = makeHost()
    const owned = (await ownerHost.call({ name: 'Owner', seed: { purpose: 'x' } })).bot
    const ownerReloaded = partitionPersistedBots(JSON.parse(JSON.stringify([owned])), []).bots[0]
    expect(ownerReloaded?.createdBy).toEqual({ kind: 'owner', at: expect.any(Number) })
  })

  it('does not relax bots.create ownerOnly for agent callers', async () => {
    const host = makeHost()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bots.create reads only runtime.bots.assertEnabled and the caller identity before refusing.
    const context = { runtime: host.runtime, caller: LOCAL_CLI_RPC_CALLER } as unknown as RpcContext
    await expect(
      BOT_CREATE_METHOD.handler(BOT_CREATE_METHOD.params.parse({ name: '直接创建' }), context)
    ).rejects.toThrow(/--offer/)
    expect(host.runtime.parts.bots.records.create).not.toHaveBeenCalled()
  })
})
