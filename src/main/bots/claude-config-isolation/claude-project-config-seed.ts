// Seeds a project's isolated Claude config: sanitized settings, minimal .claude.json, plugin/agent/skill
// allowlists, and a projects/ history junction. Never copies the source account's settings.json env.
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import { isPlainRecord } from '#shared/validation/plain-record'
import { ensureDirectory } from '../../filesystem/ensure-directory'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import {
  contentHash,
  isDirectory,
  linkDirectory,
  listingHash,
  pathExists,
  readJsonOrNull,
  readTextOrNull,
  removeManagedEntry,
  writeFileAtomically
} from './claude-project-config-fs'
import type { ClaudeConfigProfile } from './claude-project-config-profiles'

export const CLAUDE_PROJECT_CONFIG_SEED_VERSION = 1
const SEED_FILE = '.yard-seed.json'
const SEED_LOCK = '.yard-seed.lock'
// Only harmless presentation keys may come from the source settings; env/hooks/mcpServers never do.
const SAFE_INHERITED_SETTING_KEYS = ['theme'] as const

export type ClaudeProjectConfigSeedResult =
  | {
      ok: true
      configDir: string
      fingerprint: string
      rebuilt: boolean
      warnings: string[]
    }
  | { ok: false; configDir: string; error: string; warnings: string[] }

export type ClaudeProjectConfigSeedArgs = {
  configDir: string
  sourceAccountHome: string
  profile: ClaudeConfigProfile
  botHome?: string
  platform?: NodeJS.Platform
}

type SeedManifest = {
  version?: number
  fingerprint?: string
  plugins?: string[]
  skills?: string[]
  agents?: string[]
}

/** Strips every unsafe/unknown setting; the only enabled plugins are the profile's allowlist. */
export function sanitizeClaudeProjectSettings(
  source: unknown,
  plugins: readonly string[]
): Record<string, unknown> {
  const settings: Record<string, unknown> = {}
  if (isPlainRecord(source)) {
    for (const key of SAFE_INHERITED_SETTING_KEYS) {
      if (source[key] !== undefined) {
        settings[key] = source[key]
      }
    }
  }
  if (plugins.length > 0) {
    settings.enabledPlugins = Object.fromEntries([...new Set(plugins)].map((id) => [id, true]))
  }
  return settings
}

