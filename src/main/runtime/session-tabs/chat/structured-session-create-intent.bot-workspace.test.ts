import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as appEnvironment from '../../../../shared/app-lifecycle/app-environment'
import type { AgentSessionAttachParams } from '../../../native-chat/agent-session-wire/acquisition/structured-agent-session-attach'
import { OrcaRuntimeService } from '../../orca-runtime'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

const HOME_ID = 'home-1'

class CreateIntentProbe extends OrcaRuntimeService {
  resolved: AgentSessionAttachParams & { hostLaunchDirectory?: string } = {
    envelope: {
      sessionId: 'chat-1',
      clientOperationId: 'op-1',
      expectedRuntimeFence: null,
      payloadFingerprint: ''
    },
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: `folder:${HOME_ID}`,
      workspaceKind: 'folder'
    },
    provider: 'claude',
    agent: 'claude',
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/claude' },
    runtimeKind: 'native'
  }

  protected override async resolveStructuredAgentSessionIntent(): Promise<
    AgentSessionAttachParams & { hostLaunchDirectory?: string }
  > {
    return this.resolved
  }

  createIntent(worktree: string, extra: { resumeFrom?: { providerSessionId: string } } = {}) {
    return this.resolveStructuredAgentSessionCreateIntent({
      envelope: { sessionId: 'chat-1', clientOperationId: 'op-1' },
      worktree,
      agent: 'claude',
      callerKey: 'client-1',
      ...extra
    })
  }
}

describe('new bot chat create intent picks the launch directory', () => {
  const roots: string[] = []
  let appRoot = ''

  beforeAll(async () => {
    appRoot = await mkdtemp(join(tmpdir(), 'orca-create-intent-app-'))
    roots.push(appRoot)
    const env: appEnvironment.AppEnvironment = {
      getPath: (name) => join(appRoot, name),
      getAppPath: () => appRoot,
      getVersion: () => '0.0.0',
      isPackaged: () => false,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    }
    vi.spyOn(appEnvironment, 'hasAppEnvironment').mockReturnValue(true)
    vi.spyOn(appEnvironment, 'getAppEnvironment').mockReturnValue(env)
  })

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    while (roots.length > 1) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  async function makeDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix))
    roots.push(dir)
    return dir
  }

  async function runIntent(options: {
    bot: { workspace?: string; projectId?: string }
    projects?: readonly { id: string; sourceRepoIds: string[]; members: [] }[] | unknown[]
    repos?: readonly { id: string; path: string; connectionId: null }[]
  }) {
    const botHome = join(appRoot, 'userData', 'bots', 'yard')
    await mkdir(botHome, { recursive: true })
    const botFolder = {
      id: HOME_ID,
      projectGroupId: 'group-1',
      name: 'Yard',
      folderPath: botHome,
      linkedTask: null,
      comment: '',
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 0,
      lastActivityAt: 0,
      createdAt: 0,
      updatedAt: 0
    }
    const store = {
      getFolderWorkspace: (id: string) => (id === HOME_ID ? botFolder : undefined),
      getBots: () => [{ folderWorkspaceId: HOME_ID, ...options.bot }],
      getProjects: () => options.projects ?? [],
      getRepos: () => options.repos ?? []
    }
    const runtime = new CreateIntentProbe(null)
    vi.spyOn(runtime, 'requireStore').mockReturnValue(store as never)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    vi.spyOn(runtime, 'resolveRuntimeFileTarget').mockResolvedValue({
      worktree: { id: `folder:${HOME_ID}`, path: botHome },
      executionHostId: 'local'
    } as never)
    return { runtime, botHome }
  }

  it('uses the bot workspace as hostLaunchDirectory', async () => {
    const workspace = await makeDir('orca-intent-workspace-')
    const { runtime } = await runIntent({ bot: { workspace } })
    const intent = await runtime.createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(workspace)
  })

  it('falls back to the bound project member repo when the configured workspace is invalid', async () => {
    const memberRepo = await makeDir('orca-intent-member-')
    const botHome = join(appRoot, 'userData', 'bots', 'yard')
    const { runtime } = await runIntent({
      bot: { workspace: join(botHome, 'missing'), projectId: 'p1' },
      projects: [
        { id: 'p1', sourceRepoIds: [], members: [{ id: 'm1', repoId: 'r1', kind: 'git' }] }
      ],
      repos: [{ id: 'r1', path: memberRepo, connectionId: null }]
    })
    const intent = await runtime.createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(memberRepo)
  })

  it('keeps a butler with no workspace or project in its home', async () => {
    const { runtime, botHome } = await runIntent({ bot: {} })
    const intent = await runtime.createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(botHome)
  })

  it('does not move an adopted conversation saved in the old bot home into the new workspace', async () => {
    const workspace = await makeDir('orca-intent-workspace-')
    const { runtime, botHome } = await runIntent({ bot: { workspace } })
    const intent = await runtime.createIntent(`id:folder:${HOME_ID}`, {
      resumeFrom: { providerSessionId: 'old-provider-session' }
    })
    // Adoption with adoption.folder === workspaceCwd (bot home) leaves hostLaunchDirectory unset;
    // the fallback must not force the old transcript into the new workspace.
    expect(runtime.resolved.hostLaunchDirectory).toBeUndefined()
    expect(intent.hostLaunchDirectory).toBeUndefined()
    expect(botHome).not.toBe(workspace)
  })
})
