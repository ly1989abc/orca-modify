import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/core/bot.test-fixture'
import { applyBotUpdates, type BotHostUpdates } from '../../../../shared/rpc-contract/bots-params'
import { BOT_TOKEN_ENDED } from '../../../bots/access/bot-of-caller'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import type { RpcContext } from '../core'
import { updateBot } from './bots-update'

afterEach(() => {
  vi.restoreAllMocks()
})

function makeContext(
  initial = makeTestBot({ id: 'self-1', name: 'Self', memoryRole: 'lead', hostProjects: ['p1'] })
) {
  let saved = initial
  const bots = [saved]
  const update = vi.fn(
    async (_id: string, edit: BotHostUpdates | ((bot: typeof saved) => BotHostUpdates | null)) => {
      const next = typeof edit === 'function' ? edit(saved) : edit
      saved = next ? { ...applyBotUpdates(saved, next), updatedAt: saved.updatedAt + 1 } : saved
      bots[0] = saved
      return saved
    }
  )
  vi.spyOn(botToolRelay, 'botOf').mockImplementation((token) =>
    token === 'tok-self' ? 'self-1' : null
  )
  const runtime = {
    parts: {
      bots: {
        records: {
          enabled: () => true,
          list: () => bots,
          update,
          workChoices: () => ({})
        },
        lookAround: {
          botOfLook: (sessionId: string) => (sessionId === 'sess-self' ? 'self-1' : null)
        }
      },
      host: { requireStore: () => ({ getSettings: () => ({}) }) }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: updateBot reads only runtime.parts.bots, runtime.parts.host and the caller identity, all supplied here.
  const context = { runtime } as unknown as RpcContext
  return { context, update, current: () => saved, bots }
}

describe('bots.update bot-token guard', () => {
  it.each<[string, BotHostUpdates]>([
    ['memoryRole', { memoryRole: 'root' }],
    ['hostProjects', { hostProjects: ['p1', 'p2'] }],
    ['projectId', { projectId: 'p2' }],
    ['workspace', { workspace: '/tmp/evil' }],
    ['skillProjects', { skillProjects: ['repo-1'] }],
    ['claudeProfile', { claudeProfile: 'dev-worker' }],
    ['projectSecretGrants', { projectSecretGrants: ['SECRET'] }]
  ])('refuses a bot caller changing %s', async (_label, updates) => {
    const { context, update } = makeContext()
    await expect(
      updateBot({ botId: 'self-1', botToken: 'tok-self', updates }, context)
    ).rejects.toThrow(/Ask your owner/)
    expect(update).not.toHaveBeenCalled()
  })

  it('still lets a bot caller change ordinary fields such as its name', async () => {
    const { context, update, current } = makeContext()
    const result = await updateBot(
      { botId: 'self-1', botToken: 'tok-self', updates: { name: 'Renamed' } },
      context
    )
    expect(update).toHaveBeenCalled()
    expect(result.bot.name).toBe('Renamed')
    expect(current().name).toBe('Renamed')
  })

  it.each<[string, { botToken?: string; callerSessionId?: string }]>([
    ['only a bot chat session (token dropped)', { callerSessionId: 'sess-self' }],
    [
      'a bot token with its matching chat session',
      { botToken: 'tok-self', callerSessionId: 'sess-self' }
    ],
    ['an empty token with a bot chat session', { botToken: '', callerSessionId: 'sess-self' }]
  ])('refuses sensitive changes from %s', async (_label, identity) => {
    const { context, update } = makeContext()
    await expect(
      updateBot({ botId: 'self-1', ...identity, updates: { memoryRole: 'root' } }, context)
    ).rejects.toThrow(/Ask your owner/)
    expect(update).not.toHaveBeenCalled()
  })

  it('still lets a session-marked bot change ordinary fields when its token is absent', async () => {
    const { context, update, current } = makeContext()
    const result = await updateBot(
      { botId: 'self-1', callerSessionId: 'sess-self', updates: { name: 'Renamed by session' } },
      context
    )
    expect(update).toHaveBeenCalled()
    expect(result.bot.name).toBe('Renamed by session')
    expect(current().name).toBe('Renamed by session')
  })

  it('lets the owner without a bot token change roles, projects and workspace', async () => {
    const { context, update, current } = makeContext()
    await updateBot(
      {
        botId: 'self-1',
        updates: {
          memoryRole: 'root',
          hostProjects: ['p1', 'p2'],
          workspace: '/tmp/ok',
          claudeProfile: 'dev-worker'
        }
      },
      context
    )
    expect(update).toHaveBeenCalled()
    expect(current()).toMatchObject({
      memoryRole: 'root',
      hostProjects: ['p1', 'p2'],
      workspace: '/tmp/ok',
      claudeProfile: 'dev-worker'
    })
  })

  it('refuses sensitive changes from an ended bot token', async () => {
    const { context, update } = makeContext()
    await expect(
      updateBot(
        { botId: 'self-1', botToken: 'tok-ended', updates: { memoryRole: 'root' } },
        context
      )
    ).rejects.toThrow(BOT_TOKEN_ENDED)
    expect(update).not.toHaveBeenCalled()
  })
})
