import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import * as appEnvironment from '../../../../shared/app-lifecycle/app-environment'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import {
  projectOfLaunchDirectory,
  resolveBotLaunchDirectory,
  resolveBotWorkspaceDirectory
} from '../../../bots/bot-workspace-directory'

describe('bot workspace directory', () => {
  const roots: string[] = []

  afterEach(async () => {
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  it('resolves an existing absolute directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-workspace-'))
    roots.push(root)
    expect(resolveBotWorkspaceDirectory(root)).toBe(root)
  })

  it('refuses a missing, relative, blank or WSL path, so the chat stays in the bot home', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-workspace-'))
    roots.push(root)
    expect(resolveBotWorkspaceDirectory(join(root, 'missing'))).toBeUndefined()
    expect(resolveBotWorkspaceDirectory('relative/folder')).toBeUndefined()
    expect(resolveBotWorkspaceDirectory('   ')).toBeUndefined()
    expect(resolveBotWorkspaceDirectory('\\\\wsl$\\Ubuntu\\home\\me')).toBeUndefined()
    expect(resolveBotWorkspaceDirectory('\\\\wsl.localhost\\Ubuntu\\home\\me')).toBeUndefined()
  })

  it('refuses a file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-workspace-'))
    roots.push(root)
    const file = join(root, 'not-a-folder')
    await (await import('node:fs/promises')).writeFile(file, 'x')
    expect(resolveBotWorkspaceDirectory(file)).toBeUndefined()
  })

  it('normalizes a configured workspace path, so a trailing separator or forward slashes still match', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-bot-workspace-'))
    roots.push(root)
    expect(resolveBotWorkspaceDirectory(`${root}${sep}`)).toBe(root)
    expect(resolveBotWorkspaceDirectory(root.split(sep).join('/'))).toBe(root)
  })
})

describe('boundProjectRepoPath：绑定项目即默认工作区', async () => {
  const { boundProjectRepoPath } = await import('../../../bots/bot-workspace-directory')
  const { mkdtemp } = await import('node:fs/promises')
  const root = await mkdtemp(join(tmpdir(), 'orca-bot-project-'))
  const repoPath = join(root, 'repo')
  await (await import('node:fs/promises')).mkdir(repoPath)

  it('绑定了项目的 bot 拿到主仓库路径作为默认工作区', () => {
    expect(
      boundProjectRepoPath(
        { projectId: 'p1', workspace: undefined },
        [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }],
        [{ id: 'r1', path: repoPath, connectionId: null }]
      )
    ).toBe(repoPath)
  })

  it('显式 workspace 优先；没绑定项目、项目缺仓库都返回 undefined', () => {
    expect(
      boundProjectRepoPath(
        { projectId: 'p1', workspace: 'D:\\somewhere' },
        [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }],
        [{ id: 'r1', path: repoPath, connectionId: null }]
      )
    ).toBeUndefined()
    expect(
      boundProjectRepoPath(
        { projectId: undefined, workspace: undefined },
        [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }],
        [{ id: 'r1', path: repoPath, connectionId: null }]
      )
    ).toBeUndefined()
    expect(
      boundProjectRepoPath(
        { projectId: 'p2', workspace: undefined },
        [{ id: 'p2', sourceRepoIds: [], members: [] }],
        []
      )
    ).toBeUndefined()
  })

  it('带会话 host：选项目在该 host 的 repo；远端路径不经本机存在性检查', () => {
    const projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] = [
      {
        id: 'p1',
        sourceRepoIds: ['r1'],
        members: [{ id: 'm2', displayName: 'repo-b', kind: 'git', repoId: 'r2' }]
      }
    ]
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] = [
      { id: 'r1', path: repoPath, connectionId: null },
      { id: 'r2', path: '/home/dev/repo-b', connectionId: 'ssh-1' }
    ]
    // 远端会话：项目在该 host 的 repo 路径即默认工作区（本机 stat 不了远端目录）。
    expect(
      boundProjectRepoPath({ projectId: 'p1', workspace: undefined }, projects, repos, 'ssh:ssh-1')
    ).toBe('/home/dev/repo-b')
    // 本机会话照旧拿本地 repo；host 不匹配的 repo 不参与。
    expect(
      boundProjectRepoPath({ projectId: 'p1', workspace: undefined }, projects, repos, 'local')
    ).toBe(repoPath)
    // 不带 host 保持只认本地。
    expect(boundProjectRepoPath({ projectId: 'p1', workspace: undefined }, projects, repos)).toBe(
      repoPath
    )
  })
})

