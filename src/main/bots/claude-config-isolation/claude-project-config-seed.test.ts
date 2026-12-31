import { lstat, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ensureClaudeProjectConfig,
  sanitizeClaudeProjectSettings
} from './claude-project-config-seed'
import {
  DEFAULT_CLAUDE_CONFIG_PROFILES,
  SUPERPOWERS_PLUGIN,
  type ClaudeConfigProfile
} from './claude-project-config-profiles'

const PLUGIN_INSTALL_PATH =
  'C:\\Users\\example\\.claude\\plugins\\cache\\claude-plugins-official\\superpowers\\7.0.0'

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

async function makeSourceHome(root: string): Promise<string> {
  const source = join(root, 'source-home')
  await writeJson(join(source, 'settings.json'), {
    env: { ANTHROPIC_AUTH_TOKEN: 'secret-token', ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721' },
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'user-hook' }] }] },
    mcpServers: { playwright: { command: 'npx', args: ['playwright'] } },
    permissions: { allow: ['Bash(*)'] },
    statusLine: { type: 'command', command: 'status' },
    apiKeyHelper: 'get-key',
    theme: 'dark',
    enabledPlugins: {
      [SUPERPOWERS_PLUGIN]: true,
      'other-plugin@claude-plugins-official': true
    }
  })
  await writeJson(join(source, 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: {
      [SUPERPOWERS_PLUGIN]: [{ scope: 'user', installPath: PLUGIN_INSTALL_PATH, version: '7.0.0' }],
      'other-plugin@claude-plugins-official': [{ scope: 'user', installPath: '/other' }]
    }
  })
  await writeJson(join(source, 'plugins', 'known_marketplaces.json'), {
    'claude-plugins-official': { installLocation: '/marketplace', source: { source: 'github' } },
    'other-marketplace': { installLocation: '/other-marketplace', source: { source: 'github' } }
  })
  await mkdir(join(source, 'skills', 'orca-cli'), { recursive: true })
  await writeFile(join(source, 'skills', 'orca-cli', 'SKILL.md'), '# orca-cli\n', 'utf8')
  await mkdir(join(source, 'skills', 'user-private-skill'), { recursive: true })
  await writeFile(join(source, 'skills', 'user-private-skill', 'SKILL.md'), '# private\n', 'utf8')
  await mkdir(join(source, 'agents'), { recursive: true })
  await writeFile(join(source, 'agents', 'code-reviewer.md'), '# code-reviewer\n', 'utf8')
  await writeFile(join(source, 'agents', 'other-agent.md'), '# other\n', 'utf8')
  await mkdir(join(source, 'projects', 'bucket'), { recursive: true })
  await writeFile(join(source, 'projects', 'bucket', 'session.jsonl'), '{}\n', 'utf8')
  return source
}

describe('sanitizeClaudeProjectSettings', () => {
  it('keeps only the plugin allowlist and safe presentation keys; never env/hooks/mcpServers/permissions', () => {
    const settings = sanitizeClaudeProjectSettings(
      {
        env: { ANTHROPIC_AUTH_TOKEN: 'secret' },
        hooks: { SessionStart: [] },
        mcpServers: { user: { command: 'x' } },
        permissions: { allow: ['Bash(*)'] },
        statusLine: { type: 'command' },
        modelPicker: { options: [] },
        apiKeyHelper: 'helper',
        enabledPlugins: { 'other@marketplace': true },
        theme: 'dark'
      },
      [SUPERPOWERS_PLUGIN]
    )
    expect(settings).toEqual({
      theme: 'dark',
      enabledPlugins: { [SUPERPOWERS_PLUGIN]: true }
    })
    expect(JSON.stringify(settings)).not.toContain('secret')
  })

  it('omits enabledPlugins when the profile has no plugins', () => {
    expect(
      sanitizeClaudeProjectSettings({ theme: 'dark', enabledPlugins: { x: true } }, [])
    ).toEqual({ theme: 'dark' })
  })
})

