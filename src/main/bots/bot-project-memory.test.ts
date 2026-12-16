import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendProjectMemoryInstructions, projectMemoryFolder } from './bot-project-memory'

describe('appendProjectMemoryInstructions：项目记忆注入', () => {
  const roots: string[] = []

  afterEach(async () => {
    while (roots.length) {
      await rm(roots.pop()!, { recursive: true, force: true })
    }
  })

  const projects = [{ id: 'p1', sourceRepoIds: ['r1'], members: [] }]
  const repos = [{ id: 'r1', path: '/work/api', connectionId: null }]

  it('命中项目且索引存在：末尾追加 Project memory 节，含目录与 worker 收尾行', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'yard-memory', 'p1'), { recursive: true })
    await writeFile(join(userData, 'yard-memory', 'p1', 'MEMORY.md'), '- 2026-12-16 项目用 pnpm\n')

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
        `## Project memory（项目共享记忆，路径：${projectMemoryFolder('p1', userData)}）`,
        '',
        '- 2026-12-16 项目用 pnpm',
        '',
        '- 索引只有 lead（或 root）可写；你（worker）要沉淀事实就新建 `Reviewer-<topic>.md` 并回执给 TL，不要动 MEMORY.md。'
      ].join('\n')
    )
  })

  it('lead（或 root）拿到的是维护索引的收尾行，不是 worker 行', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'yard-memory-'))
    roots.push(userData)
    await mkdir(join(userData, 'yard-memory', 'p1'), { recursive: true })
    await writeFile(join(userData, 'yard-memory', 'p1', 'MEMORY.md'), '- 一条\n')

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

  it('目录不在任何项目、或项目还没有索引：原样返回', async () => {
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
    await mkdir(join(userData, 'yard-memory', 'p1'), { recursive: true })
    await writeFile(join(userData, 'yard-memory', 'p1', 'MEMORY.md'), '  \n')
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
    await mkdir(join(userData, 'yard-memory', 'p1'), { recursive: true })
    await writeFile(join(userData, 'yard-memory', 'p1', 'MEMORY.md'), '- 一条\n')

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
})

describe('projectMemoryFolder：目录约定', () => {
  it('落在 <userData>/yard-memory/<projectId>', () => {
    expect(projectMemoryFolder('p1', join('U', 'Data'))).toBe(
      join('U', 'Data', 'yard-memory', 'p1')
    )
  })
})
