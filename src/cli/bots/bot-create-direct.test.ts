import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import { BOT_TEMPLATES } from '../../shared/bots/create/bot-templates'
import type { RuntimeRequestSelection } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { BOT_CREATE_HANDLERS } from './bot-create'

/** `orca bot create --direct …` against a host advertising `capabilities`; what it sent, if anything. */
async function directOn(capabilities: string[], flags: [string, string | boolean][]) {
  const sent: { method: string; params: unknown }[] = []
  const call = async (
    method: string,
    params: unknown,
    options?: { requestSelection?: RuntimeRequestSelection }
  ) => {
    // As the transport does: the host's status picks what goes out, or refuses before anything does.
    const payload = options?.requestSelection?.paramsForStatus({ capabilities }) ?? params
    sent.push({ method, params: payload })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake host reads only the fields the command sends, each optional.
    const body = payload as {
      name?: string
      memoryRole?: string
      hostProjects?: string[]
      projectId?: string
    }
    return {
      result: {
        bot: {
          id: 'bot-new',
          name: body.name ?? 'Bot',
          agent: 'claude',
          ...(body.memoryRole ? { memoryRole: body.memoryRole } : {}),
          ...(body.hostProjects ? { hostProjects: body.hostProjects } : {}),
          ...(body.projectId ? { projectId: body.projectId } : {})
        }
      }
    }
  }
  const failure = await BOT_CREATE_HANDLERS['bot create']({
    flags: new Map<string, string | boolean>([['direct', true], ...flags]),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: direct uses only client.call.
    client: { call } as never,
    cwd: '/',
    json: true,
    rawArgs: []
  }).then(
    () => null,
    (error: unknown) => error
  )
  return { sent, failure }
}

beforeEach(() => {
  vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', 'tok-1')
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, undefined)
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const BASE: [string, string | boolean][] = [
  ['name', '设计评审'],
  ['purpose', '评审设计稿']
]

describe('orca bot create --direct', () => {
  it('sends the bot token, seed and role fields only after the host advertises the capability', async () => {
    const { sent, failure } = await directOn(
      [BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY],
      [
        ...BASE,
        ['watches', '设计稿'],
        ['does', '给出可执行意见'],
        ['reports', '每周五'],
        ['agent', 'claude'],
        ['model', 'claude-sonnet-5-5'],
        ['effort', 'high'],
        ['project', 'p1'],
        ['memory-role', 'lead'],
        ['host-project', `p1${REPEATED_FLAG_SEPARATOR}p2`]
      ]
    )
    expect(failure).toBeNull()
    expect(sent).toEqual([
      {
        method: 'bots.createByTl',
        params: {
          name: '设计评审',
          seed: {
            purpose: '评审设计稿',
            watches: '设计稿',
            does: '给出可执行意见',
            reports: '每周五'
          },
          agent: 'claude',
          launch: { model: 'claude-sonnet-5-5', options: { effort: 'high' } },
          projectId: 'p1',
          memoryRole: 'lead',
          hostProjects: ['p1', 'p2'],
          botToken: 'tok-1'
        }
      }
    ])
  })

  it('sends callerSessionId alongside the bot token when run from a chat', async () => {
    vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'session-1')
    const { sent, failure } = await directOn([BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY], BASE)
    expect(failure).toBeNull()
    expect(sent[0]?.params).toMatchObject({
      name: '设计评审',
      botToken: 'tok-1',
      callerSessionId: 'session-1'
    })
  })

  it('omits botToken and callerSessionId when the owner runs it from their own terminal', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', undefined)
    const { sent, failure } = await directOn([BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY], BASE)
    expect(failure).toBeNull()
    expect(sent[0]?.params).not.toHaveProperty('botToken')
    expect(sent[0]?.params).not.toHaveProperty('callerSessionId')
    expect(sent[0]?.params).toMatchObject({
      name: '设计评审',
      seed: { purpose: '评审设计稿' }
    })
  })

  it('sends nothing to a host without the capability and gives a readable error', async () => {
    const { sent, failure } = await directOn([], BASE)
    expect(sent).toEqual([])
    expect(failure).toMatchObject({
      code: 'incompatible_runtime',
      message: expect.stringContaining('--offer')
    })
  })

  it('fills name, purpose and seed fields from --template', async () => {
    const template = BOT_TEMPLATES[0]!
    const { sent, failure } = await directOn(
      [BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY],
      [['template', template.id]]
    )
    expect(failure).toBeNull()
    expect(sent[0]?.params).toMatchObject({
      name: template.name,
      seed: {
        purpose: template.line,
        watches: template.watches,
        does: template.does,
        reports: template.reports,
        templateId: template.id
      }
    })
  })

  it.each<[string, [string, string | boolean][], RegExp]>([
    ['both --offer and --direct', [['offer', true]], /either --direct or --offer/],
    ['--on', [...BASE, ['on', 'saved-server']], /--on is not supported/],
    ['--worktree', [...BASE, ['worktree', 'id:w1']], /--worktree/],
    ['--memory-role root', [...BASE, ['memory-role', 'root']], /cannot create a root bot/],
    ['an unknown role', [...BASE, ['memory-role', 'owner']], /lead or worker/],
    ['a blank project', [...BASE, ['project', '  ']], /--project requires/]
  ])('refuses %s before sending', async (_label, flags, message) => {
    const { sent, failure } = await directOn([BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY], flags)
    expect(sent).toEqual([])
    expect(failure).toMatchObject({
      code: 'invalid_argument',
      message: expect.stringMatching(message)
    })
  })

  it('still tells a bare `bot create` to use --offer or --direct', async () => {
    const failure = await BOT_CREATE_HANDLERS['bot create']({
      flags: new Map(),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: refuses before calling the client.
      client: {} as never,
      cwd: '/',
      json: true,
      rawArgs: []
    }).then(
      () => null,
      (error: unknown) => error
    )
    expect(failure).toMatchObject({
      code: 'invalid_argument',
      message: expect.stringMatching(/--offer.*--direct/)
    })
  })
})
