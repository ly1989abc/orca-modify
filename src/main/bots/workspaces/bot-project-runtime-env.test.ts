import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, ProjectHostSetup } from '../../../shared/project/project-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { ProjectSecretResolver } from '../../credentials/project-secrets/project-secret-resolver'
import type {
  ProjectRuntimeContextStore,
  ResolveProjectRuntimeContextArgs
} from '../../runtime/project-context/project-runtime-context-resolver'
import { resolveBotSessionEnvForRecord } from '../bot-session-env-wiring'
import { resolveBotProjectRuntimeEnv } from './bot-project-runtime-env'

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

type EnvRecord = Parameters<typeof resolveBotSessionEnvForRecord>[0]['record']

function envRecord(
  overrides: {
    launchDirectory?: string
    executionHostId?: string
    provider?: string
  } = {}
): EnvRecord {
  return {
    launchDirectory: overrides.launchDirectory,
    provider: overrides.provider ?? 'claude',
    location: { executionHostId: overrides.executionHostId }
  }
}

describe('resolveBotProjectRuntimeEnv', () => {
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
      resolveBotSessionEnvForRecord({
        bot: bot(),
        store: undefined,
        record: envRecord(),
        routerEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
      })
    ).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974',
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('routerEnv 为空或未传时不注入路由台变量', async () => {
    await expect(
      resolveBotSessionEnvForRecord({
        bot: bot(),
        store: undefined,
        record: envRecord(),
        routerEnv: async () => ({})
      })
    ).resolves.not.toHaveProperty('ANTHROPIC_BASE_URL')
    await expect(
      resolveBotSessionEnvForRecord({ bot: bot(), store: undefined, record: envRecord() })
    ).resolves.not.toHaveProperty('ANTHROPIC_BASE_URL')
  })

  it('非 bot 会话（bot 为 null）不受 routerEnv 影响', async () => {
    await expect(
      resolveBotSessionEnvForRecord({
        bot: null,
        store: undefined,
        record: envRecord(),
        routerEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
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
      resolveBotSessionEnvForRecord({
        bot: bot({ memoryRole: 'root' }),
        store: undefined,
        record: envRecord()
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'root'
    })
    await expect(
      resolveBotSessionEnvForRecord({ bot: bot({}), store: undefined, record: envRecord() })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(
      resolveBotSessionEnvForRecord({ bot: null, store: undefined, record: envRecord() })
    ).resolves.toEqual({})
  })

  it('lead 在其 hostProjects 项目的仓库里注入 lead，别的目录读作 worker', async () => {
    const store = roleStore('/work/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: lead,
        store,
        record: envRecord({ launchDirectory: '/work/api/src' })
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'lead'
    })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: lead,
        store,
        record: envRecord({ launchDirectory: '/work/elsewhere' })
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    await expect(
      resolveBotSessionEnvForRecord({ bot: lead, store, record: envRecord() })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('lead 没认领该项目、或认领了别的不相干项目，都读作 worker', async () => {
    const store = roleStore('/work/api')
    const unclaimed = bot({ memoryRole: 'lead', hostProjects: ['proj_other'] })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: unclaimed,
        store,
        record: envRecord({ launchDirectory: '/work/api' })
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    const bareLead = bot({ memoryRole: 'lead' })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: bareLead,
        store,
        record: envRecord({ launchDirectory: '/work/api' })
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
  })

  it('未 pin、空路径或旧 bot home 目录不会抛错，按 worker 处理', async () => {
    const store = roleStore('/work/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    for (const launchDirectory of [undefined, '', '/bots/yard']) {
      await expect(
        resolveBotSessionEnvForRecord({
          bot: lead,
          store,
          record: envRecord({ launchDirectory })
        })
      ).resolves.toMatchObject({
        YARD_BOT_ROLE: 'worker'
      })
    }
  })

  it('root 不看目录，处处都是 root', async () => {
    const store = roleStore('/work/api')
    await expect(
      resolveBotSessionEnvForRecord({
        bot: bot({ memoryRole: 'root' }),
        store,
        record: envRecord({ launchDirectory: '/work/elsewhere' })
      })
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'root' })
  })

  it('远端会话：cwd 命中项目在该 host 的 repo 即 lead；不带 host 的远端路径仍读作 worker', async () => {
    const store = roleStore('/work/api', '/home/dev/api')
    const lead = bot({ memoryRole: 'lead', hostProjects: ['proj_bot'] })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: lead,
        store,
        record: envRecord({ launchDirectory: '/home/dev/api/src', executionHostId: 'ssh:conn-a' })
      })
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'lead' })
    await expect(
      resolveBotSessionEnvForRecord({
        bot: lead,
        store,
        record: envRecord({ launchDirectory: '/home/dev/api/src' })
      })
    ).resolves.toMatchObject({
      YARD_BOT_ROLE: 'worker'
    })
    // 本地会话不受远端 repo 影响，本地 repo 路径照旧。
    await expect(
      resolveBotSessionEnvForRecord({
        bot: lead,
        store,
        record: envRecord({ launchDirectory: '/work/api/src', executionHostId: 'local' })
      })
    ).resolves.toMatchObject({ YARD_BOT_ROLE: 'lead' })
  })
})

describe('resolveBotSessionEnv：auto-memory 与角色、路由台共存', () => {
  let root: string
  let launch: { cwd: string; configDir: string }

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'orca-bot-memory-')))
    launch = { cwd: join(root, 'bots', 'bot-1'), configDir: join(root, 'claude') }
    await mkdir(launch.cwd, { recursive: true })
    await mkdir(launch.configDir)
    vi.stubEnv('CLAUDE_CODE_MANAGED_SETTINGS_PATH', join(root, 'managed'))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('Claude bot 同时保留项目 env、路由台变量、共享记忆角色与 auto-memory 守卫', async () => {
    await expect(
      resolveBotSessionEnvForRecord({
        bot: { id: 'bot-1', projectId: 'proj_bot', memoryRole: 'root' },
        store: makeStore(),
        record: envRecord({ provider: 'claude' }),
        launch,
        routerEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
      })
    ).resolves.toEqual({
      APP_ENV: 'staging',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      YARD_BOT_ROLE: 'root'
    })
  })

  it('非 Claude bot 不注入 auto-memory 守卫，但角色照旧注入', async () => {
    await expect(
      resolveBotSessionEnvForRecord({
        bot: { id: 'bot-1', memoryRole: 'root' },
        store: undefined,
        record: envRecord({ provider: 'codex' }),
        launch
      })
    ).resolves.toEqual({ YARD_BOT_ROLE: 'root' })
  })
})
