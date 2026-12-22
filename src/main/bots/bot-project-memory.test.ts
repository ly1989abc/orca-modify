import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import { appendBotProjectInstructions, appendProjectMemoryInstructions } from './bot-project-memory'
import { projectMemoryFolder } from './bot-project-memory-io'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const remoteReads = vi.hoisted(() => ({ keys: [] as string[], hosts: [] as string[] }))

vi.mock('./bot-project-memory-remote', () => ({
  readProjectMemoryIndexFromHost: (host: string, key: string) => {
    remoteReads.hosts.push(host)
    remoteReads.keys.push(key)
    return Promise.resolve('- 编排层主副本的一条\n')
  }
}))

type ProjectFixture = Pick<
  Project,
  'id' | 'sourceRepoIds' | 'members' | 'config' | 'gitRemoteIdentity'
>

describe('appendProjectMemoryInstructions：项目记忆注入', () => {
  const roots: string[] = []

  afterEach(async () => {
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  const projects: ProjectFixture[] = [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }]
  const repos: Repo[] = [
    { id: 'r1', path: '/work/api', displayName: 'api', badgeColor: '', addedAt: 0 }
  ]

  it('无 remote 项目：读 <root>/local%3A<projectId>，末尾追加 Project memory 节与 worker 收尾行', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 2026-12-16 项目用 pnpm\n')

    const result = await appendProjectMemoryInstructions(
      'BASE PREAMBLE',
      { name: 'Reviewer', memoryRole: 'worker' },
      projects,
      repos,
      '/work/api/src',
      userData
    )
    expect(result).toBe(
      [
        'BASE PREAMBLE',
        `## Project memory（项目共享记忆，路径：${projectMemoryFolder('local:p1', userData)}）`,
        '',
        '- 2026-12-16 项目用 pnpm',
        '',
        '- 索引只有 lead（或 root）可写；你（worker）要沉淀事实就新建 `Reviewer-<topic>.md` 并回执给 TL，不要动 MEMORY.md。'
      ].join('\n')
    )
  })

  it('git remote 项目：键为 git:<host>/<path>，目录跟着键走', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    const withRemote: ProjectFixture[] = [
      {
        id: 'p1',
        sourceRepoIds: ['r1'],
        members: [],
        gitRemoteIdentity: {
          canonicalKey: 'github.com/Org/Repo',
          remoteName: 'origin',
          remoteUrl: 'https://github.com/Org/Repo.git'
        }
      }
    ]
    await mkdir(join(userData, 'git%3Agithub.com%2FOrg%2FRepo'), { recursive: true })
    await writeFile(
      join(userData, 'git%3Agithub.com%2FOrg%2FRepo', 'MEMORY.md'),
      '- 远端主副本的一条\n'
    )

    const result = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      withRemote,
      repos,
      '/work/api',
      userData
    )
    expect(result).toContain('- 远端主副本的一条')
    expect(result).toContain(`路径：${projectMemoryFolder('git:github.com/Org/Repo', userData)}`)
  })

  it('旧目录（冒号拆层）已有索引：兼容读，不强行移动', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local', 'p1'), { recursive: true })
    await writeFile(join(userData, 'local', 'p1', 'MEMORY.md'), '- 旧拆层目录的一条\n')

    const result = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      projects,
      repos,
      '/work/api',
      userData
    )
    expect(result).toContain('- 旧拆层目录的一条')
  })

  it('新键目录没有索引但旧 <projectId> 目录有：兼容读旧目录，不强行移动', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'p1'), { recursive: true })
    await writeFile(join(userData, 'p1', 'MEMORY.md'), '- 旧目录的一条\n')

    const result = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      projects,
      repos,
      '/work/api',
      userData
    )
    expect(result).toContain('- 旧目录的一条')
  })

  it('lead（或 root）拿到的是维护索引的收尾行，不是 worker 行', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 一条\n')

    const lead = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'lead', hostProjects: ['p1'] },
      projects,
      repos,
      '/work/api',
      userData
    )
    expect(lead).toContain('索引由你（lead）维护')

    const root = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'root' },
      projects,
      repos,
      '/work/api',
      userData
    )
    expect(root).toContain('索引由你（root）维护')
  })

  it('目录不在任何项目、项目还没有索引、索引是空的：原样返回', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)

    // 目录不在任何项目仓库下。
    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer' },
        projects,
        repos,
        '/work/elsewhere',
        userData
      )
    ).toBe('BASE')

    // 命中项目但还没有索引文件。
    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer' },
        projects,
        repos,
        '/work/api',
        userData
      )
    ).toBe('BASE')

    // 索引是空的，跟没有一样。
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '  \n')
    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer' },
        projects,
        repos,
        '/work/api',
        userData
      )
    ).toBe('BASE')
  })

  it('没有 preamble 或不是 bot 的会话：不追加', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 一条\n')

    expect(
      await appendProjectMemoryInstructions(
        null,
        { name: 'Reviewer' },
        projects,
        repos,
        '/work/api',
        userData
      )
    ).toBeNull()
    expect(
      await appendProjectMemoryInstructions('BASE', null, projects, repos, '/work/api', userData)
    ).toBe('BASE')
  })

  it('远端读注入：远端有内容用远端的；远端为空回退本机缓存', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 本机缓存的一条\n')

    const readFromHost = (key: string): Promise<string | null> =>
      Promise.resolve(key === 'local:p1' ? '- 编排层主副本的一条\n' : null)

    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer', memoryRole: 'worker' },
        projects,
        repos,
        '/work/api',
        userData,
        readFromHost
      )
    ).toContain('- 编排层主副本的一条')

    // 远端没有（成功返回 null）：读本机缓存。
    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer', memoryRole: 'worker' },
        projects,
        repos,
        '/work/api',
        userData,
        () => Promise.resolve(null)
      )
    ).toContain('- 本机缓存的一条')

    // 远端没有且本机也没有：不追加。
    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer', memoryRole: 'worker' },
        projects,
        repos,
        '/work/elsewhere',
        userData,
        () => Promise.resolve(null)
      )
    ).toBe('BASE')
  })

  it('远端读抛错（连不上编排层）：回退本机缓存，注入仍成立', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 回退本机的一条\n')

    const result = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      projects,
      repos,
      '/work/api',
      userData,
      () => Promise.reject(new Error('host unreachable'))
    )
    expect(result).toContain('- 回退本机的一条')
  })

  it('远端会话：cwd 命中该项目在该 host 的 repo 路径即注入；不带 host 仍认不到', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 远端会话的一条\n')
    const remoteRepos: Repo[] = [
      { id: 'r1', path: '/work/api', displayName: 'api', badgeColor: '', addedAt: 0 },
      {
        id: 'r2',
        path: '/home/dev/api',
        displayName: 'api-ssh',
        badgeColor: '',
        addedAt: 0,
        connectionId: 'conn-a'
      }
    ]

    const injected = await appendProjectMemoryInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      [{ id: 'p1', sourceRepoIds: ['r1', 'r2'], members: [] }],
      remoteRepos,
      '/home/dev/api/src',
      userData,
      undefined,
      'ssh:conn-a'
    )
    expect(injected).toContain('- 远端会话的一条')

    expect(
      await appendProjectMemoryInstructions(
        'BASE',
        { name: 'Reviewer', memoryRole: 'worker' },
        [{ id: 'p1', sourceRepoIds: ['r1', 'r2'], members: [] }],
        remoteRepos,
        '/home/dev/api/src',
        userData
      )
    ).toBe('BASE')
  })
})

