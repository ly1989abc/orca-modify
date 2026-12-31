import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '#shared/project/project-types'
import type { Repo } from '#shared/repository/repo-types'
import { resolveBotSessionEnvForRecord } from '../bot-session-env-wiring'
import { readClaudeSettingsAuthEnv } from './claude-project-config-auth'
import { claudeProjectConfigDir, claudeProjectConfigKeyForBot } from './claude-project-config-dir'
import { claudeProjectConfigProfileOptionsForSession } from './claude-project-config-options'
import {
  claudeConfigIsolationOf,
  claudeConfigIsolationEnvForSession,
  prepareBotClaudeConfigIsolation
} from './claude-project-config-session'

const project: Project = {
  id: 'proj-1',
  displayName: 'Repo',
  badgeColor: '#3b82f6',
  sourceRepoIds: ['repo-1'],
  members: [],
  gitRemoteIdentity: {
    canonicalKey: 'github.com/org/repo',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/org/repo.git'
  },
  createdAt: 1,
  updatedAt: 1
}

type ConfigRepo = Pick<
  Repo,
  'id' | 'path' | 'connectionId' | 'executionHostId' | 'gitRemoteIdentity'
>

const repo: ConfigRepo = {
  id: 'repo-1',
  path: '/work/repo',
  connectionId: null,
  executionHostId: 'local',
  gitRemoteIdentity: project.gitRemoteIdentity
}

const KEY = 'git:github.com/org/repo'

async function makeSourceHome(root: string): Promise<string> {
  const source = join(root, 'source-home')
  await mkdir(join(source, 'plugins'), { recursive: true })
  await mkdir(join(source, 'skills', 'orca-cli'), { recursive: true })
  await mkdir(join(source, 'agents'), { recursive: true })
  await mkdir(join(source, 'projects', 'bucket'), { recursive: true })
  await writeFile(join(source, 'skills', 'orca-cli', 'SKILL.md'), '# orca-cli\n', 'utf8')
  await writeFile(join(source, 'agents', 'code-reviewer.md'), '# reviewer\n', 'utf8')
  await writeFile(join(source, 'projects', 'bucket', 's.jsonl'), '{}\n', 'utf8')
  await writeFile(
    join(source, 'settings.json'),
    JSON.stringify({
      env: {
        ANTHROPIC_AUTH_TOKEN: 'source-token',
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721',
        CLAUDE_CONFIG_DIR: '/should-not-copy',
        USER_SETTING: 'nope'
      },
      hooks: { PreToolUse: [] },
      mcpServers: { user: { command: 'x' } },
      enabledPlugins: { 'other@marketplace': true }
    }),
    'utf8'
  )
  await writeFile(
    join(source, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: {} }),
    'utf8'
  )
  await writeFile(join(source, 'plugins', 'known_marketplaces.json'), '{}', 'utf8')
  return source
}

type TestBot = {
  id: string
  agent: 'claude' | 'codex'
  projectSecretGrants: string[]
  skillProjects: string[]
  memoryRole: 'root' | 'lead' | 'worker'
  projectId?: string
  claudeProfile?: 'monitor' | 'tl' | 'worker' | 'dev-worker'
}

function baseBot(overrides: Partial<TestBot> = {}): TestBot {
  return {
    id: 'bot-1',
    agent: 'claude',
    projectSecretGrants: [],
    skillProjects: [],
    memoryRole: 'lead',
    ...overrides
  }
}

function isolationRecord(sessionId: string, accountHomePath: string) {
  return {
    sessionId,
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: accountHomePath },
    location: { executionHostId: 'local', wslDistro: null }
  }
}

