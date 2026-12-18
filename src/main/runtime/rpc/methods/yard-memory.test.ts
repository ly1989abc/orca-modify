import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../../bots/bot-project-memory-io'
import { YARD_MEMORY_METHODS } from './yard-memory'
import {
  YardMemoryMigrateKeyParams,
  YardMemoryReadParams,
  YardMemoryWriteFactParams
} from '../../../../shared/rpc-contract/yard-memory-params'
import {
  legacyProjectMemoryFolder,
  projectMemoryFolder
} from '../../../../shared/yard-memory/memory-fs'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: memory RPC handlers ignore RpcContext; these tests pass an empty stand-in.
const emptyRpcContext = {} as never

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

    expect(read && (await read.handler({ key: 'local:p-3' }, emptyRpcContext))).toEqual({
      content: null
    })
    await writeFact!.handler(
      { key: 'local:p-3', file: 'Reviewer-build.md', content: '一条\n' },
      emptyRpcContext
    )
    await writeIndex!.handler({ key: 'local:p-3', content: '- 索引\n' }, emptyRpcContext)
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

describe('yardMemory RPC：主副本 key 迁移', () => {
  let root: string
  const previousRoot = process.env.YARD_MEMORY_ROOT
  const OLD_KEY = 'git:github.com/stablyai/orca'
  const NEW_KEY = 'git:github.com/ly1989abc/orca-modify'
  const NEW_PROJECT_ID = 'github:ly1989abc/orca-modify'
  const OLD_HEADER =
    '> 项目身份：`git:github.com/stablyai/orca`（项目 `github:stablyai/orca`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'
  const NEW_HEADER =
    '> 项目身份：`git:github.com/ly1989abc/orca-modify`（项目 `github:ly1989abc/orca-modify`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-memory-migrate-'))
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

  it('moves the old key folder into the new key and updates the MEMORY.md header', async () => {
    const oldFolder = join(root, 'git%3Agithub.com%2Fstablyai%2Forca')
    await mkdir(oldFolder, { recursive: true })
    await writeFile(join(oldFolder, 'MEMORY.md'), `${OLD_HEADER}- 构建用 pnpm\n`, 'utf8')
    await writeFile(join(oldFolder, 'TL-build.md'), '事实\n', 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    const result = await migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)

    expect(result).toMatchObject({ status: 'moved', conflicts: [] })
    const newFolder = join(root, 'git%3Agithub.com%2Fly1989abc%2Forca-modify')
    expect(existsSync(oldFolder)).toBe(false)
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(
      `${NEW_HEADER}- 构建用 pnpm\n`
    )
    expect(await readFile(join(newFolder, 'TL-build.md'), 'utf8')).toBe('事实\n')

    expect(
      await migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)
    ).toMatchObject({ status: 'no-source' })
  })

  it('merges into an existing target without losing facts and keeps conflicting files', async () => {
    const oldFolder = join(root, 'git%3Agithub.com%2Fstablyai%2Forca')
    const newFolder = join(root, 'git%3Agithub.com%2Fly1989abc%2Forca-modify')
    await mkdir(oldFolder, { recursive: true })
    await mkdir(newFolder, { recursive: true })
    await writeFile(join(oldFolder, 'MEMORY.md'), `${OLD_HEADER}- 旧的索引行\n`, 'utf8')
    await writeFile(join(oldFolder, 'Reviewer-build.md'), '旧事实\n', 'utf8')
    await writeFile(join(oldFolder, 'Unique-old.md'), '独有事实\n', 'utf8')
    await writeFile(join(newFolder, 'MEMORY.md'), `${NEW_HEADER}- 新的索引行\n`, 'utf8')
    await writeFile(join(newFolder, 'Reviewer-build.md'), '新事实\n', 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    const result: unknown = await migrate!.handler(
      { fromKey: OLD_KEY, toKey: NEW_KEY },
      emptyRpcContext
    )

    expect(result).toMatchObject({ status: 'merged' })
    const conflictsValue =
      typeof result === 'object' && result !== null && 'conflicts' in result
        ? result.conflicts
        : undefined
    const conflicts = Array.isArray(conflictsValue)
      ? conflictsValue.filter((entry): entry is string => typeof entry === 'string')
      : []
    const backupFolder =
      typeof result === 'object' &&
      result !== null &&
      'backupFolder' in result &&
      typeof result.backupFolder === 'string'
        ? result.backupFolder
        : undefined
    expect(conflicts).toHaveLength(1)
    expect(backupFolder && existsSync(backupFolder)).toBe(true)
    expect(existsSync(oldFolder)).toBe(false)

    const index = await readFile(join(newFolder, 'MEMORY.md'), 'utf8')
    expect(index).toContain(NEW_HEADER.trim())
    expect(index).not.toContain('stablyai/orca')
    expect(index).toContain('- 新的索引行')
    expect(index).toContain('- 旧的索引行')
    expect(await readFile(join(newFolder, 'Unique-old.md'), 'utf8')).toBe('独有事实\n')
    expect(await readFile(join(newFolder, 'Reviewer-build.md'), 'utf8')).toBe('新事实\n')
    expect(await readFile(join(newFolder, conflicts[0]!), 'utf8')).toBe('旧事实\n')
    expect(await readdir(newFolder)).toEqual(
      expect.arrayContaining(['MEMORY.md', 'Reviewer-build.md', 'Unique-old.md', conflicts[0]!])
    )
  })

  it('rejects unsafe or equal keys in params', () => {
    expect(() =>
      YardMemoryMigrateKeyParams.parse({ fromKey: '../escape', toKey: NEW_KEY })
    ).toThrow()
    expect(() =>
      YardMemoryMigrateKeyParams.parse({ fromKey: OLD_KEY, toKey: 'git:github.com/../etc' })
    ).toThrow()
    expect(() => YardMemoryMigrateKeyParams.parse({ fromKey: OLD_KEY, toKey: OLD_KEY })).toThrow()
    expect(YardMemoryMigrateKeyParams.parse({ fromKey: OLD_KEY, toKey: NEW_KEY })).toEqual({
      fromKey: OLD_KEY,
      toKey: NEW_KEY
    })
  })

  it('handles prefix keys/project ids once and stays idempotent on repeat calls', async () => {
    const fromKey = 'git:github.com/acme/app'
    const toKey = 'git:github.com/acme/app-fork'
    const fromId = 'github:acme/app'
    const toId = 'github:acme/app-fork'
    const sibling = 'git:github.com/acme/app2 / github:acme/app2'
    const oldHeader = `> 项目身份：\`${fromKey}\`（项目 \`${fromId}\`；对照 ${sibling}）。\n`
    const newHeader = `> 项目身份：\`${toKey}\`（项目 \`${toId}\`；对照 ${sibling}）。\n`
    const oldFolder = projectMemoryFolder(fromKey, root)
    const newFolder = projectMemoryFolder(toKey, root)
    await mkdir(oldFolder, { recursive: true })
    await writeFile(join(oldFolder, 'MEMORY.md'), `${oldHeader}- 旧行\n`, 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    await expect(migrate!.handler({ fromKey, toKey }, emptyRpcContext)).resolves.toMatchObject({
      status: 'moved'
    })
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(`${newHeader}- 旧行\n`)
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).not.toContain('app-fork-fork')
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).not.toContain('app-fork2')

    await expect(migrate!.handler({ fromKey, toKey }, emptyRpcContext)).resolves.toMatchObject({
      status: 'no-source'
    })
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(`${newHeader}- 旧行\n`)
  })

  it('merges prefix keys into an already-migrated target without doubling the suffix', async () => {
    const fromKey = 'git:github.com/acme/app'
    const toKey = 'git:github.com/acme/app-fork'
    const fromId = 'github:acme/app'
    const toId = 'github:acme/app-fork'
    const oldHeader = `> 项目身份：\`${fromKey}\`（项目 \`${fromId}\`）。\n`
    const newHeader = `> 项目身份：\`${toKey}\`（项目 \`${toId}\`）。\n`
    const oldFolder = projectMemoryFolder(fromKey, root)
    const newFolder = projectMemoryFolder(toKey, root)
    await mkdir(oldFolder, { recursive: true })
    await mkdir(newFolder, { recursive: true })
    await writeFile(join(oldFolder, 'MEMORY.md'), `${oldHeader}- 旧行\n`, 'utf8')
    await writeFile(join(newFolder, 'MEMORY.md'), `${newHeader}- 新行\n`, 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    await expect(migrate!.handler({ fromKey, toKey }, emptyRpcContext)).resolves.toMatchObject({
      status: 'merged'
    })
    const merged = await readFile(join(newFolder, 'MEMORY.md'), 'utf8')
    expect(merged).toBe(`${newHeader}- 新行\n- 旧行\n`)
    expect(merged).not.toContain('app-fork-fork')
  })

  it('updates only an explicit identity metadata line and leaves fact body text unchanged', async () => {
    const oldId = 'github:stablyai/orca'
    const oldFolder = projectMemoryFolder(OLD_KEY, root)
    const newFolder = projectMemoryFolder(NEW_KEY, root)
    await mkdir(oldFolder, { recursive: true })
    await writeFile(
      join(oldFolder, 'MEMORY.md'),
      [
        '# Memory',
        `项目身份：\`${OLD_KEY}\`（项目 \`${oldId}\`）`,
        `- 事实里引用 ${OLD_KEY} 与 ${oldId} 保持原样`,
        ''
      ].join('\n'),
      'utf8'
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
      await migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)
      expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(
        [
          '# Memory',
          `项目身份：\`${NEW_KEY}\`（项目 \`${NEW_PROJECT_ID}\`）`,
          `- 事实里引用 ${OLD_KEY} 与 ${oldId} 保持原样`,
          ''
        ].join('\n')
      )
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('left 1 MEMORY.md body line(s)'))
    } finally {
      warn.mockRestore()
    }
  })

  it('leaves a body-only old-key mention untouched and records the skipped mention', async () => {
    const oldFolder = projectMemoryFolder(OLD_KEY, root)
    const newFolder = projectMemoryFolder(NEW_KEY, root)
    await mkdir(oldFolder, { recursive: true })
    const body = `# Notes\n- fact mentions ${OLD_KEY} only\n`
    await writeFile(join(oldFolder, 'MEMORY.md'), body, 'utf8')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
      await migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)
      expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(body)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('left 1 MEMORY.md body line(s)'))
    } finally {
      warn.mockRestore()
    }
  })

  it('migrates a legacy split-path source folder to the canonical encoded target', async () => {
    const legacySource = legacyProjectMemoryFolder(OLD_KEY, root)!
    expect(legacySource).not.toBeNull()
    await mkdir(legacySource, { recursive: true })
    await writeFile(join(legacySource, 'MEMORY.md'), `${OLD_HEADER}- 旧索引\n`, 'utf8')
    await writeFile(join(legacySource, 'TL-build.md'), '构建用 pnpm\n', 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    await expect(
      migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)
    ).resolves.toMatchObject({ status: 'moved' })

    const newFolder = projectMemoryFolder(NEW_KEY, root)
    expect(existsSync(legacySource)).toBe(false)
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(`${NEW_HEADER}- 旧索引\n`)
    expect(await readFile(join(newFolder, 'TL-build.md'), 'utf8')).toBe('构建用 pnpm\n')
  })

  it('canonicalizes a legacy target layout and merges an encoded source into it', async () => {
    const sourceFolder = projectMemoryFolder(OLD_KEY, root)
    const legacyTarget = legacyProjectMemoryFolder(NEW_KEY, root)!
    await mkdir(sourceFolder, { recursive: true })
    await mkdir(legacyTarget, { recursive: true })
    await writeFile(join(sourceFolder, 'MEMORY.md'), `${OLD_HEADER}- 旧索引\n`, 'utf8')
    await writeFile(join(legacyTarget, 'MEMORY.md'), `${NEW_HEADER}- 新索引\n`, 'utf8')

    const migrate = YARD_MEMORY_METHODS.find((method) => method.name === 'yardMemory.migrateKey')
    await expect(
      migrate!.handler({ fromKey: OLD_KEY, toKey: NEW_KEY }, emptyRpcContext)
    ).resolves.toMatchObject({ status: 'merged' })

    const newFolder = projectMemoryFolder(NEW_KEY, root)
    expect(existsSync(legacyTarget)).toBe(false)
    expect(await readFile(join(newFolder, 'MEMORY.md'), 'utf8')).toBe(
      `${NEW_HEADER}- 新索引\n- 旧索引\n`
    )
  })
})
