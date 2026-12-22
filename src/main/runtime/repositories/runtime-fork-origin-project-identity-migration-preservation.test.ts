import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { projectMemoryFolder } from '../../../shared/yard-memory/memory-fs'
import {
  closeTestStores,
  createStore,
  makeProject,
  makeProjectHostSetup,
  makeRepo,
  testState,
  writeDataFile
} from '../../persistence/persistence-test-harness'
import {
  FORK_IDENTITY,
  NEW_KEY,
  NEW_PROJECT_ID,
  OLD_HEADER,
  OLD_KEY,
  OLD_PROJECT_ID,
  makeYardBot
} from './runtime-fork-origin-project-identity-migration-fixtures'
import { RuntimeForkOriginProjectIdentityMigration } from './runtime-fork-origin-project-identity-migration'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('RuntimeForkOriginProjectIdentityMigration preservation variants', () => {
  let stateDir: string
  let memoryRoot: string
  let botsRoot: string

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'fork-identity-state-'))
    memoryRoot = await mkdtemp(join(tmpdir(), 'fork-identity-memory-'))
    botsRoot = await mkdtemp(join(tmpdir(), 'fork-identity-bots-'))
    testState.dir = stateDir
  })

  afterEach(async () => {
    await closeTestStores()
    await rm(stateDir, { recursive: true, force: true })
    await rm(memoryRoot, { recursive: true, force: true })
    await rm(botsRoot, { recursive: true, force: true })
  })

  function migration(
    store: ReturnType<typeof createStore>,
    probe: (repo: Repo) => Promise<GitRemoteIdentityProbe>
  ) {
    return new RuntimeForkOriginProjectIdentityMigration(
      () => store,
      () => undefined,
      {
        probe,
        memoryRoot,
        botsRoot,
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        syncBotHome: async () => {}
      }
    )
  }

  const oldUpstreamIdentity = {
    canonicalKey: 'github.com/stablyai/orca',
    remoteName: 'upstream',
    remoteUrl: 'https://github.com/stablyai/orca.git'
  }
  const upstreamOriginIdentity = {
    canonicalKey: 'github.com/stablyai/orca',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/stablyai/orca.git'
  }

  it('migrates a still-upstream-identity fork via probe while preserving the real upstream checkout', async () => {
    const forkPath = 'E:/works/fork'
    const upstreamPath = 'E:/works/upstream'
    const forkRepo = makeRepo({
      id: 'repo-fork',
      path: forkPath,
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: oldUpstreamIdentity
    })
    const upstreamRepo = makeRepo({
      id: 'repo-upstream',
      path: upstreamPath,
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      gitRemoteIdentity: upstreamOriginIdentity
    })
    const oldProject = makeProject({
      id: OLD_PROJECT_ID,
      displayName: 'Shared App',
      badgeColor: '#333333',
      shortCode: 'APP',
      providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
      gitRemoteIdentity: upstreamOriginIdentity,
      config: { envVars: { SHARED: '1' } },
      sourceRepoIds: ['repo-fork', 'repo-upstream']
    })
    const bot = (id: string, workspace?: string) =>
      makeYardBot({
        id,
        name: id,
        folder: id,
        folderWorkspaceId: `fw-${id}`,
        projectId: OLD_PROJECT_ID,
        hostProjects: [OLD_PROJECT_ID],
        ...(workspace ? { workspace } : {})
      })
    const base = getDefaultPersistedState(stateDir)
    writeDataFile({
      ...base,
      settings: { ...base.settings, memoryHost: null, forkOriginProjectIdentityMigrated: false },
      repos: [forkRepo, upstreamRepo],
      projects: [oldProject],
      projectHostSetups: [
        makeProjectHostSetup({
          id: 'setup-fork',
          projectId: OLD_PROJECT_ID,
          repoId: 'repo-fork',
          hostId: 'local',
          path: forkPath,
          displayName: 'Shared App'
        }),
        makeProjectHostSetup({
          id: 'setup-upstream',
          projectId: OLD_PROJECT_ID,
          repoId: 'repo-upstream',
          hostId: 'local',
          path: upstreamPath,
          displayName: 'Shared App'
        })
      ],
      bots: [
        bot('bot-fork', 'E:\\works\\fork'),
        bot('bot-upstream', 'E:\\works\\upstream'),
        bot('bot-unbound')
      ]
    })
    await mkdir(projectMemoryFolder(OLD_KEY, memoryRoot), { recursive: true })
    const oldMemoryText = `${OLD_HEADER}- upstream 记忆\n`
    await writeFile(
      join(projectMemoryFolder(OLD_KEY, memoryRoot), 'MEMORY.md'),
      oldMemoryText,
      'utf8'
    )
    const store = createStore()
    const probe = vi.fn(async (repo: { id: string }): Promise<GitRemoteIdentityProbe> =>
      repo.id === 'repo-fork'
        ? { status: 'resolved', identity: FORK_IDENTITY }
        : { status: 'unavailable' }
    )

    const result = await migration(store, probe).run()

    expect(probe).toHaveBeenCalledTimes(1)
    expect(probe.mock.calls[0]![0].id).toBe('repo-fork')
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getRepos().find((repo) => repo.id === 'repo-fork')!.gitRemoteIdentity).toEqual(
      FORK_IDENTITY
    )
    expect(store.getProjects().find((project) => project.id === OLD_PROJECT_ID)).toMatchObject({
      displayName: 'Shared App',
      shortCode: 'APP',
      config: { envVars: { SHARED: '1' } },
      sourceRepoIds: ['repo-upstream']
    })
    expect(store.getProjects().find((project) => project.id === NEW_PROJECT_ID)).toMatchObject({
      displayName: 'Shared App',
      shortCode: 'APP',
      config: { envVars: { SHARED: '1' } },
      sourceRepoIds: ['repo-fork']
    })
    expect(
      store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-fork')!.projectId
    ).toBe(NEW_PROJECT_ID)
    expect(
      store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-upstream')!.projectId
    ).toBe(OLD_PROJECT_ID)
    const bots = store.getBots()
    expect(bots.find((entry) => entry.id === 'bot-fork')).toMatchObject({
      projectId: NEW_PROJECT_ID,
      hostProjects: [NEW_PROJECT_ID]
    })
    expect(bots.find((entry) => entry.id === 'bot-upstream')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(bots.find((entry) => entry.id === 'bot-unbound')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(
      await readFile(join(projectMemoryFolder(OLD_KEY, memoryRoot), 'MEMORY.md'), 'utf8')
    ).toBe(oldMemoryText)
    expect(existsSync(projectMemoryFolder(NEW_KEY, memoryRoot))).toBe(false)
  })

  it('settles a non-origin probe by preserving the old project and its sibling refs', async () => {
    const forkRepo = makeRepo({
      id: 'repo-fork',
      path: 'E:/works/fork',
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: FORK_IDENTITY
    })
    const siblingRepo = makeRepo({
      id: 'repo-sibling',
      path: 'E:/works/sibling',
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      gitRemoteIdentity: oldUpstreamIdentity
    })
    const oldProject = makeProject({
      id: OLD_PROJECT_ID,
      displayName: 'Shared App',
      badgeColor: '#333333',
      shortCode: 'APP',
      providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
      gitRemoteIdentity: upstreamOriginIdentity,
      config: { envVars: { SHARED: '1' } },
      sourceRepoIds: ['repo-fork', 'repo-sibling']
    })
    const sibling = (id: string, workspace: string) =>
      makeYardBot({
        id,
        name: id,
        folder: id,
        folderWorkspaceId: `fw-${id}`,
        projectId: OLD_PROJECT_ID,
        hostProjects: [OLD_PROJECT_ID],
        workspace
      })
    const base = getDefaultPersistedState(stateDir)
    writeDataFile({
      ...base,
      settings: { ...base.settings, memoryHost: null, forkOriginProjectIdentityMigrated: false },
      repos: [forkRepo, siblingRepo],
      projects: [oldProject],
      projectHostSetups: [
        makeProjectHostSetup({
          id: 'setup-fork',
          projectId: OLD_PROJECT_ID,
          repoId: 'repo-fork',
          hostId: 'local',
          path: forkRepo.path,
          displayName: 'Shared App'
        }),
        makeProjectHostSetup({
          id: 'setup-sibling',
          projectId: OLD_PROJECT_ID,
          repoId: 'repo-sibling',
          hostId: 'local',
          path: siblingRepo.path,
          displayName: 'Shared App'
        })
      ],
      bots: [sibling('bot-fork', 'E:\\works\\fork'), sibling('bot-sibling', 'E:\\works\\sibling')]
    })
    await mkdir(projectMemoryFolder(OLD_KEY, memoryRoot), { recursive: true })
    const oldMemoryText = `${OLD_HEADER}- sibling 记忆\n`
    await writeFile(
      join(projectMemoryFolder(OLD_KEY, memoryRoot), 'MEMORY.md'),
      oldMemoryText,
      'utf8'
    )
    const store = createStore()
    const probe = vi.fn(async (repo: { id: string }): Promise<GitRemoteIdentityProbe> =>
      repo.id === 'repo-sibling'
        ? { status: 'resolved', identity: oldUpstreamIdentity }
        : { status: 'unavailable' }
    )

    const result = await migration(store, probe).run()

    expect(probe).toHaveBeenCalledTimes(1)
    expect(probe.mock.calls[0]![0].id).toBe('repo-sibling')
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getProjects().find((project) => project.id === OLD_PROJECT_ID)).toMatchObject({
      displayName: 'Shared App',
      shortCode: 'APP',
      config: { envVars: { SHARED: '1' } },
      sourceRepoIds: ['repo-sibling']
    })
    expect(store.getProjects().find((project) => project.id === NEW_PROJECT_ID)).toMatchObject({
      displayName: 'Shared App',
      sourceRepoIds: ['repo-fork']
    })
    expect(
      store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-sibling')!.projectId
    ).toBe(OLD_PROJECT_ID)
    expect(
      store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-fork')!.projectId
    ).toBe(NEW_PROJECT_ID)
    const bots = store.getBots()
    expect(bots.find((entry) => entry.id === 'bot-sibling')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(bots.find((entry) => entry.id === 'bot-fork')).toMatchObject({
      projectId: NEW_PROJECT_ID,
      hostProjects: [NEW_PROJECT_ID]
    })
    const liveProjectIds = new Set(store.getProjects().map((project) => project.id))
    for (const setup of store.getProjectHostSetups()) {
      expect(liveProjectIds.has(setup.projectId)).toBe(true)
    }
    expect(
      await readFile(join(projectMemoryFolder(OLD_KEY, memoryRoot), 'MEMORY.md'), 'utf8')
    ).toBe(oldMemoryText)
  })
})
