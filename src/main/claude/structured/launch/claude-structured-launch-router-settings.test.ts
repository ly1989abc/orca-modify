import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { createClaudeStructuredLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition.test-support'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import { claudeStructuredSpawnOptions } from './claude-structured-spawn-options'

const GATEWAY = 'http://127.0.0.1:19974'
const SESSION = 'sess-router-launch'
const tempDirs: string[] = []
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'claude-router-launch-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function resolveLaunch(input: {
  routerEnv?: Record<string, string>
  launchEnv?: Record<string, string>
  launchArgs?: string[]
  readOnlySession?: () => 'reply-only' | null
}) {
  const claudeDir = await tempDir()
  const record = agentSessionRecordFixture({
    sessionId: SESSION,
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: claudeDir }
  })
  const routerEnv = input.routerEnv
  const resolve = createClaudeStructuredLaunchResolver({
    store: { getRecord: () => record, pinLaunchDirectory: async () => record },
    resolveWorkspacePath: async () => claudeDir,
    resolveInheritedEnv: async () => ({ PATH: '/usr/bin:/bin' }),
    ...(input.launchEnv ? { resolveEnv: () => input.launchEnv } : {}),
    resolveToolServers: async () => SessionMcpTools.none,
    resolveLaunchArgs: () => input.launchArgs ?? [],
    resolveCommand: async () => ({ command: '/usr/bin/claude', prefixArgs: [] }),
    resolveAuthPolicy: () => ({ account: 'system' }),
    resolveRouterEnv: async () => routerEnv ?? {},
    ...(input.readOnlySession ? { readOnlySession: input.readOnlySession } : {})
  })
  return resolve({
    identity: {
      sessionId: SESSION,
      workspaceId: 'workspace-1',
      hostId: 'local',
      agent: 'claude',
      providerHandle: null
    }
  })
}

it('puts the online router gateway into the Claude launch flag settings', async () => {
  const launch = await resolveLaunch({ routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } })

  expect(launch.options.settings).toEqual({ env: { ANTHROPIC_BASE_URL: GATEWAY } })
})

it('puts the offline direct fallback into the Claude launch flag settings', async () => {
  const direct = 'https://direct.example.test'
  const launch = await resolveLaunch({ routerEnv: { ANTHROPIC_BASE_URL: direct } })

  expect(launch.options.settings).toEqual({ env: { ANTHROPIC_BASE_URL: direct } })
})

it('leaves Claude launch settings alone when the router is unconfigured', async () => {
  const launch = await resolveLaunch({})

  expect(launch.options.settings).toBeUndefined()
})

it('keeps the explicit agent overlay base url in the Claude launch flag settings', async () => {
  const overlay = 'https://overlay.example.test'
  const launch = await resolveLaunch({
    routerEnv: { ANTHROPIC_BASE_URL: GATEWAY },
    launchEnv: { ANTHROPIC_BASE_URL: overlay }
  })

  expect(launch.options.settings).toEqual({ env: { ANTHROPIC_BASE_URL: overlay } })
})

it('merges the router override into configured --settings without dropping its fields', async () => {
  const launch = await resolveLaunch({
    routerEnv: { ANTHROPIC_BASE_URL: GATEWAY },
    launchArgs: ['--settings', JSON.stringify({ fastMode: true, env: { FOO: 'configured' } })]
  })

  expect(launch.options.settings).toEqual({
    fastMode: true,
    env: { ANTHROPIC_BASE_URL: GATEWAY, FOO: 'configured' }
  })
  expect(launch.options.extraArgs?.settings).toContain('"fastMode":true')
})

it('keeps read-only launch settings while adding the router env', async () => {
  const launch = await resolveLaunch({
    routerEnv: { ANTHROPIC_BASE_URL: GATEWAY },
    readOnlySession: () => 'reply-only'
  })

  expect(launch.options.settings).toEqual({
    disableAllHooks: true,
    env: { ANTHROPIC_BASE_URL: GATEWAY }
  })
})

it('keeps the router settings overlay when saved fast mode adds its own flag settings', async () => {
  const launch = await resolveLaunch({ routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } })

  const spawn = claudeStructuredSpawnOptions({
    launch: { options: launch.options, resumesTranscript: true },
    saved: { fastMode: 'true' },
    effortFlag: 'unsupported',
    flagSettingsControl: 'unsupported'
  })

  expect(spawn.sdkOptions.settings).toEqual({
    env: { ANTHROPIC_BASE_URL: GATEWAY },
    fastMode: true
  })
})