describe('claudeProjectConfigKeyForBot', () => {
  it('uses the bound project memory key, then hostProjects, then the launch directory', () => {
    const store = { getProjects: () => [project], getRepos: () => [repo] }
    expect(claudeProjectConfigKeyForBot({ bot: { projectId: 'proj-1' }, store })).toBe(KEY)
    expect(claudeProjectConfigKeyForBot({ bot: { hostProjects: ['proj-1'] }, store })).toBe(KEY)
    expect(
      claudeProjectConfigKeyForBot({
        bot: {},
        store,
        launchDirectory: '/work/repo/src'
      })
    ).toBe(KEY)
    expect(claudeProjectConfigKeyForBot({ bot: {}, store })).toBeUndefined()
  })

  it('encodes the key into one safe folder name under the configured root', () => {
    const root = join(tmpdir(), 'yard-claude-root')
    expect(claudeProjectConfigDir(KEY, root)).toBe(join(root, 'git%3Agithub.com%2Forg%2Frepo'))
  })
})

describe('readClaudeSettingsAuthEnv', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-claude-auth-'))
    await makeSourceHome(root)
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('reads only whitelisted auth keys into memory, never the config dir pin or other settings', async () => {
    const env = await readClaudeSettingsAuthEnv(join(root, 'source-home'))
    expect(env).toEqual({
      ANTHROPIC_AUTH_TOKEN: 'source-token',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(env).not.toHaveProperty('USER_SETTING')
  })

  it('returns an empty object when the settings file is missing or malformed', async () => {
    expect(await readClaudeSettingsAuthEnv(join(root, 'missing'))).toEqual({})
    await writeFile(join(root, 'bad.json'), 'not json', 'utf8')
    expect(await readClaudeSettingsAuthEnv(root)).toEqual({})
  })
})

describe('prepareBotClaudeConfigIsolation', () => {
  let root: string
  let source: string
  let originalRoot: string | undefined
  let originalDisabled: string | undefined
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-claude-isolation-'))
    source = await makeSourceHome(root)
    originalRoot = process.env.YARD_CLAUDE_CONFIG_ROOT
    originalDisabled = process.env.YARD_CLAUDE_CONFIG_DISABLED
    process.env.YARD_CLAUDE_CONFIG_ROOT = join(root, 'config-root')
    delete process.env.YARD_CLAUDE_CONFIG_DISABLED
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    warn.mockRestore()
    if (originalRoot === undefined) {
      delete process.env.YARD_CLAUDE_CONFIG_ROOT
    } else {
      process.env.YARD_CLAUDE_CONFIG_ROOT = originalRoot
    }
    if (originalDisabled === undefined) {
      delete process.env.YARD_CLAUDE_CONFIG_DISABLED
    } else {
      process.env.YARD_CLAUDE_CONFIG_DISABLED = originalDisabled
    }
    await rm(root, { recursive: true, force: true })
  })

  const settings = { botClaudeConfigIsolation: true }
  const store = {
    getProjects: () => [project],
    getRepos: () => [repo],
    getSettings: () => settings
  }

  it('seeds the project directory and resolves env and profile options for the session', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-1', join(root, 'default-home')),
      sourceAccountHome: source
    })
    const configDir = claudeProjectConfigDir(KEY, join(root, 'config-root'))
    expect(claudeConfigIsolationOf('sess-1')?.configDir).toBe(configDir)

    const env = await resolveBotSessionEnvForRecord({
      bot: baseBot({ projectId: 'proj-1' }),
      store: undefined,
      record: {
        launchDirectory: undefined,
        provider: 'claude',
        location: {},
        sessionId: 'sess-1'
      },
      routerEnv: async () => ({
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974',
        ANTHROPIC_AUTH_TOKEN: 'router-token'
      })
    })
    expect(env.CLAUDE_CONFIG_DIR).toBe(configDir)
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe('router-token')
    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:19974')

    const options = claudeProjectConfigProfileOptionsForSession('sess-1', {})
    expect(options?.tools).toBeUndefined()
    expect(options?.strictMcpConfig).toBe(true)
    expect(options?.skills).toContain('orca-cli')
  })

  it('stays off when the global switch is false or YARD_CLAUDE_CONFIG_DISABLED=1', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store: { ...store, getSettings: () => ({ botClaudeConfigIsolation: false }) },
      record: isolationRecord('sess-off', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-off')).toBeUndefined()

    process.env.YARD_CLAUDE_CONFIG_DISABLED = '1'
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-env-off', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-env-off')).toBeUndefined()
  })

  it('falls back without isolation when the launch already pins CLAUDE_CONFIG_DIR', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store: {
        ...store,
        getSettings: () => ({
          ...settings,
          agentDefaultEnv: { claude: { CLAUDE_CONFIG_DIR: '/custom' } }
        })
      },
      record: isolationRecord('sess-user-pin', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-user-pin')).toBeUndefined()
    expect(warn).toHaveBeenCalled()

    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-account-pin', '/managed/account-home')
    })
    expect(claudeConfigIsolationOf('sess-account-pin')).toBeUndefined()
  })

  it('drops isolation when the launch env is discovered to pin CLAUDE_CONFIG_DIR', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-shadow', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-shadow')).toBeDefined()
    expect(
      claudeConfigIsolationEnvForSession('sess-shadow', {
        configDir: join(root, 'default-home'),
        env: { CLAUDE_CONFIG_DIR: '/managed/account-home' }
      })
    ).toBeUndefined()
    expect(claudeConfigIsolationOf('sess-shadow')).toBeUndefined()
    expect(
      claudeProjectConfigProfileOptionsForSession('sess-shadow', {
        CLAUDE_CONFIG_DIR: '/managed/account-home'
      })
    ).toBeUndefined()
  })

  it('falls back without isolation when seeding fails', async () => {
    const configRoot = join(root, 'config-root')
    const configDir = claudeProjectConfigDir(KEY, configRoot)
    await mkdir(configRoot, { recursive: true })
    await writeFile(configDir, 'blocking file', 'utf8')

    await expect(
      prepareBotClaudeConfigIsolation({
        bot: baseBot({ projectId: 'proj-1' }),
        store,
        record: isolationRecord('sess-fail', join(root, 'default-home')),
        sourceAccountHome: source
      })
    ).resolves.toBeUndefined()
    expect(claudeConfigIsolationOf('sess-fail')).toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })

  it('does not isolate read-only sessions', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-readonly', join(root, 'default-home')),
      sourceAccountHome: source,
      readOnly: true
    })
    expect(claudeConfigIsolationOf('sess-readonly')).toBeUndefined()
  })

  it('never seeds or injects env for a non-Claude bot session', async () => {
    const codexBot = baseBot({ agent: 'codex', projectId: 'proj-1' })
    await prepareBotClaudeConfigIsolation({
      bot: codexBot,
      store,
      record: isolationRecord('sess-codex', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-codex')).toBeUndefined()
    expect(existsSync(claudeProjectConfigDir(KEY, join(root, 'config-root')))).toBe(false)

    const env = await resolveBotSessionEnvForRecord({
      bot: codexBot,
      store: undefined,
      record: {
        launchDirectory: undefined,
        provider: 'codex',
        location: {},
        sessionId: 'sess-codex'
      }
    })
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN')
  })

  it('does not merge isolation env into a non-Claude session even when that session id was prepared', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: isolationRecord('sess-shared', join(root, 'default-home')),
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-shared')).toBeDefined()
    const env = await resolveBotSessionEnvForRecord({
      bot: baseBot({ projectId: 'proj-1' }),
      store: undefined,
      record: {
        launchDirectory: undefined,
        provider: 'codex',
        location: {},
        sessionId: 'sess-shared'
      }
    })
    expect(env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN')
  })

  it('skips sessions on a remote execution host or inside WSL', async () => {
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: {
        ...isolationRecord('sess-remote', join(root, 'default-home')),
        location: { executionHostId: 'remote-1', wslDistro: null }
      },
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-remote')).toBeUndefined()
    await prepareBotClaudeConfigIsolation({
      bot: baseBot({ projectId: 'proj-1' }),
      store,
      record: {
        ...isolationRecord('sess-wsl', join(root, 'default-home')),
        location: { executionHostId: 'local', wslDistro: 'Ubuntu' }
      },
      sourceAccountHome: source
    })
    expect(claudeConfigIsolationOf('sess-wsl')).toBeUndefined()
    expect(existsSync(claudeProjectConfigDir(KEY, join(root, 'config-root')))).toBe(false)
  })
})