describe('resolveBotLaunchDirectory：真实 bot 记录形状下的工作区选择', () => {
  const BOT_HOME_ID = '0945cbcf-5d7f-4d6c-9b0e-3b1c2f4a6d8e'
  const roots: string[] = []
  let appRoot = ''

  beforeAll(async () => {
    appRoot = await mkdtemp(join(tmpdir(), 'orca-bot-launch-app-'))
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
    await rm(appRoot, { recursive: true, force: true })
  })

  async function makeDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix))
    roots.push(dir)
    return dir
  }

  const botsRoot = () => join(appRoot, 'userData', 'bots')
  const launch = (overrides: Partial<Parameters<typeof resolveBotLaunchDirectory>[0]> = {}) =>
    resolveBotLaunchDirectory({
      bots: [],
      botFolderId: null,
      botHomeFolder: undefined,
      worktree: `id:folder:${BOT_HOME_ID}`,
      floatingPath: async () => '/floating',
      ...overrides
    })

  it.each([BOT_HOME_ID, `folder:${BOT_HOME_ID}`, `id:folder:${BOT_HOME_ID}`])(
    'botFolderId=%s 时按裸 UUID 的 bot.folderWorkspaceId 匹配到 bot.workspace',
    async (botFolderId) => {
      const workspace = await makeDir('orca-bot-workspace-')
      await expect(
        launch({
          bots: [{ folderWorkspaceId: BOT_HOME_ID, workspace, projectId: undefined }],
          botFolderId,
          botHomeFolder: join(botsRoot(), 'yard')
        })
      ).resolves.toBe(workspace)
    }
  )

  it('绑定项目且未配置 workspace 时取项目主仓库', async () => {
    const repoPath = await makeDir('orca-bot-repo-')
    await expect(
      launch({
        bots: [{ folderWorkspaceId: BOT_HOME_ID, workspace: undefined, projectId: 'p1' }],
        botFolderId: BOT_HOME_ID,
        projects: [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }],
        repos: [{ id: 'r1', path: repoPath, connectionId: null }]
      })
    ).resolves.toBe(repoPath)
  })

  it('项目无 sourceRepoIds 时回退 members 仓库；显式 workspace 无效时也走同一回退', async () => {
    const memberPath = await makeDir('orca-bot-member-')
    const project = {
      id: 'p1',
      sourceRepoIds: [],
      members: [{ id: 'm2', displayName: 'member-repo', kind: 'git' as const, repoId: 'r2' }]
    }
    const repos = [{ id: 'r2', path: memberPath, connectionId: null }]
    await expect(
      launch({
        bots: [{ folderWorkspaceId: BOT_HOME_ID, workspace: undefined, projectId: 'p1' }],
        botFolderId: BOT_HOME_ID,
        projects: [project],
        repos
      })
    ).resolves.toBe(memberPath)
    await expect(
      launch({
        bots: [
          {
            folderWorkspaceId: BOT_HOME_ID,
            workspace: join(memberPath, 'missing'),
            projectId: 'p1'
          }
        ],
        botFolderId: BOT_HOME_ID,
        projects: [project],
        repos
      })
    ).resolves.toBe(memberPath)
  })

  it('显式 workspace 不存在时仍尝试绑定项目的默认主仓库', async () => {
    const repoPath = await makeDir('orca-bot-repo-')
    await expect(
      launch({
        bots: [
          {
            folderWorkspaceId: BOT_HOME_ID,
            workspace: join(repoPath, 'missing'),
            projectId: 'p1'
          }
        ],
        botFolderId: BOT_HOME_ID,
        projects: [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }],
        repos: [{ id: 'r1', path: repoPath, connectionId: null }]
      })
    ).resolves.toBe(repoPath)
  })

  it('无配置或无效 workspace 且无绑定项目时回退 bot home', async () => {
    const botHome = join(botsRoot(), 'yard')
    await mkdir(botHome, { recursive: true })
    await expect(
      launch({
        bots: [{ folderWorkspaceId: BOT_HOME_ID, workspace: undefined, projectId: undefined }],
        botFolderId: BOT_HOME_ID,
        botHomeFolder: botHome
      })
    ).resolves.toBe(botHome)
    await expect(
      launch({
        bots: [
          {
            folderWorkspaceId: BOT_HOME_ID,
            workspace: join(botHome, 'missing'),
            projectId: undefined
          }
        ],
        botFolderId: BOT_HOME_ID,
        botHomeFolder: botHome
      })
    ).resolves.toBe(botHome)
  })

  it('非 bot 文件夹的 floating workspace 分支不变', async () => {
    await expect(
      launch({
        bots: [],
        botFolderId: 'not-a-bot-folder',
        worktree: `id:${FLOATING_TERMINAL_WORKTREE_ID}`,
        floatingPath: async () => '/floating-dir'
      })
    ).resolves.toBe('/floating-dir')
  })
})

