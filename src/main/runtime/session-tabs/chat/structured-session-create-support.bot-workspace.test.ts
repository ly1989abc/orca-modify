import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveBotWorkspaceDirectory } from '../../../bots/bot-workspace-directory'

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
