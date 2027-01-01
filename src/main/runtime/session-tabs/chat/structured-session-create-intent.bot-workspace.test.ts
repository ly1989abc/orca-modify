import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as appEnvironment from '../../../../shared/app-lifecycle/app-environment'
import type { AgentSessionAttachParams } from '../../../native-chat/agent-session-wire/acquisition/structured-agent-session-attach'
import {
  StructuredSessionCreates,
  type StructuredSessionCreatesHost
} from './structured-session-creates'

const HOME_ID = 'home-1'

const RESOLVED_INTENT: AgentSessionAttachParams & { hostLaunchDirectory?: string } = {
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

type ResolvedIntent = AgentSessionAttachParams & { hostLaunchDirectory?: string }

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
      getFolderWorkspaces: () => [botFolder],
      getBots: () => [{ folderWorkspaceId: HOME_ID, ...options.bot }],
      getProjects: () => options.projects ?? [],
      getRepos: () => options.repos ?? []
    }
    const hostFixture = {
      workspaces: {
        locations: { resolve: vi.fn(), ofRepo: vi.fn() },
        requireStore: () => store,
        resolveFileTarget: async () => ({
          worktree: { id: `folder:${HOME_ID}`, path: botHome },
          executionHostId: 'local'
        }),
        resolveRepo: vi.fn()
      },
      accounts: {
        homes: { resolve: vi.fn(), resolverFor: () => ({}) },
        prepareLaunch: vi.fn(),
        launchEnv: () => ({})
      },
      cliWriterGuard: {},
      cliSources: { rows: () => [], routeOf: () => undefined },
      getCodexResumePreparer: () => null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the host members the code under test reads.
    const host = hostFixture as unknown as StructuredSessionCreatesHost
    const creates = new StructuredSessionCreates(host)
    const resolved: ResolvedIntent = { ...RESOLVED_INTENT }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test spy replaces the private launch-intent resolver on the instance under test.
    const probe = creates as unknown as {
      resolveLaunchIntent: (...args: unknown[]) => Promise<ResolvedIntent>
    }
    vi.spyOn(probe, 'resolveLaunchIntent').mockResolvedValue(resolved)
    const createIntent = (
      worktree: string,
      extra: {
        resumeFrom?: { providerSessionId: string }
        hostLaunchDirectory?: string
      } = {}
    ) =>
      creates.resolveIntent({
        envelope: { sessionId: 'chat-1', clientOperationId: 'op-1' },
        worktree,
        agent: 'claude',
        callerKey: 'client-1',
        ...extra
      })
    return { createIntent, resolved, botHome }
  }

  it('uses the bot workspace as hostLaunchDirectory', async () => {
    const workspace = await makeDir('orca-intent-workspace-')
    const { createIntent } = await runIntent({ bot: { workspace } })
    const intent = await createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(workspace)
  })

  it('falls back to the bound project member repo when the configured workspace is invalid', async () => {
    const memberRepo = await makeDir('orca-intent-member-')
    const botHome = join(appRoot, 'userData', 'bots', 'yard')
    const { createIntent } = await runIntent({
      bot: { workspace: join(botHome, 'missing'), projectId: 'p1' },
      projects: [
        { id: 'p1', sourceRepoIds: [], members: [{ id: 'm1', repoId: 'r1', kind: 'git' }] }
      ],
      repos: [{ id: 'r1', path: memberRepo, connectionId: null }]
    })
    const intent = await createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(memberRepo)
  })

  it('lets a side chat reuse the project main chat cwd over the workspace default', async () => {
    const workspace = await makeDir('orca-intent-workspace-')
    const mainChatCwd = await makeDir('orca-intent-main-chat-')
    const { createIntent } = await runIntent({ bot: { workspace } })
    const intent = await createIntent(`id:folder:${HOME_ID}`, {
      hostLaunchDirectory: mainChatCwd
    })
    expect(intent.hostLaunchDirectory).toBe(mainChatCwd)
  })

  it('keeps a butler with no workspace or project in its home', async () => {
    const { createIntent, botHome } = await runIntent({ bot: {} })
    const intent = await createIntent(`id:folder:${HOME_ID}`)
    expect(intent.hostLaunchDirectory).toBe(botHome)
  })

  it('does not move an adopted conversation saved in the old bot home into the new workspace', async () => {
    const workspace = await makeDir('orca-intent-workspace-')
    const { createIntent, resolved, botHome } = await runIntent({ bot: { workspace } })
    const intent = await createIntent(`id:folder:${HOME_ID}`, {
      resumeFrom: { providerSessionId: 'old-provider-session' }
    })
    // Adoption with adoption.folder === workspaceCwd (bot home) leaves hostLaunchDirectory unset;
    // the fallback must not force the old transcript into the new workspace.
    expect(resolved.hostLaunchDirectory).toBeUndefined()
    expect(intent.hostLaunchDirectory).toBeUndefined()
    expect(botHome).not.toBe(workspace)
  })
})