export async function claudeProjectConfigFingerprint(args: {
  sourceAccountHome: string
  profile: ClaudeConfigProfile
  botHome?: string
}): Promise<string> {
  const { sourceAccountHome, profile, botHome } = args
  const pluginsDir = join(sourceAccountHome, 'plugins')
  const parts = {
    version: CLAUDE_PROJECT_CONFIG_SEED_VERSION,
    sourceAccountHome,
    settings: await contentHash(join(sourceAccountHome, 'settings.json')),
    installedPlugins: await contentHash(join(pluginsDir, 'installed_plugins.json')),
    knownMarketplaces: await contentHash(join(pluginsDir, 'known_marketplaces.json')),
    sourceSkills: await listingHash(join(sourceAccountHome, 'skills')),
    sourceAgents: await agentContentHash(sourceAccountHome, profile.agents),
    botHome: botHome ?? null,
    botSkills: await listingHash(botHome ? join(botHome, 'skills') : undefined),
    profile: {
      name: profile.name,
      tools: profile.tools ?? null,
      skills: profile.skills ?? null,
      sdkSkills: profile.sdkSkills,
      agents: [...profile.agents],
      plugins: [...profile.plugins],
      strictMcpConfig: profile.strictMcpConfig,
      settingSources: [...profile.settingSources]
    }
  }
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/** Agents are copied into the domain, so their file contents (not just their names) are fingerprinted. */
async function agentContentHash(
  sourceAccountHome: string,
  agents: readonly string[]
): Promise<string> {
  const hash = createHash('sha256')
  for (const name of [...agents].sort()) {
    const content = safeEntryName(name)
      ? await contentHash(join(sourceAccountHome, 'agents', `${name}.md`))
      : 'unsafe'
    hash.update(`${name}:${content}\n`)
  }
  return hash.digest('hex')
}

async function readManifest(configDir: string): Promise<SeedManifest | undefined> {
  const parsed = await readJsonOrNull(join(configDir, SEED_FILE))
  if (!isPlainRecord(parsed)) {
    return undefined
  }
  const manifest: SeedManifest = {}
  if (typeof parsed.version === 'number') {
    manifest.version = parsed.version
  }
  if (typeof parsed.fingerprint === 'string') {
    manifest.fingerprint = parsed.fingerprint
  }
  const plugins = stringList(parsed.plugins)
  const skills = stringList(parsed.skills)
  const agents = stringList(parsed.agents)
  if (plugins) {
    manifest.plugins = plugins
  }
  if (skills) {
    manifest.skills = skills
  }
  if (agents) {
    manifest.agents = agents
  }
  return manifest
}

/** A current manifest is only trusted while every managed entry it lists still exists on disk. */
async function seedIsCurrent(configDir: string, fingerprint: string): Promise<boolean> {
  const manifest = await readManifest(configDir)
  if (
    manifest?.version !== CLAUDE_PROJECT_CONFIG_SEED_VERSION ||
    manifest.fingerprint !== fingerprint ||
    !(await pathExists(join(configDir, 'settings.json'))) ||
    !(await pathExists(join(configDir, '.claude.json')))
  ) {
    return false
  }
  for (const name of manifest.skills ?? []) {
    if (!(await isDirectory(join(configDir, 'skills', name)))) {
      return false
    }
  }
  for (const name of manifest.agents ?? []) {
    if (!(await pathExists(join(configDir, 'agents', `${name}.md`)))) {
      return false
    }
  }
  if ((manifest.plugins ?? []).length > 0) {
    for (const file of ['installed_plugins.json', 'known_marketplaces.json']) {
      if (!(await pathExists(join(configDir, 'plugins', file)))) {
        return false
      }
    }
  }
  return true
}

function safeEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    !name.includes(':') &&
    !name.includes('/') &&
    !name.includes('\\') &&
    name !== '.' &&
    name !== '..'
  )
}

async function writePluginSeed(args: {
  configDir: string
  sourceAccountHome: string
  plugins: readonly string[]
  warnings: string[]
}): Promise<void> {
  const pluginsDir = join(args.configDir, 'plugins')
  const installedPath = join(pluginsDir, 'installed_plugins.json')
  const knownPath = join(pluginsDir, 'known_marketplaces.json')
  if (args.plugins.length === 0) {
    for (const [label, path] of [
      ['installed_plugins.json', installedPath],
      ['known_marketplaces.json', knownPath]
    ] as const) {
      const outcome = await removeManagedEntry(path)
      if (outcome === 'not-managed' || outcome === 'failed') {
        args.warnings.push(`plugin seed ${label} left in place (${outcome})`)
      }
    }
    return
  }
  await ensureDirectory(pluginsDir, { mode: 0o700 })
  const source = join(args.sourceAccountHome, 'plugins')
  const installed = await readJsonOrNull(join(source, 'installed_plugins.json'))
  const installedPlugins =
    isPlainRecord(installed) && isPlainRecord(installed.plugins) ? installed.plugins : {}
  const whitelist: Record<string, unknown> = {}
  const marketplaceNames = new Set<string>()
  for (const id of args.plugins) {
    const entry = installedPlugins[id]
    if (entry === undefined) {
      args.warnings.push(`plugin ${id} is not installed in ${args.sourceAccountHome}`)
      continue
    }
    whitelist[id] = entry
    const separator = id.lastIndexOf('@')
    if (separator > 0) {
      marketplaceNames.add(id.slice(separator + 1))
    }
  }
  const version =
    isPlainRecord(installed) && typeof installed.version === 'number' ? installed.version : 2
  await writeFileAtomically(
    installedPath,
    `${JSON.stringify({ version, plugins: whitelist }, null, 2)}\n`
  )
  const known = await readJsonOrNull(join(source, 'known_marketplaces.json'))
  const knownWhitelist: Record<string, unknown> = {}
  for (const name of marketplaceNames) {
    const entry = isPlainRecord(known) ? known[name] : undefined
    if (entry === undefined) {
      args.warnings.push(`marketplace ${name} is unknown in ${args.sourceAccountHome}`)
      continue
    }
    knownWhitelist[name] = entry
  }
  await writeFileAtomically(knownPath, `${JSON.stringify(knownWhitelist, null, 2)}\n`)
}

