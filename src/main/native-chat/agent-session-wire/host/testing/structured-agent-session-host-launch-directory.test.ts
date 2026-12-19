import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionExecutionLocation } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import { createTestParams } from './structured-agent-session-create.test-fixture'
import {
  hostTestAttachParams,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'

const BOT_HOME_LOCATION: AgentSessionExecutionLocation = {
  executionHostId: 'local',
  wslDistro: null,
  workspaceId: 'folder:home-1',
  workspaceKind: 'folder'
}
const CLAUDE_HOME = { variable: 'CLAUDE_CONFIG_DIR', path: '/fixture/claude' } as const

let rig: QueuedMessageTestRig | undefined
const roots: string[] = []

afterEach(async () => {
  await rig?.dispose()
  rig = undefined
  while (roots.length) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

describe('a bot chat pinned to its launch directory', () => {
  it('persists hostLaunchDirectory on the record for both founding create and fresh attach', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'orca-bot-launch-'))
    roots.push(workspace)
    rig = await createQueuedMessageTestRig({
      agent: 'claude',
      sessionId: 'home-chat',
      restartable: true,
      location: BOT_HOME_LOCATION
    })

    const created = await rig.host.create(
      QUEUED_RIG_CALLER,
      createTestParams(
        undefined,
        {
          provider: 'claude',
          agent: 'claude',
          accountHome: CLAUDE_HOME,
          location: BOT_HOME_LOCATION
        },
        'created-chat'
      ),
      { hostLaunchDirectory: workspace }
    )
    expect(created).toMatchObject({ ok: true })
    expect(rig.store.getRecord('created-chat')?.launchDirectory).toBe(workspace)

    const attached = await rig.host.attach(
      QUEUED_RIG_CALLER,
      hostTestAttachParams(null, {
        provider: 'claude',
        agent: 'claude',
        accountHome: CLAUDE_HOME,
        location: BOT_HOME_LOCATION,
        providerHandle: undefined,
        envelope: {
          sessionId: 'attached-chat',
          clientOperationId: hostTestOperationId(),
          expectedRuntimeFence: null,
          payloadFingerprint: ''
        }
      }),
      { hostLaunchDirectory: workspace }
    )
    expect(attached).toMatchObject({ ok: true })
    expect(rig.store.getRecord('attached-chat')?.launchDirectory).toBe(workspace)
  })
})
