import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../../bots/bot-project-memory-io'
import { YARD_MEMORY_METHODS } from './yard-memory'
import {
  YardMemoryReadParams,
  YardMemoryWriteFactParams
} from '../../../../shared/rpc-contract/yard-memory-params'

describe('yardMemory RPC：主副本读写', () => {
  let root: string
  const previousRoot = process.env.YARD_MEMORY_ROOT

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-memory-rpc-'))
    process.env.YARD_MEMORY_ROOT = root
  })

  afterEach(async () => {
    if (previousRoot === undefined) {
      delete process.env.YARD_MEMORY_ROOT
    } else {
      process.env.YARD_MEMORY_ROOT = previousRoot
    }
    await rm(root, { recursive: true, force: true })
  })

  it('read：返回 <root>/<key>/MEMORY.md 的内容；还没有索引时 content 为 null', async () => {
    await writeYardMemoryIndex('git:github.com/Org/Repo', '- 构建用 pnpm\n')

    expect(await readYardMemoryIndex('git:github.com/Org/Repo')).toBe('- 构建用 pnpm\n')
    expect(await readYardMemoryIndex('local:p-2')).toBeNull()
  })

  it('writeFact：建键目录并写事实文件；writeIndex 写 MEMORY.md', async () => {
    await writeYardMemoryFact('git:github.com/Org/Repo', 'Reviewer-build.md', '构建用 pnpm\n')
    expect(
      await readFile(join(root, 'git%3Agithub.com%2FOrg%2FRepo', 'Reviewer-build.md'), 'utf8')
    ).toBe('构建用 pnpm\n')

    await writeYardMemoryIndex('local:p-2', '- 一条\n')
    expect(await readFile(join(root, 'local%3Ap-2', 'MEMORY.md'), 'utf8')).toBe('- 一条\n')
  })

  it('read：旧拆层目录（冒号变目录层）里的索引兼容读', async () => {
    await mkdir(join(root, 'git', 'github.com', 'Org', 'Repo'), { recursive: true })
    await writeFile(
      join(root, 'git', 'github.com', 'Org', 'Repo', 'MEMORY.md'),
      '- 旧拆层目录的一条\n'
    )
    expect(await readYardMemoryIndex('git:github.com/Org/Repo')).toBe('- 旧拆层目录的一条\n')
  })

  it('方法：read/writeFact/writeIndex 按 registry 定义工作', async () => {
    const read = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.read')
    const writeFact = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.writeFact')
    const writeIndex = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.writeIndex')

    expect(read && (await read.handler({ key: 'local:p-3' }, {} as never))).toEqual({
      content: null
    })
    await writeFact!.handler(
      { key: 'local:p-3', file: 'Reviewer-build.md', content: '一条\n' },
      {} as never
    )
    await writeIndex!.handler({ key: 'local:p-3', content: '- 索引\n' }, {} as never)
    expect(await readYardMemoryIndex('local:p-3')).toBe('- 索引\n')
    expect(await readFile(join(root, 'local%3Ap-3', 'Reviewer-build.md'), 'utf8')).toBe('一条\n')
  })

  it('params 校验：穿越与非法字符的 key/file 被拒绝', () => {
    expect(() => YardMemoryReadParams.parse({ key: '../escape' })).toThrow()
    expect(() => YardMemoryReadParams.parse({ key: 'git:github.com/../etc' })).toThrow()
    expect(() => YardMemoryReadParams.parse({ key: '' })).toThrow()
    expect(() => YardMemoryReadParams.parse({ key: 'local:p-1', extra: 1 })).toThrow()

    expect(() =>
      YardMemoryWriteFactParams.parse({
        key: 'local:p-1',
        file: '../MEMORY.md',
        content: 'x'
      })
    ).toThrow()
    expect(() =>
      YardMemoryWriteFactParams.parse({
        key: 'local:p-1',
        file: 'a/b.md',
        content: 'x'
      })
    ).toThrow()
    expect(() =>
      YardMemoryWriteFactParams.parse({ key: 'local:p-1', file: 'a.md', content: 'x', extra: 1 })
    ).toThrow()

    // 合法键照常通过。
    expect(YardMemoryReadParams.parse({ key: 'git:github.com/Org/Repo' })).toEqual({
      key: 'git:github.com/Org/Repo'
    })
    expect(
      YardMemoryWriteFactParams.parse({ key: 'local:p-1', file: 'a.md', content: 'x' })
    ).toEqual({ key: 'local:p-1', file: 'a.md', content: 'x' })
  })
})
