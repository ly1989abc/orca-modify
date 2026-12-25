import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, ProjectHostSetup } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import { ProjectSecretResolver } from '../credentials/project-secrets/project-secret-resolver'
import type {
  ProjectRuntimeContextStore,
  ResolveProjectRuntimeContextArgs
} from '../runtime/project-context/project-runtime-context-resolver'
import { resolveBotProjectRuntimeEnv, resolveBotSessionEnv } from './bot-project-runtime-env'

const sampleProject: Project = {
  id: 'proj_bot',
  displayName: 'Bot Project',
  badgeColor: '#3b82f6',
  sourceRepoIds: ['repo-api'],
  members: [
    { id: 'm1', displayName: 'api', kind: 'git', repoId: 'repo-api' },
    { id: 'm2', displayName: 'docs', kind: 'git', repoId: 'repo-docs' }
  ],
  config: {
    envVars: { APP_ENV: 'staging' },
    secretDeclarations: [
      { name: 'API_KEY', required: true },
      { name: 'UNBOUND_SECRET', required: true }
    ]
  },
  createdAt: 1,
  updatedAt: 1
}

function makeStore(): ProjectRuntimeContextStore {
  const setup: ProjectHostSetup = {
    id: 'setup-1',
    projectId: 'proj_bot',
    repoId: 'repo-api',
    hostId: 'local',
    displayName: 'api',
    path: '/tmp/api',
    setupState: 'ready',
    setupMethod: 'legacy-repo',
    createdAt: 1,
    updatedAt: 1
  }
  return {
    getRepo: () => undefined,
    getProjects: () => [sampleProject],
    getProjectHostSetups: () => [setup]
  }
}

function makeSecretResolver(): NonNullable<ResolveProjectRuntimeContextArgs['resolveSecrets']> {
  const resolver = new ProjectSecretResolver({
    readHostVaultSecret: async () => 'secret-api-value'
  })
  return (args) =>
    resolver.resolve({
      projectId: args.projectId,
      declarations: args.declarations,
      stage: args.stage,
      bindings: [
        {
          projectId: 'proj_bot',
          hostId: 'local',
          name: 'API_KEY',
          value: { kind: 'host-vault', sealedRef: 'api' },
          updatedAt: 1
        }
      ]
    })
}

describe('resolveBotProjectRuntimeEnv', () => {
  it('leaves standalone bots without projectId untouched', async () => {
    const res = await resolveBotProjectRuntimeEnv({
      bot: { id: 'bot-1', skillProjects: ['repo-local'] },
      store: makeStore(),
      isOwnerTurn: true,
      resolveSecrets: makeSecretResolver()
    })
    expect(res).toEqual({ env: {}, effectiveSkillRepoIds: ['repo-local'] })
  })

  it('injects granted secrets only on owner turns and fails closed when a granted secret is unbound', async () => {
    const store = makeStore()
    const resolveSecrets = makeSecretResolver()

    const ownerOk = await resolveBotProjectRuntimeEnv({
      bot: {
        id: 'bot-2',
        projectId: 'proj_bot',
        projectSecretGrants: ['API_KEY'],
        skillProjects: ['repo-extra']
      },
      store,
      isOwnerTurn: true,
      resolveSecrets
    })
    expect(ownerOk.env).toEqual({ APP_ENV: 'staging', API_KEY: 'secret-api-value' })
    expect(ownerOk.effectiveSkillRepoIds).toEqual(['repo-api', 'repo-docs', 'repo-extra'])

    const nonOwner = await resolveBotProjectRuntimeEnv({
      bot: {
        id: 'bot-2',
        projectId: 'proj_bot',
        projectSecretGrants: ['API_KEY', 'UNBOUND_SECRET']
      },
      store,
      isOwnerTurn: false,
      resolveSecrets
    })
    expect(nonOwner.env).toEqual({ APP_ENV: 'staging' })

    await expect(
      resolveBotProjectRuntimeEnv({
        bot: {
          id: 'bot-2',
          projectId: 'proj_bot',
          projectSecretGrants: ['UNBOUND_SECRET']
        },
        store,
        isOwnerTurn: true,
        resolveSecrets
      })
    ).rejects.toThrow(/UNBOUND_SECRET/)
  })
})

