import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as appEnvironment from '../../../../shared/app-lifecycle/app-environment'
import { OrcaRuntimeService } from '../../orca-runtime'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const calls = vi.hoisted(() => [] as { workspacePath: () => Promise<string> }[])

vi.mock('../../agent-session/launch/structured-agent-launch-support', () => ({
  resolveHostStructuredAgentCreateSupport: async (input: {
    workspacePath: () => Promise<string>
  }) => {
    calls.push(input)
    return { supported: true }
  },
  resolveHostStructuredAgentLaunchEnvironment: async () => ({})
}))

const HOME_ID = 'home-1'

class CreateSupportProbe extends OrcaRuntimeService {
  support(place: string) {
    return this.parts.chatHost.getStructuredAgentSessionCreateSupport(place, 'claude')
  }
}

describe('create support precheck uses the bot launch workspace', () => {
  const roots: string[] = []
  let appRoot = ''

  beforeAll(async () => {
    appRoot = await mkdtemp(join(tmpdir(), 'orca-create-support-app-'))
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

  beforeEach(() => {
    calls.length = 0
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

  async function runSupport(options: {
    bot: { workspace?: string; projectId?: string }
    projects?: readonly {
      id: string
      sourceRepoIds: string[]
      members: { id: string; repoId: string; kind: 'git' }[]
    }[]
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
    const runtime = new CreateSupportProbe(null)
    vi.spyOn(runtime.parts.host, 'requireStore').mockReturnValue(store as never)
    vi.spyOn(runtime.parts.chatHost.structuredSessionLocations, 'resolve').mockResolvedValue({
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: `folder:${HOME_ID}`,
      workspaceKind: 'folder'
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    vi.spyOn(runtime.parts.commands, 'resolveRuntimeFileTarget').mockResolvedValue({
      worktree: { id: `folder:${HOME_ID}`, path: botHome },
      executionHostId: 'local'
    } as never)
    await runtime.support(`id:folder:${HOME_ID}`)
    const call = calls.at(-1)
    expect(call).toBeDefined()
    return { workspacePath: await call!.workspacePath(), botHome }
  }

  it('probes the configured bot workspace', async () => {
    const workspace = await makeDir('orca-precheck-workspace-')
    const { workspacePath } = await runSupport({ bot: { workspace } })
    expect(workspacePath).toBe(workspace)
  })

  it('probes the bound project primary repo when workspace is unset or invalid', async () => {
    const repoPath = await makeDir('orca-precheck-repo-')
    const project = {
      id: 'p1',
      sourceRepoIds: [],
      members: [{ id: 'm1', repoId: 'r1', kind: 'git' as const }]
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    const repos = [{ id: 'r1', path: repoPath, connectionId: null as null }]
    const { workspacePath } = await runSupport({
      bot: { workspace: join(repoPath, 'missing'), projectId: 'p1' },
      projects: [project],
      repos
    })
    expect(workspacePath).toBe(repoPath)
  })

  it('keeps the bot home when no workspace or project repo is configured', async () => {
    const { workspacePath, botHome } = await runSupport({ bot: {} })
    expect(workspacePath).toBe(botHome)
  })
})
