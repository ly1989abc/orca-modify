import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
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
      resolveWorkerModelFallback: async () => ['model-b', 'model-a', 'model-c', 'model-b']
    }
  )

  expect(launch.options.fallbackModel).toBe('model-b,model-c')
  expect(launch.options.model).toBeUndefined()
  expect(launch.options.resume).toBeUndefined()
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
})
