import { afterEach, expect, it, vi } from 'vitest'
import type { Bot } from '#shared/bot-types'
import { makeTestBot } from '../core/bot.test-fixture'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { startBotSession } from './bot-chat-session'

const createdArgs = vi.hoisted((): Record<string, unknown>[] => [])

vi.mock(
  '../../runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create-lazy',
  () => ({
    createStructuredAgentSessionForWorktreeLazily: async (input: Record<string, unknown>) => {
      createdArgs.push(input)
      return { ok: true }
    }
  })
)

afterEach(() => {
  setStructuredAgentSessionHost(null)
  createdArgs.splice(0)
  vi.restoreAllMocks()
})

function fakeRuntime(settings: Record<string, unknown>, resolvedPath = 'E:/resolved') {
  const recordActsFor = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplies only the runtime parts startBotSession reads.
  const runtime = {
    parts: {
      orchestration: {
        getOrchestrationDb: () => ({
          botConversationActsFor: { recordBotConversationActsFor: recordActsFor }
        })
      },
      host: {
        requireStore: () => ({
          getSettings: () => settings
        })
      },
      chatHost: { ensureStructuredAgentSessionHost: async () => {} },
      commands: {
        resolveRuntimeFileTarget: async () => ({
          worktree: { path: resolvedPath },
          executionHostId: 'local'
        })
      }
    }
  } as unknown as Parameters<typeof startBotSession>[0]
  return { runtime, recordActsFor }
}

function installHomeRecord(record: Record<string, unknown> | null) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplies only the store lookup reuseProjectMainChatCwd reads.
  setStructuredAgentSessionHost({
    deps: { store: { getRecord: (id: string) => (id === record?.sessionId ? record : null) } }
  } as unknown as Parameters<typeof setStructuredAgentSessionHost>[0])
}

const HOME = 'home-chat'
const BOT: Bot = makeTestBot({
  id: 'bot-1',
  agent: 'claude',
  chatSessionId: HOME,
  folderWorkspaceId: 'home'
})
const OWNER = { actsFor: [{ kind: 'owner' as const }] }

it('passes the Home Chat cwd to a side chat created through startBotSession when enabled', async () => {
  installHomeRecord({
    sessionId: HOME,
    launchDirectory: 'E:/works/orca-modify',
    location: { executionHostId: 'local', wslDistro: null, workspaceId: 'w1' }
  })
  const { runtime, recordActsFor } = fakeRuntime({ reuseProjectChatCwd: true })

  const sessionId = await startBotSession(runtime, BOT, {
    sessionId: 'side-chat-1',
    actsFor: OWNER,
    reuseProjectChatCwd: true
  })

  expect(sessionId).toBe('side-chat-1')
  expect(recordActsFor).toHaveBeenCalledWith('side-chat-1', OWNER)
  expect(createdArgs).toHaveLength(1)
  expect(createdArgs[0]).toMatchObject({
    hostLaunchDirectory: 'E:/works/orca-modify',
    worktree: 'id:folder:home'
  })
})

it('does not reuse the Home Chat cwd for a non-side chat or when the setting is off', async () => {
  installHomeRecord({
    sessionId: HOME,
    launchDirectory: 'E:/works/orca-modify',
    location: { executionHostId: 'local', wslDistro: null, workspaceId: 'w1' }
  })
  const off = fakeRuntime({ reuseProjectChatCwd: false }).runtime
  await startBotSession(off, BOT, { sessionId: 'side-chat-2', actsFor: OWNER })
  await startBotSession(off, BOT, {
    sessionId: 'side-chat-3',
    actsFor: OWNER,
    reuseProjectChatCwd: true
  })
  const on = fakeRuntime({ reuseProjectChatCwd: true }).runtime
  await startBotSession(on, BOT, { sessionId: 'side-chat-4', actsFor: OWNER })

  expect(createdArgs.map((args) => args.hostLaunchDirectory)).toEqual([
    undefined,
    undefined,
    undefined
  ])
})

it('resolves the Home Chat workspace path and rejects a Home Chat on another host', async () => {
  installHomeRecord({
    sessionId: HOME,
    location: { executionHostId: 'local', wslDistro: null, workspaceId: 'w1' }
  })
  const { runtime } = fakeRuntime({ reuseProjectChatCwd: true }, 'E:/resolved-home')
  await startBotSession(runtime, BOT, {
    sessionId: 'side-chat-5',
    actsFor: OWNER,
    reuseProjectChatCwd: true
  })
  installHomeRecord({
    sessionId: HOME,
    launchDirectory: 'E:/remote-path',
    location: { executionHostId: 'remote-1', wslDistro: null, workspaceId: 'w1' }
  })
  await startBotSession(runtime, BOT, {
    sessionId: 'side-chat-6',
    actsFor: OWNER,
    reuseProjectChatCwd: true
  })

  expect(createdArgs.map((args) => args.hostLaunchDirectory)).toEqual([
    'E:/resolved-home',
    undefined
  ])
})
