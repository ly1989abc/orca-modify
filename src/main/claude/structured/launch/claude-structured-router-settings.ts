// Claude Code applies settings `env` over the child's process environment (2.1.346), while the
// flag-settings layer (`--settings`, the SDK `settings` option) is the highest user-controlled one.
import { readFile } from 'node:fs/promises'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import type { Settings } from '@anthropic-ai/claude-agent-sdk'
import { readEnvironmentVariable } from '../../../../shared/shell/launch/environment-overlay'
import { withoutByteOrderMark } from '../../../../shared/text/byte-order-mark'
import type { ClaudeStructuredSdkOptions } from './claude-structured-launch-types'

const ROUTER_BASE_URL_ENV = 'ANTHROPIC_BASE_URL'

type SettingsObject = Record<string, unknown>

function asSettingsObject(value: unknown): SettingsObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: value is verified as a non-null non-array object just above.
      (value as SettingsObject)
    : null
}

function envBaseUrl(env: unknown, platform: NodeJS.Platform): string | null {
  const object = asSettingsObject(env)
  if (!object) {
    return null
  }
  const strings: Record<string, string> = {}
  for (const [key, value] of Object.entries(object)) {
    if (typeof value === 'string') {
      strings[key] = value
    }
  }
  return readEnvironmentVariable(strings, ROUTER_BASE_URL_ENV, platform)?.trim() || null
}

async function settingsObjectFromValue(value: string, cwd: string): Promise<SettingsObject | null> {
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  let raw = trimmed
  if (!trimmed.startsWith('{')) {
    try {
      const path = isAbsolute(trimmed) ? trimmed : resolvePath(cwd, trimmed)
      raw = withoutByteOrderMark(await readFile(path, 'utf8'))
    } catch {
      return null
    }
  }
  try {
    return asSettingsObject(JSON.parse(raw))
  } catch {
    return null
  }
}

function mergeSettings(base: SettingsObject, overlay: SettingsObject): SettingsObject {
  const merged: SettingsObject = { ...base, ...overlay }
  const baseEnv = asSettingsObject(base.env)
  const overlayEnv = asSettingsObject(overlay.env)
  if (baseEnv || overlayEnv) {
    merged.env = Object.assign({}, baseEnv, overlayEnv)
  }
  return merged
}

/** The base URL this launch must enforce: an agent overlay, else the router gateway's decision. */
export function claudeRouterSettingsBaseUrl(input: {
  launchEnv?: Readonly<Record<string, string>> | undefined
  routerEnv?: Readonly<Record<string, string>> | undefined
  platform?: NodeJS.Platform
}): string | null {
  const platform = input.platform ?? process.platform
  const overridden = readEnvironmentVariable(
    input.launchEnv ?? {},
    ROUTER_BASE_URL_ENV,
    platform
  )?.trim()
  if (overridden) {
    return overridden
  }
  return (
    readEnvironmentVariable(input.routerEnv ?? {}, ROUTER_BASE_URL_ENV, platform)?.trim() || null
  )
}

/** Merge the router override into the SDK's flag-settings layer, keeping configured settings intact. */
export async function withClaudeRouterSettings(
  options: ClaudeStructuredSdkOptions,
  input: {
    cwd: string
    launchEnv?: Readonly<Record<string, string>> | undefined
    routerEnv?: Readonly<Record<string, string>> | undefined
    platform?: NodeJS.Platform
  }
): Promise<ClaudeStructuredSdkOptions> {
  const platform = input.platform ?? process.platform
  const target = claudeRouterSettingsBaseUrl(input)
  if (target === null) {
    return options
  }
  const configuredSettings = options.extraArgs?.['settings']
  if (configuredSettings === null && Object.hasOwn(options.extraArgs ?? {}, 'settings')) {
    return options
  }
  let settings: SettingsObject = {}
  if (typeof configuredSettings === 'string') {
    const configured = await settingsObjectFromValue(configuredSettings, input.cwd)
    if (!configured) {
      return options
    }
    settings = configured
  }
  if (typeof options.settings === 'string') {
    const existing = await settingsObjectFromValue(options.settings, input.cwd)
    if (!existing) {
      return options
    }
    settings = mergeSettings(settings, existing)
  } else if (options.settings) {
    const existing = asSettingsObject(options.settings)
    if (existing) {
      settings = mergeSettings(settings, existing)
    }
  }
  if (envBaseUrl(settings.env, platform) === null) {
    settings = {
      ...settings,
      env: Object.assign({}, asSettingsObject(settings.env), { [ROUTER_BASE_URL_ENV]: target })
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: merged settings retain the validated Settings shape.
  return { ...options, settings: settings as Settings }
}

function settingsArgOf(
  args: readonly string[]
): { index: number; inline: boolean; value: string } | null {
  let found: { index: number; inline: boolean; value: string } | null = null
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    if (arg === '--') {
      break
    }
    if (arg === '--settings') {
      const value = args[index + 1]
      if (value !== undefined) {
        found = { index, inline: false, value }
        index += 1
      }
    } else if (arg.startsWith('--settings=')) {
      found = { index, inline: true, value: arg.slice('--settings='.length) }
    }
  }
  return found
}

/** Merge the router override into the `--settings` argument a Claude CLI spawn carries. */
export async function withClaudeRouterSettingsArgs(
  args: readonly string[],
  input: {
    cwd: string
    launchEnv?: Readonly<Record<string, string>> | undefined
    routerEnv?: Readonly<Record<string, string>> | undefined
    platform?: NodeJS.Platform
  }
): Promise<string[]> {
  const found = settingsArgOf(args)
  const options: ClaudeStructuredSdkOptions = found ? { extraArgs: { settings: found.value } } : {}
  const applied = await withClaudeRouterSettings(options, input)
  if (applied === options) {
    return [...args]
  }
  const settings =
    typeof applied.settings === 'string' ? applied.settings : JSON.stringify(applied.settings)
  const next = [...args]
  if (!found) {
    const terminator = args.indexOf('--')
    if (terminator === -1) {
      next.push('--settings', settings)
    } else {
      next.splice(terminator, 0, '--settings', settings)
    }
  } else if (found.inline) {
    next[found.index] = `--settings=${settings}`
  } else {
    next[found.index + 1] = settings
  }
  return next
}

export type ClaudeRouterSettingsApplier = (args: readonly string[]) => Promise<string[]>

/** Resolves the router overlay once; callers reuse the applier for identity args and each attempt. */
export async function claudeRouterApplier(
  deps: {
    resolveEnv?: () =>
      | Promise<Record<string, string> | undefined>
      | Record<string, string>
      | undefined
    resolveRouterEnv?: () => Promise<Record<string, string>>
  },
  cwd: string,
  launchEnv?: Readonly<Record<string, string>>
): Promise<ClaudeRouterSettingsApplier> {
  const settings = {
    cwd,
    launchEnv: launchEnv ?? (await deps.resolveEnv?.()) ?? {},
    routerEnv: (await deps.resolveRouterEnv?.()) ?? {}
  }
  return (args) => withClaudeRouterSettingsArgs(args, settings)
}
