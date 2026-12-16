import type { Bot } from '../../shared/bot-types'
import { getRequiredStringFlag } from '../arguments/flags'
import { applyBotAgentSetupEdit, getBotAgentSetupEdit } from '../automations/automation-bot-create'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const selector = getRequiredStringFlag(flags, 'bot')
    const edit = getBotAgentSetupEdit(flags)
    const workspaceFlag = flags.get('workspace')
    // `--workspace` with no value reads as true; treat it as clearing, like `-`.
    const workspaceValue =
      typeof workspaceFlag === 'string' ? workspaceFlag : workspaceFlag === true ? '' : undefined
    const roleFlag = flags.get('memory-role')
    const roleValue = typeof roleFlag === 'string' ? roleFlag : roleFlag === true ? '' : undefined
    if (edit?.kind !== 'set' && workspaceFlag === undefined && roleValue === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --model, --effort, --workspace, --memory-role or a combination.'
      )
    }

    const bot = await findBot(client, selector)
    const updates: {
      launch?: Bot['launch']
      workspace?: string | null
      memoryRole?: 'lead' | 'worker' | null
    } = {}
    if (edit?.kind === 'set') {
      const launch = applyBotAgentSetupEdit(bot, edit)?.launch
      if (
        !launch ||
        (flags.has('model') && launch.model !== flags.get('model')) ||
        (flags.has('effort') && launch.options?.effort !== flags.get('effort'))
      ) {
        throw new RuntimeClientError('invalid_argument', 'Invalid launch choice')
      }
      updates.launch = launch
    }
    if (roleValue !== undefined) {
      // `-` clears the role, so the bot reads as a worker again.
      updates.memoryRole =
        roleValue === '-' || roleValue === '' ? null : roleValue === 'lead' ? 'lead' : 'worker'
    }
    if (workspaceValue !== undefined) {
      // `-` (or an empty value) clears it, so new chats run in the bot's home folder again.
      updates.workspace = workspaceValue === '-' || workspaceValue === '' ? null : workspaceValue
    }

    const result = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates
    })
    printResult(result, json, ({ bot: updated }) => {
      const model = updated.launch?.model ?? 'the default model'
      const effort = updated.launch?.options?.effort
      const effortNote = effort ? ` (effort ${effort})` : ''
      const workspaceNote =
        workspaceValue === undefined
          ? ''
          : updated.workspace
            ? ` Its new chats run in ${updated.workspace}.`
            : ' Its new chats run in its home folder again.'
      return `Updated ${updated.name} to use ${model}${effortNote}.${workspaceNote} On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.`
    })
  }
}
