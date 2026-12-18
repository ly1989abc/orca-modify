import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { Repo } from '../../../shared/repository/repo-types'
import type { GitRemoteIdentityProbe } from '../../workspaces/catalog/repo-git-remote-identity'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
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
import type { RuntimeForkOriginProjectIdentityMigrationOptions } from './runtime-fork-origin-project-identity-migration'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

const OLD_PROJECT_ID = 'github:stablyai/orca'
const NEW_PROJECT_ID = 'github:ly1989abc/orca-modify'
const OLD_KEY = 'git:github.com/stablyai/orca'
const NEW_KEY = 'git:github.com/ly1989abc/orca-modify'
const OLD_HEADER =
  '> 项目身份：`git:github.com/stablyai/orca`（项目 `github:stablyai/orca`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'
const NEW_HEADER =
  '> 项目身份：`git:github.com/ly1989abc/orca-modify`（项目 `github:ly1989abc/orca-modify`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'

const FORK_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-modify',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
} as const

function makeYardBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-yard',
    name: 'Yard项目TL',
    hostId: 'local',
    folder: 'yard-tl',
    folderWorkspaceId: 'fw-bot-yard',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    memoryRole: 'lead',
    hostProjects: [OLD_PROJECT_ID],
    projectId: OLD_PROJECT_ID,
    workspace: 'E:\\works\\orca-modify',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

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
})
