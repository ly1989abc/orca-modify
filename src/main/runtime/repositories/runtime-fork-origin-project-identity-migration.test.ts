import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { projectMemoryFolder } from '../../../shared/yard-memory/memory-fs'
import { migrateYardMemoryKey } from '../../../shared/yard-memory/memory-key-migration'
import type { ForkProjectMemoryKeyMigration } from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'
import {
  closeTestStores,
  createStore,
  makeProject,
  makeProjectHostSetup,
  makeRepo,
  readPersistedState,
  testState,
  writeDataFile
} from '../../persistence/persistence-test-harness'
import { RuntimeForkOriginProjectIdentityMigration } from './runtime-fork-origin-project-identity-migration'
import {
  FORK_A_IDENTITY,
  FORK_A_PROJECT_ID,
  FORK_B_IDENTITY,
  FORK_B_PROJECT_ID,
  FORK_IDENTITY,
  NEW_HEADER,
  NEW_KEY,
  NEW_PROJECT_ID,
  OLD_HEADER,
  OLD_KEY,
  OLD_PROJECT_ID,
  makeYardBot,
  seedSharedForksFixture
} from './runtime-fork-origin-project-identity-migration-fixtures'
import type { RuntimeForkOriginProjectIdentityMigrationOptions } from './runtime-fork-origin-project-identity-migration'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

function makeSilentLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