describe('ensureClaudeProjectConfig', () => {
  let root: string
  let source: string
  let configDir: string
  let botHome: string
  let profile: ClaudeConfigProfile

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-claude-config-'))
    source = await makeSourceHome(root)
    configDir = join(root, 'config', 'git%3Agithub.com%2Forg%2Frepo')
    botHome = join(root, 'bot-home')
    await mkdir(join(botHome, 'skills', 'bot-own-skill'), { recursive: true })
    await writeFile(join(botHome, 'skills', 'bot-own-skill', 'SKILL.md'), '# own\n', 'utf8')
    profile = DEFAULT_CLAUDE_CONFIG_PROFILES['dev-worker']
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('seeds sanitized settings, plugins allowlist, skills, agents, minimal .claude.json and projects junction', async () => {
    const result = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome,
      platform: process.platform
    })
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.rebuilt).toBe(true)

    const settings = JSON.parse(await readFile(join(configDir, 'settings.json'), 'utf8'))
    expect(settings.enabledPlugins).toEqual({ [SUPERPOWERS_PLUGIN]: true })
    expect(settings).not.toHaveProperty('env')
    expect(settings).not.toHaveProperty('hooks')
    expect(settings).not.toHaveProperty('mcpServers')
    expect(settings).not.toHaveProperty('permissions')
    expect(settings).not.toHaveProperty('statusLine')

    const installed = JSON.parse(
      await readFile(join(configDir, 'plugins', 'installed_plugins.json'), 'utf8')
    )
    expect(Object.keys(installed.plugins)).toEqual([SUPERPOWERS_PLUGIN])
    expect(installed.plugins[SUPERPOWERS_PLUGIN][0].installPath).toBe(PLUGIN_INSTALL_PATH)
    const known = JSON.parse(
      await readFile(join(configDir, 'plugins', 'known_marketplaces.json'), 'utf8')
    )
    expect(Object.keys(known)).toEqual(['claude-plugins-official'])

    const claudeJson = JSON.parse(await readFile(join(configDir, '.claude.json'), 'utf8'))
    expect(claudeJson).toEqual({ hasCompletedOnboarding: true })

    expect(existsSync(join(configDir, 'skills', 'orca-cli'))).toBe(true)
    expect(existsSync(join(configDir, 'skills', 'bot-own-skill'))).toBe(true)
    expect(existsSync(join(configDir, 'skills', 'user-private-skill'))).toBe(false)
    expect(await readFile(join(configDir, 'agents', 'code-reviewer.md'), 'utf8')).toBe(
      '# code-reviewer\n'
    )
    expect(existsSync(join(configDir, 'agents', 'other-agent.md'))).toBe(false)

    const projects = await lstat(join(configDir, 'projects'))
    expect(projects.isSymbolicLink()).toBe(true)
    expect(await readFile(join(configDir, 'projects', 'bucket', 'session.jsonl'), 'utf8')).toBe(
      '{}\n'
    )
  })

  it('is idempotent and rebuilds when the source settings or installed plugins change', async () => {
    const first = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome
    })
    expect(first.ok && first.rebuilt).toBe(true)
    const settingsBefore = await readFile(join(configDir, 'settings.json'), 'utf8')

    const second = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome
    })
    expect(second.ok && second.rebuilt).toBe(false)

    await writeJson(join(source, 'plugins', 'installed_plugins.json'), {
      version: 2,
      plugins: {
        [SUPERPOWERS_PLUGIN]: [
          { scope: 'user', installPath: '/new-path/superpowers', version: '7.1.0' }
        ]
      }
    })
    const third = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome
    })
    expect(third.ok && third.rebuilt).toBe(true)
    const installed = JSON.parse(
      await readFile(join(configDir, 'plugins', 'installed_plugins.json'), 'utf8')
    )
    expect(installed.plugins[SUPERPOWERS_PLUGIN][0].installPath).toBe('/new-path/superpowers')
    expect(await readFile(join(configDir, 'settings.json'), 'utf8')).toBe(settingsBefore)
    if (first.ok && third.ok) {
      expect(third.fingerprint).not.toBe(first.fingerprint)
    }
  })

  it('drops a skill removed from the profile on rebuild', async () => {
    await ensureClaudeProjectConfig({ configDir, sourceAccountHome: source, profile, botHome })
    expect(existsSync(join(configDir, 'skills', 'orca-cli'))).toBe(true)
    const slim: ClaudeConfigProfile = { ...profile, skills: ['orchestration'], agents: [] }
    const rebuilt = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile: slim,
      botHome
    })
    expect(rebuilt.ok && rebuilt.rebuilt).toBe(true)
    expect(existsSync(join(configDir, 'skills', 'orca-cli'))).toBe(false)
    expect(existsSync(join(configDir, 'skills', 'bot-own-skill'))).toBe(true)
  })

  it('leaves a user-owned directory in place when pruning a removed skill', async () => {
    await ensureClaudeProjectConfig({ configDir, sourceAccountHome: source, profile, botHome })
    const skillPath = join(configDir, 'skills', 'orca-cli')
    await unlink(skillPath)
    await mkdir(skillPath, { recursive: true })
    await writeFile(join(skillPath, 'user-file.txt'), 'keep me', 'utf8')
    const slim: ClaudeConfigProfile = { ...profile, skills: ['orchestration'], agents: [] }
    const rebuilt = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile: slim,
      botHome
    })
    expect(rebuilt.ok).toBe(true)
    expect(rebuilt.warnings.some((warning) => warning.includes('orca-cli'))).toBe(true)
    expect(await readFile(join(skillPath, 'user-file.txt'), 'utf8')).toBe('keep me')
  })

  it('rebuilds when a selected agent file changes content', async () => {
    await ensureClaudeProjectConfig({ configDir, sourceAccountHome: source, profile, botHome })
    await writeFile(join(source, 'agents', 'code-reviewer.md'), '# code-reviewer v2\n', 'utf8')
    const rebuilt = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome
    })
    expect(rebuilt.ok && rebuilt.rebuilt).toBe(true)
    expect(await readFile(join(configDir, 'agents', 'code-reviewer.md'), 'utf8')).toBe(
      '# code-reviewer v2\n'
    )
  })

  it('repairs missing managed skills, agents and plugins on the next launch', async () => {
    await ensureClaudeProjectConfig({ configDir, sourceAccountHome: source, profile, botHome })
    await unlink(join(configDir, 'skills', 'orca-cli'))
    await unlink(join(configDir, 'agents', 'code-reviewer.md'))
    await unlink(join(configDir, 'plugins', 'installed_plugins.json'))
    const repaired = await ensureClaudeProjectConfig({
      configDir,
      sourceAccountHome: source,
      profile,
      botHome
    })
    expect(repaired.ok && repaired.rebuilt).toBe(true)
    expect(existsSync(join(configDir, 'skills', 'orca-cli'))).toBe(true)
    expect(existsSync(join(configDir, 'agents', 'code-reviewer.md'))).toBe(true)
    expect(existsSync(join(configDir, 'plugins', 'installed_plugins.json'))).toBe(true)
  })

  it('returns ok:false instead of throwing when the config directory cannot be created', async () => {
    const blocker = join(root, 'blocker')
    await writeFile(blocker, 'not a directory', 'utf8')
    const result = await ensureClaudeProjectConfig({
      configDir: join(blocker, 'nested'),
      sourceAccountHome: source,
      profile
    })
    expect(result.ok).toBe(false)
  })
})
