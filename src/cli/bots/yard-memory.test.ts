import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { YARD_MEMORY_HANDLERS } from './yard-memory'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const localClient = { isRemote: false } as unknown as RuntimeClient

describe('yard-memory CLI：执行环境写通道', () => {
  let root: string
  const previousRoot = process.env.YARD_MEMORY_ROOT

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-memory-cli-'))
    process.env.YARD_MEMORY_ROOT = root
  })

  afterEach(async () => {
    if (previousRoot === undefined) {
      delete process.env.YARD_MEMORY_ROOT
    } else {
      process.env.YARD_MEMORY_ROOT = previousRoot
    }
    await rm(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('add 本机：写 <root>/<键目录>/<file>（键整体编码为单个目录名）', async () => {
    await YARD_MEMORY_HANDLERS['yard-memory add']({
      flags: new Map([
        ['key', 'git:github.com/Org/Repo'],
        ['file', 'Reviewer-build.md'],
        ['text', '构建用 pnpm']
      ]),
      client: localClient,
      cwd: root,
      json: false
    })
    expect(
      await readFile(join(root, 'git%3Agithub.com%2FOrg%2FRepo', 'Reviewer-build.md'), 'utf8')
    ).toBe('构建用 pnpm')
  })

  it('index 本机：--text-file 的全文进 MEMORY.md', async () => {
    const draft = join(root, 'MEMORY.draft.md')
    await writeFile(draft, '- 一条\n- 另一条\n', 'utf8')
    await YARD_MEMORY_HANDLERS['yard-memory index']({
      flags: new Map([
        ['key', 'local:p-9'],
        ['text-file', draft]
      ]),
      client: localClient,
      cwd: root,
      json: false
    })
    expect(await readFile(join(root, 'local%3Ap-9', 'MEMORY.md'), 'utf8')).toBe(
      '- 一条\n- 另一条\n'
    )
  })

  it('add/index 远端（--environment 选了 server）：走 yardMemory.writeFact/writeIndex RPC', async () => {
    const calls: { method: string; params: unknown }[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    const remoteClient = {
      isRemote: true,
      call: async (method: string, params?: unknown) => {
        calls.push({ method, params })
        return { id: 'r', ok: true, result: { written: true }, _meta: { runtimeId: 'r' } }
      }
    } as unknown as RuntimeClient

    await YARD_MEMORY_HANDLERS['yard-memory add']({
      flags: new Map([
        ['key', 'git:github.com/Org/Repo'],
        ['file', 'Reviewer-build.md'],
        ['text', '远端事实']
      ]),
      client: remoteClient,
      cwd: root,
      json: false
    })
    await writeFile(join(root, 'MEMORY.draft.md'), '- 一条\n- 另一条\n', 'utf8')
    await YARD_MEMORY_HANDLERS['yard-memory index']({
      flags: new Map([
        ['key', 'git:github.com/Org/Repo'],
        ['text-file', join(root, 'MEMORY.draft.md')]
      ]),
      client: remoteClient,
      cwd: root,
      json: false
    })

    expect(calls).toEqual([
      {
        method: 'yardMemory.writeFact',
        params: { key: 'git:github.com/Org/Repo', file: 'Reviewer-build.md', content: '远端事实' }
      },
      {
        method: 'yardMemory.writeIndex',
        params: { key: 'git:github.com/Org/Repo', content: '- 一条\n- 另一条\n' }
      }
    ])
  })

  it('add 非法 key 或 file：拒绝且不落盘', async () => {
    for (const key of ['../escape', 'github.com/Org/Repo', 'git:github.com/../etc']) {
      await expect(
        YARD_MEMORY_HANDLERS['yard-memory add']({
          flags: new Map([
            ['key', key],
            ['file', 'a.md'],
            ['text', 'x']
          ]),
          client: localClient,
          cwd: root,
          json: false
        })
      ).rejects.toThrow(RuntimeClientError)
    }
    await expect(
      YARD_MEMORY_HANDLERS['yard-memory add']({
        flags: new Map([
          ['key', 'local:p-9'],
          ['file', '../MEMORY.md'],
          ['text', 'x']
        ]),
        client: localClient,
        cwd: root,
        json: false
      })
    ).rejects.toThrow(RuntimeClientError)
  })
})
