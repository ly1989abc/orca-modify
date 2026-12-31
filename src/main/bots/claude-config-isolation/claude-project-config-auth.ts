// Reads the source account's Anthropic auth variables into memory only; the settings file is never copied.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlainRecord } from '#shared/validation/plain-record'
import { privateClaudeEnv } from '../../claude-accounts/profiles/setup/claude-profile-private-settings'

/** Never carry a config-dir pin from the source settings into an isolated child. */
const EXCLUDED_ENV_KEYS = new Set(['CLAUDE_CONFIG_DIR', 'ANTHROPIC_CONFIG_DIR'])

export async function readClaudeSettingsAuthEnv(
  sourceAccountHome: string
): Promise<Record<string, string>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(join(sourceAccountHome, 'settings.json'), 'utf8'))
  } catch {
    return {}
  }
  if (!isPlainRecord(parsed)) {
    return {}
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(privateClaudeEnv(parsed.env))) {
    if (typeof value !== 'string' || value.length === 0) {
      continue
    }
    if (EXCLUDED_ENV_KEYS.has(key.toUpperCase())) {
      continue
    }
    out[key] = value
  }
  return out
}
