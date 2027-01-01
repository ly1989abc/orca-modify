import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { claudeStructuredSpawnOptions } from './claude-structured-spawn-options'
import { resolveClaudeLaunchPartFixture } from './claude-structured-launch-part.test-fixture'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

it('passes a worker’s deduped fallback candidate chain to Claude and keeps the same launch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-worker-fallback-'))
  roots.push(root)
  const record = agentSessionRecordFixture({
    sessionId: 'worker-fallback-1',
    options: { model: 'model-a' },
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: join(root, 'claude') }
  })
  const { launch } = await resolveClaudeLaunchPartFixture(
    record,
    { cwd: root, providerHandle: null },
    {
      resolveWorkerModelFallback: async () => ({
        worker: true,
        fallbackModels: ['model-b', 'model-a', 'model-c', 'model-b']
      })
    }
  )

  expect(launch.options.fallbackModel).toBe('model-b,model-c')
  expect(launch.options.model).toBeUndefined()
  expect(launch.options.resume).toBeUndefined()
  expect(launch.workerModelFallback).toEqual({})
})

it('leaves fallback unset when no candidate chain is available', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-worker-fallback-none-'))
  roots.push(root)
  const record = agentSessionRecordFixture({
    sessionId: 'worker-fallback-2',
    options: { model: 'model-a' },
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: join(root, 'claude') }
  })
  const { launch } = await resolveClaudeLaunchPartFixture(record, {
    cwd: root,
    providerHandle: null
  })

  expect(launch.options.fallbackModel).toBeUndefined()
  expect(launch.workerModelFallback).toBeUndefined()
})

it('passes the configured Claude agent name to candidate selection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-worker-agent-'))
  roots.push(root)
  const record = agentSessionRecordFixture({
    sessionId: 'worker-fallback-3',
    options: { model: 'model-a' },
    launchArgs: ['--agent', 'code-verifier'],
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: join(root, 'claude') }
  })
  let received: string | undefined
  const { launch } = await resolveClaudeLaunchPartFixture(
    record,
    { cwd: root, providerHandle: null },
    {
      resolveWorkerModelFallback: async ({ agentName }) => {
        received = agentName
        return { worker: true, fallbackModels: [] }
      }
    }
  )

  expect(received).toBe('code-verifier')
  expect(launch.workerModelFallback).toEqual({})
})

it('starts a cooled worker primary on the next candidate instead of the saved model', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-worker-cooled-'))
  roots.push(root)
  const record = agentSessionRecordFixture({
    sessionId: 'worker-fallback-4',
    options: { model: 'model-a' },
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: join(root, 'claude') }
  })
  const { launch } = await resolveClaudeLaunchPartFixture(
    record,
    { cwd: root, providerHandle: null },
    {
      resolveWorkerModelFallback: async () => ({
        worker: true,
        primaryModel: 'model-b',
        fallbackModels: ['model-c']
      })
    }
  )

  expect(launch.workerModelFallback).toEqual({ primaryModel: 'model-b' })
  expect(launch.options.fallbackModel).toBe('model-c')
  const spawn = claudeStructuredSpawnOptions({
    launch,
    saved: record.options,
    effortFlag: 'supported',
    flagSettingsControl: 'supported'
  })
  expect(spawn.sdkOptions.model).toBe('model-b')
  expect(spawn.options.get('model')).toBe('model-b')
  expect(spawn.worker).toBe(true)
})