describe('RuntimeForkOriginProjectIdentityMigration', () => {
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

  async function seedFixture(options: { memoryHost?: string | null } = {}) {
    const oldRepo = makeRepo({
      id: 'repo-orca',
      path: 'E:/works/orca-modify',
      displayName: 'Yard',
      badgeColor: '#111111',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: {
        canonicalKey: 'github.com/stablyai/orca',
        remoteName: 'upstream',
        remoteUrl: 'https://github.com/stablyai/orca.git'
      }
    })
    const oldProject = makeProject({
      id: OLD_PROJECT_ID,
      displayName: 'Yard',
      badgeColor: '#111111',
      providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
      gitRemoteIdentity: oldRepo.gitRemoteIdentity ?? undefined,
      shortCode: 'YD',
      config: { envVars: { FROM: 'yard' }, instructionsPath: 'AGENTS.md' },
      sourceRepoIds: ['repo-orca']
    })
    const setup = makeProjectHostSetup({
      id: 'repo-orca',
      projectId: OLD_PROJECT_ID,
      repoId: 'repo-orca',
      hostId: 'local',
      path: oldRepo.path,
      displayName: 'Yard'
    })
    const bot = makeYardBot()
    const base = getDefaultPersistedState(stateDir)
    writeDataFile({
      ...base,
      settings: {
        ...base.settings,
        memoryHost: options.memoryHost ?? null,
        forkOriginProjectIdentityMigrated: false
      },
      repos: [oldRepo],
      projects: [oldProject],
      projectHostSetups: [setup],
      bots: [bot]
    })
    await mkdir(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca'), { recursive: true })
    await writeFile(
      join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'MEMORY.md'),
      `${OLD_HEADER}- 旧索引\n`,
      'utf8'
    )
    await writeFile(
      join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'TL-build.md'),
      '构建用 pnpm\n',
      'utf8'
    )
    const botHome = join(botsRoot, 'yard-tl')
    await mkdir(botHome, { recursive: true })
    await writeFile(join(botHome, 'bot.json'), JSON.stringify({ id: bot.id }), 'utf8')
    return createStore()
  }

  function createMigration(
    store: ReturnType<typeof createStore>,
    probe: (repo: Repo) => Promise<GitRemoteIdentityProbe>,
    options: Partial<RuntimeForkOriginProjectIdentityMigrationOptions> = {}
  ) {
    return new RuntimeForkOriginProjectIdentityMigration(
      () => store,
      () => undefined,
      {
        probe,
        memoryRoot,
        botsRoot,
        logger: makeSilentLogger(),
        ...options
      }
    )
  }

  it('migrates repo, project, setup, bot, memory folder and bot.json once', async () => {
    const store = await seedFixture()
    const probe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))
    const migration = createMigration(store, probe)

    const result = await migration.run()

    expect(result).toMatchObject({
      status: 'migrated',
      migratedRepoIds: ['repo-orca'],
      pendingRepoIds: [],
      markerSet: true,
      affectedBotIds: ['bot-yard']
    })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(true)
    expect(store.getRepos()[0]!.gitRemoteIdentity).toEqual(FORK_IDENTITY)

    expect(store.getProjects()).toHaveLength(1)
    expect(store.getProjects()[0]).toMatchObject({
      id: NEW_PROJECT_ID,
      displayName: 'Yard',
      shortCode: 'YD',
      config: { envVars: { FROM: 'yard' }, instructionsPath: 'AGENTS.md' },
      sourceRepoIds: ['repo-orca'],
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' },
      gitRemoteIdentity: FORK_IDENTITY
    })
    expect(store.getProjectHostSetups()[0]!.projectId).toBe(NEW_PROJECT_ID)

    const bot = store.getBots().find((entry) => entry.id === 'bot-yard')!
    expect(bot.hostProjects).toEqual([NEW_PROJECT_ID])
    expect(bot.projectId).toBe(NEW_PROJECT_ID)
    expect(bot.memoryRole).toBe('lead')
    expect(bot.workspace).toBe('E:\\works\\orca-modify')

    const botJson: unknown = JSON.parse(
      await readFile(join(botsRoot, 'yard-tl', 'bot.json'), 'utf8')
    )
    expect(botJson).toMatchObject({
      hostProjects: [NEW_PROJECT_ID],
      memoryRole: 'lead',
      workspace: 'E:\\works\\orca-modify'
    })

    const newMemoryFolder = join(memoryRoot, 'git%3Agithub.com%2Fly1989abc%2Forca-modify')
    expect(existsSync(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca'))).toBe(false)
    expect(await readFile(join(newMemoryFolder, 'MEMORY.md'), 'utf8')).toBe(
      `${NEW_HEADER}- 旧索引\n`
    )
    expect(await readFile(join(newMemoryFolder, 'TL-build.md'), 'utf8')).toBe('构建用 pnpm\n')

    const secondProbe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))
    const second = createMigration(store, secondProbe)
    expect(await second.run()).toMatchObject({ status: 'already-migrated', markerSet: true })
    expect(secondProbe).not.toHaveBeenCalled()

    await store.flushPendingOrThrowAsync()
    const persisted = readPersistedState()
    expect(persisted.settings.forkOriginProjectIdentityMigrated).toBe(true)
    expect(persisted.repos[0]!.gitRemoteIdentity).toEqual(FORK_IDENTITY)
    expect(persisted.projects[0]!.id).toBe(NEW_PROJECT_ID)
    expect(persisted.bots![0]!.hostProjects).toEqual([NEW_PROJECT_ID])
  })

  it('leaves state and marker untouched when the origin probe fails, then retries', async () => {
    const store = await seedFixture()
    const failing = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({ status: 'unavailable' }))
    const first = await createMigration(store, failing).run()

    expect(first).toMatchObject({
      status: 'pending',
      migratedRepoIds: [],
      pendingRepoIds: ['repo-orca'],
      markerSet: false
    })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(false)
    expect(store.getRepos()[0]!.gitRemoteIdentity?.canonicalKey).toBe('github.com/stablyai/orca')
    expect(store.getProjects()[0]!.id).toBe(OLD_PROJECT_ID)
    expect(store.getBots()[0]!.hostProjects).toEqual([OLD_PROJECT_ID])
    expect(existsSync(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'MEMORY.md'))).toBe(
      true
    )

    const retry = await createMigration(store, async () => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    })).run()

    expect(retry).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(true)
    expect(store.getRepos()[0]!.gitRemoteIdentity).toEqual(FORK_IDENTITY)
    expect(store.getProjects()[0]!.id).toBe(NEW_PROJECT_ID)
    expect(store.getBots()[0]!.hostProjects).toEqual([NEW_PROJECT_ID])
    expect(
      existsSync(join(memoryRoot, 'git%3Agithub.com%2Fly1989abc%2Forca-modify', 'MEMORY.md'))
    ).toBe(true)
  })

  it('calls the memoryHost RPC instead of moving a local folder when memoryHost is set', async () => {
    const store = await seedFixture({ memoryHost: 'build-server' })
    const migrateRemoteMemory = vi.fn(async () => ({ status: 'moved' as const, conflicts: [] }))
    const migration = new RuntimeForkOriginProjectIdentityMigration(
      () => store,
      () => undefined,
      {
        probe: async () => ({ status: 'resolved', identity: FORK_IDENTITY }),
        migrateRemoteMemory,
        memoryRoot,
        botsRoot,
        logger: makeSilentLogger()
      }
    )

    const result = await migration.run()

    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(migrateRemoteMemory).toHaveBeenCalledWith('build-server', {
      fromKey: OLD_KEY,
      toKey: NEW_KEY,
      fromProjectId: OLD_PROJECT_ID,
      toProjectId: NEW_PROJECT_ID
    })
    expect(existsSync(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'MEMORY.md'))).toBe(
      true
    )
    expect(store.getProjects()[0]!.id).toBe(NEW_PROJECT_ID)
  })

  it('migrates stale bots/memory when enrichment already saved origin identity on the repo', async () => {
    const store = await seedFixture()
    const repo = store.getRepos()[0]!
    const updated = store.updateRepo(
      { id: repo.id, connectionId: repo.connectionId, executionHostId: repo.executionHostId },
      { gitRemoteIdentity: FORK_IDENTITY }
    )
    expect(updated?.gitRemoteIdentity).toEqual(FORK_IDENTITY)
    const probe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))

    const result = await createMigration(store, probe).run()

    expect(probe).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(true)
    expect(store.getProjects().map((project) => project.id)).toEqual([NEW_PROJECT_ID])
    expect(store.getBots()[0]!.hostProjects).toEqual([NEW_PROJECT_ID])
    expect(store.getBots()[0]!.projectId).toBe(NEW_PROJECT_ID)
    expect(existsSync(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'MEMORY.md'))).toBe(
      false
    )
    expect(
      existsSync(join(memoryRoot, 'git%3Agithub.com%2Fly1989abc%2Forca-modify', 'MEMORY.md'))
    ).toBe(true)
  })

  it('migrates an old local memory folder even when persisted refs already use the new project', async () => {
    const newRepo = makeRepo({
      id: 'repo-orca',
      path: 'E:/works/orca-modify',
      displayName: 'Yard',
      badgeColor: '#111111',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: FORK_IDENTITY
    })
    const newProject = makeProject({
      id: NEW_PROJECT_ID,
      displayName: 'Yard',
      badgeColor: '#111111',
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' },
      gitRemoteIdentity: FORK_IDENTITY,
      sourceRepoIds: ['repo-orca']
    })
    const setup = makeProjectHostSetup({
      id: 'repo-orca',
      projectId: NEW_PROJECT_ID,
      repoId: 'repo-orca',
      hostId: 'local',
      path: newRepo.path,
      displayName: 'Yard'
    })
    const bot = makeYardBot({ projectId: NEW_PROJECT_ID, hostProjects: [NEW_PROJECT_ID] })
    const base = getDefaultPersistedState(stateDir)
    writeDataFile({
      ...base,
      settings: {
        ...base.settings,
        memoryHost: null,
        forkOriginProjectIdentityMigrated: false
      },
      repos: [newRepo],
      projects: [newProject],
      projectHostSetups: [setup],
      bots: [bot]
    })
    await mkdir(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca'), { recursive: true })
    await writeFile(
      join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca', 'MEMORY.md'),
      `${OLD_HEADER}- 旧索引\n`,
      'utf8'
    )
    const store = createStore()
    const probe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))

    const result = await createMigration(store, probe).run()

    expect(probe).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(existsSync(join(memoryRoot, 'git%3Agithub.com%2Fstablyai%2Forca'))).toBe(false)
    expect(
      await readFile(
        join(memoryRoot, 'git%3Agithub.com%2Fly1989abc%2Forca-modify', 'MEMORY.md'),
        'utf8'
      )
    ).toBe(`${NEW_HEADER}- 旧索引\n`)
  })

  it('retries after a failed probe even when enrichment later updates the repo identity', async () => {
    const store = await seedFixture()
    const first = await createMigration(store, async () => ({
      status: 'unavailable'
    })).run()
    expect(first).toMatchObject({ status: 'pending', markerSet: false })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(false)

    const repo = store.getRepos()[0]!
    store.updateRepo(
      { id: repo.id, connectionId: repo.connectionId, executionHostId: repo.executionHostId },
      { gitRemoteIdentity: FORK_IDENTITY }
    )
    const probe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))
    const retry = await createMigration(store, probe).run()

    expect(probe).not.toHaveBeenCalled()
    expect(retry).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(true)
    expect(store.getProjects()[0]!.id).toBe(NEW_PROJECT_ID)
    expect(store.getBots()[0]!.hostProjects).toEqual([NEW_PROJECT_ID])
    expect(
      existsSync(join(memoryRoot, 'git%3Agithub.com%2Fly1989abc%2Forca-modify', 'MEMORY.md'))
    ).toBe(true)
  })

  it('does not set the marker when a bot.json mirror refresh fails, and retries the mirror', async () => {
    const store = await seedFixture()
    const syncBotHome = vi.fn(async () => {
      if (syncBotHome.mock.calls.length === 1) {
        throw new Error('disk full')
      }
    })
    const first = await createMigration(
      store,
      async () => ({ status: 'resolved', identity: FORK_IDENTITY }),
      { syncBotHome }
    ).run()

    expect(first).toMatchObject({ status: 'failed', markerSet: false })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(false)
    expect(store.getSettings().forkOriginProjectIdentityBotMirrorSyncPending).toBe(true)
    expect(store.getProjects()[0]!.id).toBe(NEW_PROJECT_ID)
    expect(store.getBots()[0]!.hostProjects).toEqual([NEW_PROJECT_ID])

    const retry = await createMigration(
      store,
      async () => ({ status: 'resolved', identity: FORK_IDENTITY }),
      { syncBotHome }
    ).run()

    expect(retry).toMatchObject({ markerSet: true })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(true)
    expect(store.getSettings().forkOriginProjectIdentityBotMirrorSyncPending).toBe(false)
    expect(syncBotHome).toHaveBeenCalledTimes(2)
  })

  it('keeps a real upstream checkout project, setups, bots and memory when a fork splits off', async () => {
    const forkPath = 'E:/works/fork'
    const upstreamPath = 'E:/works/upstream'
    const forkRepo = makeRepo({
      id: 'repo-fork',
      path: forkPath,
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: FORK_IDENTITY
    })
    const upstreamIdentity = {
      canonicalKey: 'github.com/stablyai/orca',
      remoteName: 'origin',
      remoteUrl: 'https://github.com/stablyai/orca.git'
    }
    const upstreamRepo = makeRepo({
      id: 'repo-upstream',
      path: upstreamPath,
      displayName: 'Shared App',
      badgeColor: '#333333',
      kind: 'git',
      gitRemoteIdentity: upstreamIdentity
    })
    const oldProject = makeProject({
      id: OLD_PROJECT_ID,
      displayName: 'Shared App',
      badgeColor: '#333333',
      shortCode: 'APP',
      providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
      gitRemoteIdentity: upstreamIdentity,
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
          displayName: 'Fork App'
        }),
        makeProjectHostSetup({
          id: 'setup-upstream',
          projectId: OLD_PROJECT_ID,
          repoId: 'repo-upstream',
          hostId: 'local',
          path: upstreamPath,
          displayName: 'Upstream App'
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
    const probe = vi.fn(async (): Promise<GitRemoteIdentityProbe> => ({
      status: 'resolved',
      identity: FORK_IDENTITY
    }))

    const result = await createMigration(store, probe, { syncBotHome: async () => {} }).run()

    expect(probe).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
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

  it('keeps pending fork refs on the old project while another fork migrates, then retries per fork', async () => {
    const store = await seedSharedForksFixture({ stateDir, memoryRoot })
    const probeA = vi.fn(async (repo: Repo): Promise<GitRemoteIdentityProbe> =>
      repo.id === 'repo-a'
        ? { status: 'resolved', identity: FORK_A_IDENTITY }
        : { status: 'unavailable' }
    )
    const first = await createMigration(store, probeA, { syncBotHome: async () => {} }).run()
    expect(first).toMatchObject({
      status: 'partial',
      migratedRepoIds: ['repo-a'],
      pendingRepoIds: ['repo-b'],
      markerSet: false
    })
    expect(store.getSettings().forkOriginProjectIdentityMigrated).toBe(false)
    expect(store.getProjects().find((project) => project.id === OLD_PROJECT_ID)).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      sourceRepoIds: ['repo-b']
    })
    expect(store.getProjects().find((project) => project.id === FORK_A_PROJECT_ID)).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      sourceRepoIds: ['repo-a']
    })
    expect(store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-a')!.projectId).toBe(
      FORK_A_PROJECT_ID
    )
    expect(store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-b')!.projectId).toBe(
      OLD_PROJECT_ID
    )
    const botsAfterFirst = store.getBots()
    expect(botsAfterFirst.find((entry) => entry.id === 'bot-a')).toMatchObject({
      projectId: FORK_A_PROJECT_ID,
      hostProjects: [FORK_A_PROJECT_ID]
    })
    expect(botsAfterFirst.find((entry) => entry.id === 'bot-b')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(botsAfterFirst.find((entry) => entry.id === 'bot-unbound')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(existsSync(projectMemoryFolder(OLD_KEY, memoryRoot))).toBe(true)
    expect(existsSync(projectMemoryFolder(NEW_KEY, memoryRoot))).toBe(false)

    const probeB = vi.fn(async (repo: Repo): Promise<GitRemoteIdentityProbe> =>
      repo.id === 'repo-b'
        ? { status: 'resolved', identity: FORK_B_IDENTITY }
        : { status: 'unavailable' }
    )
    const retry = await createMigration(store, probeB, { syncBotHome: async () => {} }).run()

    expect(probeB).toHaveBeenCalledTimes(1)
    expect(probeB.mock.calls[0]![0].id).toBe('repo-b')
    expect(retry).toMatchObject({ status: 'migrated', markerSet: true })
    expect(store.getProjects().find((project) => project.id === OLD_PROJECT_ID)).toBeUndefined()
    expect(store.getProjects().find((project) => project.id === FORK_B_PROJECT_ID)).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      sourceRepoIds: ['repo-b']
    })
    expect(store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-b')!.projectId).toBe(
      FORK_B_PROJECT_ID
    )
    expect(store.getProjectHostSetups().find((setup) => setup.repoId === 'repo-a')!.projectId).toBe(
      FORK_A_PROJECT_ID
    )
    const botsAfterRetry = store.getBots()
    expect(botsAfterRetry.find((entry) => entry.id === 'bot-a')).toMatchObject({
      projectId: FORK_A_PROJECT_ID,
      hostProjects: [FORK_A_PROJECT_ID]
    })
    expect(botsAfterRetry.find((entry) => entry.id === 'bot-b')).toMatchObject({
      projectId: FORK_B_PROJECT_ID,
      hostProjects: [FORK_B_PROJECT_ID]
    })
    expect(existsSync(projectMemoryFolder(OLD_KEY, memoryRoot))).toBe(false)
    expect(existsSync(projectMemoryFolder('git:github.com/ly1989abc/orca-a', memoryRoot))).toBe(
      false
    )
    expect(existsSync(projectMemoryFolder('git:github.com/ly1989abc/orca-b', memoryRoot))).toBe(
      true
    )
  })

  it('warns when multiple forks share one old memory key and only the first gets it', async () => {
    const store = await seedSharedForksFixture({ stateDir, memoryRoot })
    const logger = makeSilentLogger()
    const probe = vi.fn(async (repo: Repo): Promise<GitRemoteIdentityProbe> =>
      repo.id === 'repo-a'
        ? { status: 'resolved', identity: FORK_A_IDENTITY }
        : { status: 'resolved', identity: FORK_B_IDENTITY }
    )
    const migration = new RuntimeForkOriginProjectIdentityMigration(
      () => store,
      () => undefined,
      { probe, memoryRoot, botsRoot, logger, syncBotHome: async () => {} }
    )

    const result = await migration.run()

    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    expect(result.warnings.some((warning) => warning.includes('shared old memory key'))).toBe(true)
    expect(
      logger.warn.mock.calls.some((args) => String(args[0]).includes('shared old memory key'))
    ).toBe(true)
    expect(store.getProjects().find((project) => project.id === FORK_A_PROJECT_ID)).toMatchObject({
      displayName: 'Shared Yard',
      sourceRepoIds: ['repo-a']
    })
    expect(store.getProjects().find((project) => project.id === FORK_B_PROJECT_ID)).toMatchObject({
      displayName: 'Shared Yard',
      sourceRepoIds: ['repo-b']
    })
    expect(existsSync(projectMemoryFolder(OLD_KEY, memoryRoot))).toBe(false)
    expect(existsSync(projectMemoryFolder('git:github.com/ly1989abc/orca-a', memoryRoot))).toBe(
      true
    )
    expect(existsSync(projectMemoryFolder('git:github.com/ly1989abc/orca-b', memoryRoot))).toBe(
      false
    )
    const bots = store.getBots()
    expect(bots.find((entry) => entry.id === 'bot-unbound')!.hostProjects).toEqual([
      FORK_A_PROJECT_ID,
      FORK_B_PROJECT_ID
    ])
  })

  it('re-plans after async memory migration so state added meanwhile is still migrated', async () => {
    const store = await seedFixture()
    const lateBot = makeYardBot({
      id: 'bot-late',
      name: 'Late TL',
      folder: 'late-tl',
      folderWorkspaceId: 'fw-late',
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID],
      workspace: 'E:\\works\\late'
    })
    const migrateLocalMemory = vi.fn(
      async (migration: ForkProjectMemoryKeyMigration, root: string) => {
        const result = await migrateYardMemoryKey(migration.fromKey, migration.toKey, root, {
          fromProjectId: migration.fromProjectId,
          toProjectId: migration.toProjectId
        })
        store.saveBot(lateBot)
        return result
      }
    )

    const result = await createMigration(
      store,
      async () => ({ status: 'resolved', identity: FORK_IDENTITY }),
      { migrateLocalMemory, syncBotHome: async () => {} }
    ).run()

    expect(migrateLocalMemory).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ status: 'migrated', markerSet: true })
    const savedLate = store.getBots().find((entry) => entry.id === 'bot-late')!
    expect(savedLate.projectId).toBe(NEW_PROJECT_ID)
    expect(savedLate.hostProjects).toEqual([NEW_PROJECT_ID])
  })
})
