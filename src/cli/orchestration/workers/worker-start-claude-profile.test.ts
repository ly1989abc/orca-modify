import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ORCA_AGENT_SESSION_ID_ENV } from '#shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { RuntimeClientError } from '../../runtime/connection/types'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'

beforeEach(() => {
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, undefined)
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function runStart(extraFlags: [string, string][] = []) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const client = {
    isRemote: false,
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'orchestration.workerStart') {
        return { result: { dispatchId: 'dispatch:1', taskId: 'task:1', state: 'ready' } }
      }
      throw new Error(`unexpected ${method}`)
    }
  }
  let failure: unknown = null
  try {
    await ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']({
      flags: new Map<string, string | boolean>([
        ['agent', 'claude'],
        ['task', 'task:1'],
        ['from', 'term_fixture'],
        ...extraFlags
      ]),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler only calls client.call and reads isRemote.
      client: client as never,
      cwd: '/',
      json: true
    })
  } catch (error) {
    failure = error
  }
  return { calls, failure }
}

it('passes --claude-profile through to orchestration.workerStart', async () => {
  const { calls, failure } = await runStart([['claude-profile', 'dev-worker']])
  expect(failure).toBeNull()
  expect(calls.find((call) => call.method === 'orchestration.workerStart')?.params).toMatchObject({
    agent: 'claude',
    task: 'task:1',
    from: 'term_fixture',
    claudeProfile: 'dev-worker'
  })
})

it('omits claudeProfile when the flag is absent and refuses an unknown profile', async () => {
  const absent = await runStart()
  expect(absent.failure).toBeNull()
  expect(
    absent.calls.find((call) => call.method === 'orchestration.workerStart')?.params
  ).not.toHaveProperty('claudeProfile')

  const invalid = await runStart([['claude-profile', 'super-worker']])
  expect(invalid.failure).toBeInstanceOf(RuntimeClientError)
  if (!(invalid.failure instanceof RuntimeClientError)) {
    throw new Error('expected an invalid_argument refusal')
  }
  expect(invalid.failure.code).toBe('invalid_argument')
  expect(invalid.calls).toEqual([])
})