describe('resolveBotSessionEnv：模型路由台', () => {
  const bot = () => ({
    id: 'bot-1',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    projectSecretGrants: [] as string[],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    skillProjects: [] as string[]
  })

  it('带 routerEnv 时 bot 会话注入 ANTHROPIC_BASE_URL', async () => {
    await expect(
      resolveBotSessionEnv(bot(), undefined, undefined, {
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
      })
    ).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974',
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('routerEnv 为空或未传时不注入路由台变量', async () => {
    await expect(resolveBotSessionEnv(bot(), undefined, undefined, {})).resolves.not.toHaveProperty(
      'ANTHROPIC_BASE_URL'
    )
    await expect(resolveBotSessionEnv(bot(), undefined, undefined)).resolves.not.toHaveProperty(
      'ANTHROPIC_BASE_URL'
    )
  })

  it('非 bot 会话（bot 为 null）不受 routerEnv 影响', async () => {
    await expect(
      resolveBotSessionEnv(null, undefined, undefined, {
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
      })
    ).resolves.toEqual({})
  })
})

describe('resolveBotSessionEnv：共享记忆角色', () => {
  const bot = (overrides: {
    memoryRole?: 'root' | 'lead' | 'worker'
    hostProjects?: string[]
  }) => ({
    id: 'bot-1',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    projectSecretGrants: [] as string[],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    skillProjects: [] as string[],
    ...(overrides.memoryRole ? { memoryRole: overrides.memoryRole } : {}),
    ...(overrides.hostProjects ? { hostProjects: overrides.hostProjects } : {})
  })

  const roleStore = (repoPath: string, remoteRepoPath?: string): ProjectRuntimeContextStore => ({
    getRepo: (repoId) =>
      repoId === 'repo-api'
        ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
          ({ id: 'repo-api', path: repoPath, connectionId: null } as unknown as Repo)
        : repoId === 'repo-docs' && remoteRepoPath
          ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
            ({
              id: 'repo-docs',
              path: remoteRepoPath,
              connectionId: 'conn-a'
            } as unknown as Repo)
          : undefined,
    getProjects: () => [sampleProject],
    getProjectHostSetups: () => []
  })

  it('root 注入 root；未设置角色读作 worker；不是 bot 的会话不注入', async () => {
    await expect(
      resolveBotSessionEnv(bot({ memoryRole: 'root' }), undefined)
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'root'
    })
    await expect(resolveBotSessionEnv(bot({}), undefined)).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(resolveBotSessionEnv(null, undefined)).resolves.toEqual({})
  })

  it('lead 在其 hostProjects 项目的仓库里注入 lead，别的目录读作 worker', async () => {
    const store = roleStore('/work/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    await expect(resolveBotSessionEnv(lead, store, '/work/api/src')).resolves.toMatchObject({
      YARD_BOT_ROLE: 'lead'
    })
    await expect(resolveBotSessionEnv(lead, store, '/work/elsewhere')).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(resolveBotSessionEnv(lead, store)).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('lead 没认领该项目、或认领了别的不相干项目，都读作 worker', async () => {
    const store = roleStore('/work/api')
    const unclaimed = bot({ memoryRole: 'lead', hostProjects: ['proj_other'] })
    await expect(resolveBotSessionEnv(unclaimed, store, '/work/api')).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    const bareLead = bot({ memoryRole: 'lead' })
    await expect(resolveBotSessionEnv(bareLead, store, '/work/api')).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('未 pin、空路径或旧 bot home 目录不会抛错，按 worker 处理', async () => {
    const store = roleStore('/work/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    for (const launchDirectory of [undefined, '', '/bots/yard']) {
      await expect(resolveBotSessionEnv(lead, store, launchDirectory)).resolves.toMatchObject({
        YARD_BOT_ROLE: 'worker'
      })
    }
  })

  it('root 不看目录，处处都是 root', async () => {
    const store = roleStore('/work/api')
    await expect(
      resolveBotSessionEnv(bot({ memoryRole: 'root' }), store, '/work/elsewhere')
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'root' })
  })

  it('远端会话：cwd 命中项目在该 host 的 repo 即 lead；不带 host 的远端路径仍读作 worker', async () => {
    const store = roleStore('/work/api', '/home/dev/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    await expect(
      resolveBotSessionEnv(lead, store, '/home/dev/api/src', undefined, 'ssh:conn-a')
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'lead' })
    await expect(resolveBotSessionEnv(lead, store, '/home/dev/api/src')).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    // 本地会话不受远端 repo 影响，本地 repo 路径照旧。
    await expect(
      resolveBotSessionEnv(lead, store, '/work/api/src', undefined, 'local')
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'lead' })
  })
})

describe('resolveBotSessionEnv', () => {
  const disabled = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
  const bot = { id: 'bot-1' }
  let root: string
  let launch: { cwd: string; configDir: string }

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'orca-bot-memory-')))
    launch = { cwd: join(root, 'bots', 'bot-1'), configDir: join(root, 'claude') }
    await mkdir(join(launch.cwd, '.claude'), { recursive: true })
    await mkdir(launch.configDir)
    vi.stubEnv('CLAUDE_CODE_MANAGED_SETTINGS_PATH', join(root, 'managed'))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('disables Claude Code auto-memory only for Claude bot sessions', async () => {
    const store = makeStore()
    await expect(
      resolveBotSessionEnv(bot, store, undefined, undefined, undefined, {
        provider: 'claude',
        launch
      })
    ).resolves.toEqual({ ...disabled, YARD_BOT_ROLE: 'worker' })
    await expect(
      resolveBotSessionEnv(bot, store, undefined, undefined, undefined, {
        provider: 'codex',
        launch
      })
    ).resolves.toEqual({ YARD_BOT_ROLE: 'worker' })
    await expect(
      resolveBotSessionEnv(null, store, undefined, undefined, undefined, {
        provider: 'claude',
        launch
      })
    ).resolves.toEqual({})
  })

  it('lets project envVars override the default, without case on Windows', async () => {
    const store = makeStore()
    const bound = { id: 'bot-1', projectId: 'proj_bot' }
    await expect(
      resolveBotSessionEnv(bound, store, undefined, undefined, undefined, {
        provider: 'claude',
        launch
      })
    ).resolves.toEqual({
      ...disabled,
      APP_ENV: 'staging',
      YARD_BOT_ROLE: 'worker'
    })

    const envVars = { claude_code_disable_auto_memory: '0' }
    const overriding: ProjectRuntimeContextStore = {
      ...store,
      getProjects: () => [{ ...sampleProject, config: { ...sampleProject.config, envVars } }]
    }
    await expect(
      resolveBotSessionEnv(bound, overriding, undefined, undefined, undefined, {
        provider: 'claude',
        launch,
        platform: 'win32'
      })
    ).resolves.toEqual({ ...envVars, YARD_BOT_ROLE: 'worker' })
  })

  it("leaves Claude's memory on when its settings choose it", async () => {
    const userSettings = join(launch.configDir, 'settings.json')
    const localSettings = join(launch.cwd, '.claude', 'settings.local.json')
    const envFor = async (file: string, settings: string) => {
      await writeFile(file, settings)
      const env = await resolveBotSessionEnv(bot, undefined, undefined, undefined, undefined, {
        provider: 'claude',
        launch
      })
      await rm(file)
      return env
    }
    await expect(envFor(userSettings, '{"autoMemoryDirectory":"~/vault"}')).resolves.toEqual({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(envFor(localSettings, '{"autoMemoryEnabled":true}')).resolves.toEqual({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(envFor(userSettings, '{"autoMemoryEnabled":false}')).resolves.toEqual({
      ...disabled,
      YARD_BOT_ROLE: 'worker'
    })
    await expect(envFor(userSettings, 'not json')).resolves.toEqual({
      ...disabled,
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('keeps notes a bot or its subagent already saved in Claude memory readable', async () => {
    const bucket = launch.cwd.replace(/[^a-zA-Z0-9]/g, '-')
    for (const memory of [
      join(launch.configDir, 'projects', bucket, 'memory'),
      join(launch.configDir, 'agent-memory', 'reviewer'),
      join(launch.cwd, '.claude', 'agent-memory-local', 'reviewer')
    ]) {
      // Claude makes the empty folder itself, so only a note counts.
      await mkdir(memory, { recursive: true })
      const env = () =>
        resolveBotSessionEnv(bot, undefined, undefined, undefined, undefined, {
          provider: 'claude',
          launch
        })
      await expect(env()).resolves.toEqual({ ...disabled, YARD_BOT_ROLE: 'worker' })
      const note = join(memory, 'MEMORY.md')
      await writeFile(note, '- likes tea')
      await expect(env()).resolves.toEqual({ YARD_BOT_ROLE: 'worker' })
      await rm(note)
    }
  })
})
