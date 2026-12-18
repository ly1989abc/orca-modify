// Flag parsing shared by `orca bot create`'s --offer and --direct entries.
import * as z from 'zod'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '../../shared/bot-types'
import { RuntimeClientError } from '../runtime/connection/types'

export const OfferHostStatus = z.object({ capabilities: z.array(z.string()).optional() })

export function agentFlag(value: string | undefined): BotAgent | undefined {
  if (value !== undefined && !isBotAgent(value)) {
    throw new RuntimeClientError('invalid_argument', `--agent is one of: ${BOT_AGENTS.join(', ')}`)
  }
  return value
}