async function linkProfileSkills(args: {
  configDir: string
  sourceAccountHome: string
  botHome?: string
  profile: ClaudeConfigProfile
  platform: NodeJS.Platform
  warnings: string[]
}): Promise<string[]> {
  const names = new Set<string>()
  for (const name of args.profile.skills ?? []) {
    if (safeEntryName(name)) {
      names.add(name)
    }
  }
  if (args.botHome) {
    try {
      const entries = await readdir(join(args.botHome, 'skills'), { withFileTypes: true })
      for (const entry of entries) {
        if ((entry.isDirectory() || entry.isSymbolicLink()) && safeEntryName(entry.name)) {
          names.add(entry.name)
        }
      }
    } catch {
      // No own skills folder.
    }
  }
  const linked: string[] = []
  for (const name of [...names].sort()) {
    const candidates = [
      args.botHome ? join(args.botHome, 'skills', name) : undefined,
      join(args.sourceAccountHome, 'skills', name)
    ].filter((candidate): candidate is string => candidate !== undefined)
    let source: string | undefined
    for (const candidate of candidates) {
      if (await isDirectory(candidate)) {
        source = candidate
        break
      }
    }
    if (!source) {
      args.warnings.push(`skill ${name} not found`)
      continue
    }
    try {
      const outcome = await linkDirectory(
        source,
        join(args.configDir, 'skills', name),
        args.platform
      )
      if (outcome === 'linked' || outcome === 'unchanged') {
        linked.push(name)
      } else {
        args.warnings.push(`skill ${name} not linked (${outcome})`)
      }
    } catch (error) {
      args.warnings.push(`skill ${name} not linked: ${errorMessage(error)}`)
    }
  }
  return linked
}

async function copyProfileAgents(args: {
  configDir: string
  sourceAccountHome: string
  profile: ClaudeConfigProfile
  warnings: string[]
}): Promise<string[]> {
  const copied: string[] = []
  for (const name of args.profile.agents) {
    if (!safeEntryName(name)) {
      continue
    }
    const text = await readTextOrNull(join(args.sourceAccountHome, 'agents', `${name}.md`))
    if (text === null) {
      args.warnings.push(`agent ${name} not found`)
      continue
    }
    await writeFileAtomically(join(args.configDir, 'agents', `${name}.md`), text)
    copied.push(name)
  }
  return copied
}

async function pruneManagedEntries(
  configDir: string,
  previous: SeedManifest | undefined,
  keep: { skills: readonly string[]; agents: readonly string[] },
  warnings: string[]
): Promise<void> {
  if (!previous) {
    return
  }
  const skills = new Set(keep.skills)
  for (const name of previous.skills ?? []) {
    if (!skills.has(name) && safeEntryName(name)) {
      const outcome = await removeManagedEntry(join(configDir, 'skills', name))
      if (outcome === 'not-managed' || outcome === 'failed') {
        warnings.push(`skill ${name} left in place (${outcome})`)
      }
    }
  }
  const agents = new Set(keep.agents)
  for (const name of previous.agents ?? []) {
    if (!agents.has(name) && safeEntryName(name)) {
      const outcome = await removeManagedEntry(join(configDir, 'agents', `${name}.md`))
      if (outcome === 'not-managed' || outcome === 'failed') {
        warnings.push(`agent ${name} left in place (${outcome})`)
      }
    }
  }
}

