import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  projectOfLaunchDirectory,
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
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[] = [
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
    const repos: readonly Pick<Repo, 'id' | 'path' | 'connectionId'>[] = [
      { id: 'r1', path: 'D:\\work\\repo-a', connectionId: null },
      { id: 'r3', path: 'D:\\work\\repo-c', connectionId: 'ssh-1' }
    ]
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-a2\\sub')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\repo-c\\sub')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, 'D:\\work\\elsewhere')).toBeUndefined()
    expect(projectOfLaunchDirectory(projects, repos, '')).toBeUndefined()
  })
})
