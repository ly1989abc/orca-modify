// Flag parsing shared by `orca bot create`'s --offer and --direct entries.
import { BOT_AGENTS, isBotAgent, type BotAgent } from '../../shared/bot-types'
import { RuntimeClientError } from '../runtime/connection/types'

export function parseHostStatusCapabilities(raw: unknown): readonly string[] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  if (!('capabilities' in raw) || raw.capabilities === undefined) {
    return []
  }
  if (!Array.isArray(raw.capabilities)) {
    return null
  }
  const result: string[] = []
  for (let i = 0; i < raw.capabilities.length; i += 1) {
    const entry: unknown = raw.capabilities[i]
    if (typeof entry !== 'string') {
      return null
    }
    result.push(entry)
  }
  return result
}

export function agentFlag(value: string | undefined): BotAgent | undefined {
  if (value !== undefined && !isBotAgent(value)) {
    throw new RuntimeClientError('invalid_argument', `--agent is one of: ${BOT_AGENTS.join(', ')}`)
  }
  return value
}