async function ensureMinimalClaudeJson(configDir: string): Promise<void> {
  const path = join(configDir, '.claude.json')
  if (await pathExists(path)) {
    return
  }
  await writeFileAtomically(path, `${JSON.stringify({ hasCompletedOnboarding: true }, null, 2)}\n`)
}

async function linkHistoryProjects(args: {
  configDir: string
  sourceAccountHome: string
  platform: NodeJS.Platform
}): Promise<void> {
  await linkDirectory(
    join(args.sourceAccountHome, 'projects'),
    join(args.configDir, 'projects'),
    args.platform
  )
}

/** Builds or refreshes the project config directory; returns ok:false so the caller can fall back. */
export async function ensureClaudeProjectConfig(
  args: ClaudeProjectConfigSeedArgs
): Promise<ClaudeProjectConfigSeedResult> {
  const platform = args.platform ?? process.platform
  const warnings: string[] = []
  try {
    const fingerprint = await claudeProjectConfigFingerprint({
      sourceAccountHome: args.sourceAccountHome,
      profile: args.profile,
      ...(args.botHome ? { botHome: args.botHome } : {})
    })
    if (await seedIsCurrent(args.configDir, fingerprint)) {
      await linkHistoryProjects({
        configDir: args.configDir,
        sourceAccountHome: args.sourceAccountHome,
        platform
      })
      return { ok: true, configDir: args.configDir, fingerprint, rebuilt: false, warnings }
    }
    return await withFileTransactionLock(join(args.configDir, SEED_LOCK), async () => {
      if (await seedIsCurrent(args.configDir, fingerprint)) {
        return { ok: true, configDir: args.configDir, fingerprint, rebuilt: false, warnings }
      }
      const previous = await readManifest(args.configDir)
      await ensureDirectory(args.configDir, { mode: 0o700 })
      const sourceSettings = await readJsonOrNull(join(args.sourceAccountHome, 'settings.json'))
      await writeFileAtomically(
        join(args.configDir, 'settings.json'),
        `${JSON.stringify(
          sanitizeClaudeProjectSettings(sourceSettings, args.profile.plugins),
          null,
          2
        )}\n`
      )
      await ensureMinimalClaudeJson(args.configDir)
      await writePluginSeed({
        configDir: args.configDir,
        sourceAccountHome: args.sourceAccountHome,
        plugins: args.profile.plugins,
        warnings
      })
      const skills = await linkProfileSkills({
        configDir: args.configDir,
        sourceAccountHome: args.sourceAccountHome,
        ...(args.botHome ? { botHome: args.botHome } : {}),
        profile: args.profile,
        platform,
        warnings
      })
      if (args.profile.agents.length > 0) {
        await ensureDirectory(join(args.configDir, 'agents'), { mode: 0o700 })
      }
      const agents = await copyProfileAgents({
        configDir: args.configDir,
        sourceAccountHome: args.sourceAccountHome,
        profile: args.profile,
        warnings
      })
      await pruneManagedEntries(args.configDir, previous, { skills, agents }, warnings)
      await linkHistoryProjects({
        configDir: args.configDir,
        sourceAccountHome: args.sourceAccountHome,
        platform
      })
      const manifest = {
        version: CLAUDE_PROJECT_CONFIG_SEED_VERSION,
        fingerprint,
        sourceAccountHome: args.sourceAccountHome,
        profile: args.profile.name,
        plugins: [...args.profile.plugins],
        skills,
        agents,
        updatedAt: new Date().toISOString()
      }
      await writeFileAtomically(
        join(args.configDir, SEED_FILE),
        `${JSON.stringify(manifest, null, 2)}\n`
      )
      return { ok: true, configDir: args.configDir, fingerprint, rebuilt: true, warnings }
    })
  } catch (error) {
    return {
      ok: false,
      configDir: args.configDir,
      error: errorMessage(error),
      warnings
    }
  }
}
