import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { BOT_WORK_CHOICE_DEFAULTS } from '../../shared/bots/settings/bot-work-choices'
import {
  botRulesBlock,
  botRulesSections,
  botSessionPreamble,
  buildBotPreamble
} from './turns/bot-preamble'
import { botSessionInstructions } from './chats/bot-session-instructions'
import type { BotTurnContext } from './turns/bot-turn-context'

const HOME = '/bots/yard'
const WORKSPACE = '/work/project'
const BOT = {
  id: 'b1',
  name: 'Yard',
  agent: 'claude' as const,
  folderWorkspaceId: 'home-1',
  choices: BOT_WORK_CHOICE_DEFAULTS
}

function homeFilesystem(soul: string, memory: string) {
  const reads: string[] = []
  const fs = {
    readText: async (path: string): Promise<string | null> => {
      reads.push(path)
      if (path === join(HOME, 'SOUL.md')) {
        return soul
      }
      if (path === join(HOME, 'MEMORY.md')) {
        return memory
      }
      return null
    }
  }
  return { fs, reads }
}

describe('bot instructions when the chat runs in a workspace', () => {
  it('finds the bot by its home and reads SOUL/MEMORY from home, not the launch directory', async () => {
    const { fs, reads } = homeFilesystem('Be brief.', '- ships on Fridays')
    const preamble = await botSessionPreamble(
      [BOT],
      {
        workspaceId: folderWorkspaceKey(BOT.folderWorkspaceId),
        launchDirectory: WORKSPACE,
        homeFolder: HOME
      },
      fs
    )
    expect(preamble).toContain('You are Yard, a bot that runs in Orca.')
    expect(preamble).toContain('Be brief.')
    expect(preamble).toContain('- ships on Fridays')
    expect(reads.toSorted()).toEqual([join(HOME, 'MEMORY.md'), join(HOME, 'SOUL.md')].toSorted())
  })

  it('records the home folder for later turns so memory edits stay in the bot home', async () => {
    const { fs } = homeFilesystem('Be brief.', '- ships on Fridays')
    const launched: Parameters<BotTurnContext['launched']>[] = []
    const context: Pick<BotTurnContext, 'launched' | 'linkedSkillsLaunched'> = {
      launched: (...args) => launched.push(args),
      linkedSkillsLaunched: () => {}
    }
    const text = await botSessionInstructions(
      context,
      [BOT],
      {
        sessionId: 's1',
        provider: 'claude',
        location: { workspaceId: folderWorkspaceKey(BOT.folderWorkspaceId) },
        providerHandleChain: [],
        instructionsEachStart: false
      },
      WORKSPACE,
      null,
      fs,
      HOME
    )
    expect(text).toContain('Be brief.')
    expect(launched).toHaveLength(1)
    // [sessionId, botId, homeFolder, files, ...]
    expect(launched[0]!.slice(0, 3)).toEqual(['s1', 'b1', HOME])
    expect(launched[0]![3]).toEqual({ soul: 'Be brief.', memory: '- ships on Fridays' })
  })
})

describe('bot preamble home and workspace wording', () => {
  it('names the real home and points memory/skills paths there when the chat runs in a workspace', () => {
    const preamble = buildBotPreamble({
      name: 'Yard',
      agent: 'claude',
      soul: null,
      memory: null,
      homeFolder: HOME,
      launchDirectory: WORKSPACE
    })
    expect(preamble).toContain(
      `Your home is ${HOME}; the current folder is a workspace you work in`
    )
    expect(preamble).not.toContain('Your home is the current folder.')
    expect(preamble).toContain(join(HOME, 'memory'))
    expect(preamble).toContain(join(HOME, 'memory', '<topic>.md'))
    expect(preamble).toContain(join(HOME, 'skills', '<name>', 'SKILL.md'))
    expect(preamble).not.toContain('walk every folder under memory/')
    expect(preamble).not.toContain('put details in memory/<topic>.md')
  })

  it('keeps the current-folder wording when the chat runs in the bot home, with home paths made explicit', () => {
    const preamble = buildBotPreamble({
      name: 'Yard',
      agent: 'claude',
      soul: null,
      memory: null,
      homeFolder: HOME,
      launchDirectory: HOME
    })
    expect(preamble).toContain('Your home is the current folder.')
    expect(preamble).toContain(join(HOME, 'memory'))
    expect(preamble).toContain(join(HOME, 'skills', '<name>', 'SKILL.md'))
  })

  it('matches the rules block the launch records, including the home paths', () => {
    const preamble = buildBotPreamble({
      name: 'Yard',
      agent: 'claude',
      soul: null,
      memory: null,
      homeFolder: HOME,
      launchDirectory: WORKSPACE
    })
    expect(preamble).toContain(botRulesSections('claude', HOME).rules)
    expect(botRulesBlock('claude', HOME)).toContain(join(HOME, 'memory'))
  })
})
