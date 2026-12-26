import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestBot } from '../bots/core/bot.test-fixture'
import { resolveBotAutomationRunTarget } from './bot-run-target'

const roots: string[] = []
afterEach(async () => {
  while (roots.length) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function makeDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

const target = { botId: 'bot-1', runsIn: 'chat' as const, resultsTo: 'chat' as const }

function storeFor(options: {
  folderPath: string
  bot?: { workspace?: string; projectId?: string }
  projects?: {
    id: string
    sourceRepoIds: string[]
    members: { id: string; repoId: string; kind: 'git' }[]
  }[]
  repos?: { id: string; path: string; connectionId: null }[]
}) {
  const bot = makeTestBot({ id: 'bot-1', folderWorkspaceId: 'fw-1', ...options.bot })
  return {
    getSettings: () => ({ botsEnabled: true }),
    getBots: () => [bot],
    getFolderWorkspaces: () => [{ id: 'fw-1', folderPath: options.folderPath }],
    getProjects: () => options.projects ?? [],
    getRepos: () => options.repos ?? []
  }
}

describe('resolveBotAutomationRunTarget workspace cwd', () => {
  it('uses a valid configured workspace, like a new chat', async () => {
    const botHome = await makeDir('orca-bot-home-')
    const workspace = await makeDir('orca-bot-workspace-')
    const targetResult = resolveBotAutomationRunTarget(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
      storeFor({ folderPath: botHome, bot: { workspace } }) as never,
      target
    )
    expect(targetResult).toMatchObject({ ok: true, cwd: workspace })
  })

  it('follows the bound project primary repo when workspace is unset or invalid', async () => {
    const botHome = await makeDir('orca-bot-home-')
    const repoPath = await makeDir('orca-bot-repo-')
    const project = {
      id: 'p1',
      sourceRepoIds: ['r1'],
      members: [{ id: 'm1', repoId: 'r1', kind: 'git' as const }]
    }
    const repos = [{ id: 'r1', path: repoPath, connectionId: null }]
    for (const workspace of [undefined, join(botHome, 'missing')]) {
      const result = resolveBotAutomationRunTarget(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
        storeFor({
          folderPath: botHome,
          bot: { workspace, projectId: 'p1' },
          projects: [project],
          repos
        }) as never,
        target
      )
      expect(result).toMatchObject({ ok: true, cwd: repoPath })
    }
  })

  it('falls back to the bot home folder when no workspace or project repo is usable', async () => {
    const botHome = await makeDir('orca-bot-home-')
    const missingWorkspace = join(botHome, 'missing')
    await mkdir(botHome, { recursive: true })
    await writeFile(join(botHome, 'bot.json'), '{}')
    const result = resolveBotAutomationRunTarget(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
      storeFor({
        folderPath: botHome,
        bot: { workspace: missingWorkspace, projectId: 'p-missing' }
      }) as never,
      target
    )
    expect(result).toMatchObject({ ok: true, cwd: botHome })
  })
})
