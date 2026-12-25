// Who called a direct-create or a bot update: the bot named by its run token or chat session, else owner.
import type { Bot } from '../../../../shared/bot-types'
import { botOfCaller, botOfToken, type BotCallerRuntime } from '../../../bots/access/bot-of-caller'

export const BOT_TOKEN_REQUIRED =
  'This chat belongs to a bot, but the command has no bot run token. Run it from the bot’s chat so Orca injects its token.'
export const BOT_CALLER_MISMATCH = 'The bot run token and chat session name different bots.'

export type DirectBotCaller = { kind: 'owner' } | { kind: 'bot'; bot: Bot }
export type DirectCallerResolution =
  | DirectBotCaller
  | { kind: 'ended' }
  | { kind: 'token-required' }
  | { kind: 'mismatch' }

/** A token or session naming a bot makes the caller a bot; neither naming one is the owner's terminal. */
export function resolveDirectBotCaller(
  runtime: {
    bots: BotCallerRuntime['bots']
    lookAround?: BotCallerRuntime['lookAround']
  },
  input: { botToken?: string; callerSessionId?: string; pairedDeviceId?: string }
): DirectCallerResolution {
  const tokenCaller = botOfToken(runtime, input.botToken, input.pairedDeviceId)
  if (tokenCaller.kind === 'ended') {
    return { kind: 'ended' }
  }
  const sessionBot = input.callerSessionId
    ? botOfCaller(
        {
          bots: runtime.bots,
          lookAround: runtime.lookAround ?? { botOfLook: () => null }
        },
        input.callerSessionId,
        input.pairedDeviceId
      )
    : null
  if (sessionBot) {
    if (tokenCaller.kind === 'owner') {
      return { kind: 'token-required' }
    }
    if (tokenCaller.bot.id !== sessionBot.id) {
      return { kind: 'mismatch' }
    }
    return { kind: 'bot', bot: tokenCaller.bot }
  }
  return tokenCaller.kind === 'bot' ? { kind: 'bot', bot: tokenCaller.bot } : { kind: 'owner' }
}