describe('projectOfLaunchDirectory：会话目录反查项目', () => {
  const projects: readonly Pick<Project, 'id' | 'sourceRepoIds' | 'members'>[] = [
    {
      id: 'p1',
      sourceRepoIds: ['r1'],
      members: [{ id: 'm2', displayName: 'repo-b', kind: 'git', repoId: 'r2' }]
    },
    {
      id: 'p2',
      sourceRepoIds: [],
      members: [{ id: 'm3', displayName: 'repo-c', kind: 'git', repoId: 'r3' }]
    }
  ]

  it('目录落在项目仓库下（含仓库根本身）命中该项目，反斜杠/正斜杠混写也命中', () => {
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] = [
      { id: 'r1', path: 'D:\\work\\repo-a', connectionId: null },
      { id: 'r2', path: 'D:/work/repo-b', connectionId: null },
      { id: 'r3', path: 'D:\\work\\repo-c', connectionId: null }
    ]
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a\\src')).toBe('p1')
    expect(projectOfLaunchDirectory(projects, repos, 'D:/work/repo-a/src')).toBe('p1')
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-b')).toBe('p1')
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-c\\sub')).toBe('p2')
  })

  it('仓库同级前缀不命中（repo-a2 不是 repo-a 下），远端仓库不参与匹配', () => {
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] = [
      { id: 'r1', path: 'D:\\work\\repo-a', connectionId: null },
      { id: 'r3', path: 'D:\\work\\repo-c', connectionId: 'ssh-1' }
    ]
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a2\\sub')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-c\\sub')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\elsewhere')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, '')).toBeUndefined()
  })

  it('带会话 host：匹配该 host 的 repo，本地/远端同路径各认各的；不带 host 保持只认本地', () => {
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] = [
      { id: 'r1', path: 'D:\\work\\repo-a', connectionId: null },
      { id: 'r2', path: '/home/dev/repo-b', connectionId: 'ssh-1' }
    ]
    // 远端会话的 cwd 命中服务器路径：本地与远端各自得到同一 projectId。
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a\\src', 'local')).toBe('p1')
    expect(projectOfLaunchDirectory(projects, repos, '/home/dev/repo-b/src', 'ssh:ssh-1')).toBe(
      'p1'
    )
    // host 不匹配的 repo 不参与：远端路径不带 host 仍认不到，本地路径在远端会话认不到。
    expect(projectOfLaunchDirectory(projects, repos, '/home/dev/repo-b/src')).toBeUndefined()
    expect(
      projectOfLaunchDirectory(projects, repos, '/home/dev/repo-b/src', 'local')
    ).toBeUndefined()
    expect(
      projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a\\src', 'ssh:ssh-1')
    ).toBeUndefined()
    // 远端仓库对不带 host 的旧调用方保持不可见。
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a\\src')).toBe('p1')
  })

  it('带会话 host：repo 的 executionHostId 字段与 connectionId 一样参与 host 判定', () => {
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>[] = [
      { id: 'r1', path: '/srv/repo-a', connectionId: null, executionHostId: 'runtime:env-1' }
    ]
    expect(projectOfLaunchDirectory(projects, repos, '/srv/repo-a/src', 'runtime:env-1')).toBe('p1')
    expect(projectOfLaunchDirectory(projects, repos, '/srv/repo-a/src', 'local')).toBeUndefined()
  })
})
