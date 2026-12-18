import type { Bot } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { getRepeatedStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { applyBotAgentSetupEdit, getBotAgentSetupEdit } from '../automations/automation-bot-create'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'

const MEMORY_ROLES = ['root', 'lead', 'worker'] as const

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
    const hostProjectValues = getRepeatedStringFlag(flags, 'host-project')
    const clearHostProjects = flags.get('host-project-clear') === true
    if (
      edit?.kind !== 'set' &&
      workspaceFlag === undefined &&
      roleValue === undefined &&
      hostProjectValues.length === 0 &&
      !clearHostProjects
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --model, --effort, --workspace, --memory-role, --host-project or a combination.'
      )
    }

    const bot = await findBot(client, selector)
    const updates: {
      launch?: Bot['launch']
      workspace?: string | null
      memoryRole?: 'root' | 'lead' | 'worker' | null
      hostProjects?: string[] | null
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
      if (roleValue === '-' || roleValue === '') {
        // `-` clears the role, so the bot reads as a worker again.
        updates.memoryRole = null
      } else if ((MEMORY_ROLES as readonly string[]).includes(roleValue)) {
        updates.memoryRole = roleValue as (typeof MEMORY_ROLES)[number]
      } else {
        throw new RuntimeClientError(
          'invalid_argument',
          '--memory-role takes root, lead, worker or - (clears it).'
        )
      }
    }
    if (hostProjectValues.length > 0 || clearHostProjects) {
      // --host-project adds to the bot's hosted projects; --host-project-clear empties the list
      // first, so passing both replaces it.
      const next = clearHostProjects ? [] : [...(bot.hostProjects ?? [])]
      for (const projectId of hostProjectValues) {
        if (!next.includes(projectId)) {
          next.push(projectId)
        }
      }
      updates.hostProjects = next.length > 0 ? next : null
    }
    if (workspaceValue !== undefined) {
      // `-` (or an empty value) clears it, so new chats run in the bot's home folder again.
      updates.workspace = workspaceValue === '-' || workspaceValue === '' ? null : workspaceValue
    }

    const botToken = readInjectedBotToken()
    const result = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates,
      ...(botToken ? { botToken } : {}),
      ...callerChat()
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