/** A complete Project for store-typed fixtures. */
function project(): Project {
  return {
    id: 'p1',
    displayName: 'P1',
    badgeColor: '#000000',
    sourceRepoIds: ['r1'],
    members: [],
    createdAt: 0,
    updatedAt: 0
  }
}

describe('appendBotProjectInstructions：memoryHost 主副本读取', () => {
  const roots: string[] = []

  afterEach(async () => {
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
    remoteReads.keys.length = 0
    remoteReads.hosts.length = 0
  })

  it('store 的 memoryHost 命名编排层：读它的主副本', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)

    const result = await appendBotProjectInstructions(
      'BASE',
      { name: 'Reviewer', memoryRole: 'worker' },
      {
        getProjects: () => [project()],
        getRepos: () => [
          { id: 'r1', path: '/work/api', displayName: 'api', badgeColor: '', addedAt: 0 }
        ],
        getSettings: () => ({ memoryHost: 'build-server' })
      },
      '/work/api'
    )
    expect(remoteReads.hosts).toEqual(['build-server'])
    expect(remoteReads.keys).toEqual(['local:p1'])
    expect(result).toContain('- 编排层主副本的一条')
  })

  it('memoryHost 未设置：读本机，不调远端', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'local%3Ap1'), { recursive: true })
    await writeFile(join(userData, 'local%3Ap1', 'MEMORY.md'), '- 本机的一条\n')
    const previousRoot = process.env.YARD_MEMORY_ROOT
    process.env.YARD_MEMORY_ROOT = userData

    try {
      const result = await appendBotProjectInstructions(
        'BASE',
        { name: 'Reviewer', memoryRole: 'worker' },
        {
          getProjects: () => [project()],
          getRepos: () => [
            { id: 'r1', path: '/work/api', displayName: 'api', badgeColor: '', addedAt: 0 }
          ],
          getSettings: () => ({})
        },
        '/work/api'
      )
      expect(remoteReads.hosts).toEqual([])
      expect(result).toContain('- 本机的一条')
    } finally {
      if (previousRoot === undefined) {
        delete process.env.YARD_MEMORY_ROOT
      } else {
        process.env.YARD_MEMORY_ROOT = previousRoot
      }
    }
  })
})

describe('projectMemoryFolder：目录约定', () => {
  it('键整体编码为单个安全目录名（: 与 / 都转 %XX），不再拆目录层', () => {
    expect(projectMemoryFolder('local:p1', join('U', 'Data'))).toBe(join('U', 'Data', 'local%3Ap1'))
    expect(projectMemoryFolder('git:github.com/Org/Repo', join('U', 'Data'))).toBe(
      join('U', 'Data', 'git%3Agithub.com%2FOrg%2FRepo')
    )
  })
})
