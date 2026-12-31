import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CLAUDE_CONFIG_PROFILES,
  SUPERPOWERS_PLUGIN,
  claudeProfileNameForBot,
  resolveClaudeConfigProfile
} from './claude-project-config-profiles'
import { claudeProfileSdkOptions } from './claude-project-config-options'

describe('claude config profiles', () => {
  let root: string
  let originalRoot: string | undefined

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yard-claude-profiles-'))
    originalRoot = process.env.YARD_CLAUDE_CONFIG_ROOT
    process.env.YARD_CLAUDE_CONFIG_ROOT = root
  })

  afterEach(async () => {
    if (originalRoot === undefined) {
      delete process.env.YARD_CLAUDE_CONFIG_ROOT
    } else {
      process.env.YARD_CLAUDE_CONFIG_ROOT = originalRoot
    }
    await rm(root, { recursive: true, force: true })
  })

  it('dev-worker enables superpowers and a skills whitelist; monitor has no Skill/Agent tools', () => {
    const devWorkerProfile = DEFAULT_CLAUDE_CONFIG_PROFILES['dev-worker']
    const devWorker = claudeProfileSdkOptions(devWorkerProfile)
    expect(devWorkerProfile.plugins).toEqual([SUPERPOWERS_PLUGIN])
    expect(devWorkerProfile.skills).toContain('superpowers:using-superpowers')
    expect(devWorkerProfile.skills).toContain('orca-cli')
    // The seeded skills folder is the whitelist; the SDK skills option bloats the Workflow tool.
    expect(devWorker.skills).toBeUndefined()
    expect(devWorker.strictMcpConfig).toBe(true)
    expect(devWorker.tools).toBeUndefined()
    expect(devWorker.settingSources).toEqual(['user', 'project', 'local'])

    const tl = claudeProfileSdkOptions(DEFAULT_CLAUDE_CONFIG_PROFILES.tl)
    expect(tl.skills).toContain('orca-cli')

    const monitor = claudeProfileSdkOptions(DEFAULT_CLAUDE_CONFIG_PROFILES.monitor)
    expect(monitor.tools).toEqual(['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'])
    expect(monitor.tools).not.toContain('Skill')
    expect(monitor.tools).not.toContain('Agent')
    expect(monitor.skills).toEqual([])
    expect(DEFAULT_CLAUDE_CONFIG_PROFILES.monitor.plugins).toEqual([])
  })

  it('reads profiles/<role>.json overrides from the config root', async () => {
    const dir = join(root, 'profiles')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'dev-worker.json'),
      JSON.stringify({
        tools: ['Read', 'Bash'],
        skills: ['orca-cli'],
        sdkSkills: true,
        plugins: ['custom@marketplace'],
        strictMcpConfig: false,
        settingSources: ['user']
      }),
      'utf8'
    )
    const profile = await resolveClaudeConfigProfile('dev-worker')
    expect(profile.tools).toEqual(['Read', 'Bash'])
    expect(profile.skills).toEqual(['orca-cli'])
    expect(profile.sdkSkills).toBe(true)
    expect(claudeProfileSdkOptions(profile).skills).toEqual(['orca-cli'])
    expect(profile.plugins).toEqual(['custom@marketplace'])
    expect(profile.strictMcpConfig).toBe(false)
    expect(profile.settingSources).toEqual(['user'])
    expect(profile.agents).toEqual(DEFAULT_CLAUDE_CONFIG_PROFILES['dev-worker'].agents)
  })

  it('ignores a malformed override file and picks the profile from the bot role', async () => {
    const dir = join(root, 'profiles')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'tl.json'), '{ not json', 'utf8')
    expect((await resolveClaudeConfigProfile('tl')).plugins).toEqual([])
    expect(claudeProfileNameForBot({ memoryRole: 'worker' })).toBe('worker')
    expect(claudeProfileNameForBot({ memoryRole: 'lead' })).toBe('tl')
    expect(claudeProfileNameForBot({ claudeProfile: 'monitor', memoryRole: 'lead' })).toBe(
      'monitor'
    )
  })

  it('passes an empty settingSources override through to the SDK options', async () => {
    const dir = join(root, 'profiles')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'tl.json'), JSON.stringify({ settingSources: [] }), 'utf8')
    const profile = await resolveClaudeConfigProfile('tl')
    expect(profile.settingSources).toEqual([])
    expect(claudeProfileSdkOptions(profile).settingSources).toEqual([])
  })
})
