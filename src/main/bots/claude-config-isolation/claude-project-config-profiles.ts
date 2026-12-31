// Role profiles for isolated Claude bot sessions; ~/.yard/claude-config/profiles/<role>.json overrides.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlainRecord } from '#shared/validation/plain-record'
import { claudeProfileOverridesDir } from './claude-project-config-dir'

export const CLAUDE_PROFILE_NAMES = ['monitor', 'tl', 'worker', 'dev-worker'] as const
export type ClaudeProfileName = (typeof CLAUDE_PROFILE_NAMES)[number]

export type ClaudeSettingSource = 'user' | 'project' | 'local'

export type ClaudeConfigProfile = {
  name: string
  /** SDK `tools` whitelist; absent keeps Claude's default tool set. */
  tools?: readonly string[]
  /** SDK `skills` whitelist (names or plugin-namespaced names); absent lists every skill in the domain. */
  skills?: readonly string[]
  /** Source-account agents/<name>.md to link into the domain. */
  agents: readonly string[]
  /** Plugins allowed in the domain (and enabled in its settings.json). */
  plugins: readonly string[]
  strictMcpConfig: boolean
  settingSources: readonly ClaudeSettingSource[]
}

export const SUPERPOWERS_PLUGIN = 'superpowers@claude-plugins-official'

export const SUPERPOWERS_SKILLS = [
  'superpowers:brainstorming',
  'superpowers:diagnosing-superpowers',
  'superpowers:dispatching-parallel-agents',
  'superpowers:executing-plans',
  'superpowers:finishing-a-development-branch',
  'superpowers:receiving-code-review',
  'superpowers:requesting-code-review',
  'superpowers:subagent-driven-development',
  'superpowers:systematic-debugging',
  'superpowers:test-driven-development',
  'superpowers:using-git-worktrees',
  'superpowers:using-superpowers',
  'superpowers:verification-before-completion',
  'superpowers:writing-plans',
  'superpowers:writing-skills'
] as const

const MONITOR_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'] as const
const DEFAULT_SETTING_SOURCES: readonly ClaudeSettingSource[] = ['user', 'project', 'local']

const TL_AGENTS = ['code-reviewer', 'code-verifier', 'solution-designer', 'daily-assistant']
const WORKER_AGENTS = ['code-reviewer', 'code-verifier']

export const DEFAULT_CLAUDE_CONFIG_PROFILES: Readonly<
  Record<ClaudeProfileName, ClaudeConfigProfile>
> = {
  monitor: {
    name: 'monitor',
    tools: MONITOR_TOOLS,
    skills: [],
    agents: [],
    plugins: [],
    strictMcpConfig: true,
    settingSources: DEFAULT_SETTING_SOURCES
  },
  tl: {
    name: 'tl',
    skills: ['orca-cli', 'orchestration', 'code-review', 'simplify', 'humanizer-zh'],
    agents: TL_AGENTS,
    plugins: [],
    strictMcpConfig: true,
    settingSources: DEFAULT_SETTING_SOURCES
  },
  worker: {
    name: 'worker',
    skills: ['orca-cli', 'orchestration'],
    agents: WORKER_AGENTS,
    plugins: [],
    strictMcpConfig: false,
    settingSources: DEFAULT_SETTING_SOURCES
  },
  'dev-worker': {
    name: 'dev-worker',
    skills: ['orca-cli', 'orchestration', ...SUPERPOWERS_SKILLS],
    agents: [...WORKER_AGENTS, 'solution-designer'],
    plugins: [SUPERPOWERS_PLUGIN],
    strictMcpConfig: true,
    settingSources: DEFAULT_SETTING_SOURCES
  }
}

export function isClaudeProfileName(value: unknown): value is ClaudeProfileName {
  return typeof value === 'string' && CLAUDE_PROFILE_NAMES.some((name) => name === value)
}

export function claudeProfileNameForBot(bot: {
  claudeProfile?: string
  memoryRole?: 'root' | 'lead' | 'worker'
}): ClaudeProfileName {
  if (isClaudeProfileName(bot.claudeProfile)) {
    return bot.claudeProfile
  }
  return bot.memoryRole === 'worker' ? 'worker' : 'tl'
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const out = value.filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0
  )
  return out
}

function settingSources(value: unknown): ClaudeSettingSource[] | undefined {
  const list = stringArray(value)
  if (!list) {
    return undefined
  }
  const allowed = new Set<string>(['user', 'project', 'local'])
  return list.filter((entry): entry is ClaudeSettingSource => allowed.has(entry))
}

/** Reads profiles/<role>.json; malformed or missing files fall back to the built-in profile. */
export async function readClaudeProfileOverride(
  name: string,
  root?: string
): Promise<Partial<ClaudeConfigProfile> | undefined> {
  if (!/^[a-z0-9-]+$/.test(name)) {
    return undefined
  }
  const dir = claudeProfileOverridesDir(root)
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'))
  } catch {
    return undefined
  }
  if (!isPlainRecord(parsed)) {
    return undefined
  }
  const out: Partial<ClaudeConfigProfile> = {}
  if ('tools' in parsed && parsed.tools !== null) {
    const list = stringArray(parsed.tools)
    if (list) {
      out.tools = list
    }
  }
  if ('skills' in parsed && parsed.skills !== null) {
    const list = stringArray(parsed.skills)
    if (list) {
      out.skills = list
    }
  }
  if ('agents' in parsed) {
    const list = stringArray(parsed.agents)
    if (list) {
      out.agents = list
    }
  }
  if ('plugins' in parsed) {
    const list = stringArray(parsed.plugins)
    if (list) {
      out.plugins = list
    }
  }
  if (typeof parsed.strictMcpConfig === 'boolean') {
    out.strictMcpConfig = parsed.strictMcpConfig
  }
  if ('settingSources' in parsed) {
    const list = settingSources(parsed.settingSources)
    if (list) {
      out.settingSources = list
    }
  }
  return out
}

export async function resolveClaudeConfigProfile(
  name: string,
  root?: string
): Promise<ClaudeConfigProfile> {
  const base = isClaudeProfileName(name)
    ? DEFAULT_CLAUDE_CONFIG_PROFILES[name]
    : DEFAULT_CLAUDE_CONFIG_PROFILES.tl
  const override = (await readClaudeProfileOverride(name, root)) ?? {}
  return {
    ...base,
    ...override,
    name
  }
}
