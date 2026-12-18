import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_SET_HANDLERS } from './bot-set'

async function runSet(flags: [string, string | boolean][]) {
  const calls: { method: string; params: Record<string, unknown> | undefined }[] = []
  const bot = { id: 'bot-1', name: 'Helper', agent: 'claude', hostProjects: [] }
  const call = async (method: string, params?: Record<string, unknown>) => {
    calls.push({ method, params })
    if (method === 'bots.list') {
      return { result: { bots: [bot], threadReplies: false } }
    }
    if (method === 'bots.update') {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test builds the expected update shape and reads its memoryRole.
      const updates = params?.updates as { memoryRole?: string }
      return {
        result: {
          bot: { ...bot, ...(updates.memoryRole ? { memoryRole: updates.memoryRole } : {}) }
        }
      }
    }
    throw new Error(`unexpected ${method}`)
  }
  let failure: unknown = null
  try {
    await BOT_SET_HANDLERS['bot set']({
      flags: new Map<string, string | boolean>([
        ['bot', 'Helper'],
        ['memory-role', 'lead'],
        ...flags
      ]),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bot set uses only client.call.
      client: { call } as never,
      cwd: '/',
      json: true,
      rawArgs: []
    })
  } catch (error) {
    failure = error
  }
  return { calls, failure }
}

beforeEach(() => {
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, undefined)
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('orca bot set with a bot run token', () => {
  it('sends the injected bot token with bots.update so the host can refuse sensitive fields', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', 'tok-1')
    const { calls, failure } = await runSet([])
    expect(failure).toBeNull()
    expect(calls.find((call) => call.method === 'bots.update')?.params).toEqual({
      botId: 'bot-1',
      updates: { memoryRole: 'lead' },
      botToken: 'tok-1'
    })
  })

  it('omits botToken for the owner’s own terminal', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', undefined)
    const { calls, failure } = await runSet([])
    expect(failure).toBeNull()
    expect(calls.find((call) => call.method === 'bots.update')?.params).toEqual({
      botId: 'bot-1',
      updates: { memoryRole: 'lead' }
    })
  })

  it('sends callerSessionId with the bot token when run from a chat', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', 'tok-1')
    vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'session-1')
    const { calls, failure } = await runSet([])
    expect(failure).toBeNull()
    expect(calls.find((call) => call.method === 'bots.update')?.params).toEqual({
      botId: 'bot-1',
      updates: { memoryRole: 'lead' },
      botToken: 'tok-1',
      callerSessionId: 'session-1'
    })
  })

  it('sends callerSessionId without a token when a bot run has no injected token', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', undefined)
    vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'session-1')
    const { calls, failure } = await runSet([])
    expect(failure).toBeNull()
    expect(calls.find((call) => call.method === 'bots.update')?.params).toEqual({
      botId: 'bot-1',
      updates: { memoryRole: 'lead' },
      callerSessionId: 'session-1'
    })
  })
})
