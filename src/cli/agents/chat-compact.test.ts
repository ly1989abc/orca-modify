import { afterEach, expect, it, vi } from 'vitest'
import { RuntimeClientError } from '../runtime/connection/types'
import { CHAT_HANDLERS } from './chat'

const SESSION = '3540ecf3-47c3-4876-b825-81bf5d6b3595'

function clientWith(result: unknown, options: { isRemote?: boolean } = {}) {
  const call = vi.fn(async () => ({ id: 'rpc-1', ok: true, result }))
  return {
    call,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only call, isRemote and environmentSelector
    client: { call, isRemote: options.isRemote ?? false, environmentSelector: 'build-box' } as never
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('compacts the named chat and forwards --idle', async () => {
  const { call, client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'completed',
    started: true
  })
  await CHAT_HANDLERS['chat compact']!({
    flags: new Map<string, string | boolean>([
      ['session', `orca_session_id:${SESSION}`],
      ['idle', true]
    ]),
    client,
    cwd: '/',
    json: true
  })
  expect(call).toHaveBeenCalledWith('agentSession.compact', { sessionId: SESSION, idle: true })
})

it('does not send --idle when omitted', async () => {
  const { call, client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'completed',
    started: true
  })
  await CHAT_HANDLERS['chat compact']!({
    flags: new Map<string, string | boolean>([['session', SESSION]]),
    client,
    cwd: '/',
    json: true
  })
  expect(call).toHaveBeenCalledWith('agentSession.compact', { sessionId: SESSION })
})

it('reports an already compacted chat without failing', async () => {
  const lines: string[] = []
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
  const { client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'skipped',
    started: false,
    alreadyCompacted: true,
    reason: 'alreadyCompacted',
    message: 'This chat was already compacted for its latest turn.'
  })
  await CHAT_HANDLERS['chat compact']!({
    flags: new Map<string, string | boolean>([['session', SESSION]]),
    client,
    cwd: '/',
    json: false
  })
  expect(lines.join('\n')).toContain('already compacted')
})

it('refuses a chat that is not idle with the host sentence', async () => {
  const { client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'skipped',
    started: false,
    reason: 'turnActive',
    message: 'This chat is still working; wait for its turn to finish.'
  })
  await expect(
    CHAT_HANDLERS['chat compact']!({
      flags: new Map<string, string | boolean>([['session', SESSION]]),
      client,
      cwd: '/',
      json: true
    })
  ).rejects.toThrow('This chat is still working; wait for its turn to finish.')
})

it('reports an unconfirmed compaction as a failure', async () => {
  const { client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'unknown',
    started: true,
    error: 'The command may not have run.'
  })
  await expect(
    CHAT_HANDLERS['chat compact']!({
      flags: new Map<string, string | boolean>([['session', SESSION]]),
      client,
      cwd: '/',
      json: true
    })
  ).rejects.toThrow('The command may not have run.')
})

it('refuses a refused compaction with the host sentence', async () => {
  const { client } = clientWith({
    command: 'compact',
    source: 'cli',
    state: 'skipped',
    started: false,
    reason: 'refused',
    message: 'Stop background tasks before using this command.',
    error: 'Stop background tasks before using this command.'
  })
  await expect(
    CHAT_HANDLERS['chat compact']!({
      flags: new Map<string, string | boolean>([['session', SESSION]]),
      client,
      cwd: '/',
      json: true
    })
  ).rejects.toThrow('Stop background tasks before using this command.')
})

it('names an older host that cannot compact chats', async () => {
  const call = vi.fn(async () => {
    throw new RuntimeClientError('method_not_found', 'Unknown method: agentSession.compact')
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only call, isRemote and environmentSelector
  const client = { call, isRemote: false, environmentSelector: 'build-box' } as never
  await expect(
    CHAT_HANDLERS['chat compact']!({
      flags: new Map<string, string | boolean>([['session', SESSION]]),
      client,
      cwd: '/',
      json: true
    })
  ).rejects.toThrow(
    "This Orca host doesn't have `orca chat compact` yet. Update Orca on build-box."
  )
})

it('requires --session on a paired host', async () => {
  const { call, client } = clientWith({}, { isRemote: true })
  await expect(
    CHAT_HANDLERS['chat compact']!({
      flags: new Map<string, string | boolean>(),
      client,
      cwd: '/',
      json: true
    })
  ).rejects.toThrow('Missing required --session')
  expect(call).not.toHaveBeenCalled()
})
