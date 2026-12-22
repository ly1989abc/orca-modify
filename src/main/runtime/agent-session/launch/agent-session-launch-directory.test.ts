import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionLaunchFolderMissing,
  resolveAgentSessionLaunchDirectory
} from './agent-session-launch-directory'
import { isAgentSessionPreSpawnError } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

function folderRecord(launchDirectory?: string): AgentSessionRecord {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  return {
    sessionId: 'chat-1',
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'folder:home-1',
      workspaceKind: 'folder'
    },
    ...(launchDirectory === undefined ? {} : { launchDirectory })
  } as AgentSessionRecord
}

describe('resolveAgentSessionLaunchDirectory', () => {
  const roots: string[] = []

  afterEach(async () => {
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  it('uses a pinned workspace directory as the launch cwd without re-resolving the workspace', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'orca-bot-launch-'))
    roots.push(workspace)
    const pinLaunchDirectory = vi.fn(async () => {
      throw new Error('must not repin')
    })
    const resolveWorkspacePath = vi.fn(async () => '/bots/home')

    await expect(
      resolveAgentSessionLaunchDirectory(
        { store: { pinLaunchDirectory }, resolveWorkspacePath },
        folderRecord(workspace)
      )
    ).resolves.toBe(workspace)
    expect(resolveWorkspacePath).not.toHaveBeenCalled()
    expect(pinLaunchDirectory).not.toHaveBeenCalled()
  })

  it('refuses a pinned workspace that disappeared instead of launching elsewhere', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-launch-'))
    roots.push(root)
    const missing = join(root, 'gone')
    const error = await resolveAgentSessionLaunchDirectory(
      {
        store: {
          pinLaunchDirectory: vi.fn(async () => folderRecord(missing))
        },
        resolveWorkspacePath: vi.fn(async () => '/bots/home')
      },
      folderRecord(missing)
    ).catch((caught: unknown) => caught)
    expect(isAgentSessionPreSpawnError(error)).toBe(true)
    expect(error).toMatchObject({ reason: 'launchFolderMissing' })
    expect(agentSessionLaunchFolderMissing(missing).message).toContain(missing)
  })
})
