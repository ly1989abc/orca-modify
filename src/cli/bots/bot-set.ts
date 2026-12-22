import { BOT_AGENTS, BOT_HELD_BACK_AGENTS, isBotAgent, type Bot } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BotSetupEditSchema, type BotSetupEdit } from '../../shared/rpc-contract/bots-params'
import {
  getPresentNonBlankStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'

const MEMORY_ROLES = ['root', 'lead', 'worker'] as const

const defaultToNull = (value: string) => (value.toLowerCase() === 'default' ? null : value)
function invalid(message: string): never {
  throw new RuntimeClientError('invalid_argument', message)
}

function parseBotSetSetupEdit(flags: Map<string, string | boolean>): BotSetupEdit | undefined {
  const rawAgent = getPresentNonBlankStringFlag(flags, 'agent')
  const rawModel = getPresentNonBlankStringFlag(flags, 'model')
  const rawEffort = getPresentNonBlankStringFlag(flags, 'effort')
  if (rawAgent === undefined && rawModel === undefined && rawEffort === undefined) {
    return undefined
  }
  if (rawAgent === 'bot') {
    invalid(`--agent bot is only for bot automations; pass one of: ${BOT_AGENTS.join(', ')}.`)
  }
  if (rawAgent !== undefined && !isBotAgent(rawAgent)) {
    const heldBack = BOT_HELD_BACK_AGENTS.some((entry) => entry === rawAgent)
    invalid(
      `Bots can't run on ${rawAgent}${heldBack ? ' yet' : ''}; use one of: ${BOT_AGENTS.join(', ')}.`
    )
  }
  const parsed = BotSetupEditSchema.safeParse({
    ...(rawAgent !== undefined ? { agent: rawAgent } : {}),
    ...(rawModel !== undefined ? { model: defaultToNull(rawModel) } : {}),
    ...(rawEffort !== undefined ? { effort: defaultToNull(rawEffort) } : {})
  })
  if (!parsed.success) {
    invalid(parsed.error.issues[0]?.message ?? 'Invalid launch choice')
  }
  return parsed.data
}

const isUnsupportedSetupEditError = (error: unknown) =>
  error instanceof RuntimeClientError &&
  error.code === 'invalid_argument' &&
  /unrecognized key.*setupEdit/i.test(error.message)

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const setupEdit = parseBotSetSetupEdit(flags)
    const workspaceFlag = flags.get('workspace')
    // `--workspace` with no value reads as true; treat it as clearing, like `-`.
    const workspaceValue =
      typeof workspaceFlag === 'string' ? workspaceFlag : workspaceFlag === true ? '' : undefined
    const roleFlag = flags.get('memory-role')
    const roleValue = typeof roleFlag === 'string' ? roleFlag : roleFlag === true ? '' : undefined
    const hostProjectValues = getRepeatedStringFlag(flags, 'host-project')
    const clearHostProjects = flags.get('host-project-clear') === true
    if (
      setupEdit === undefined &&
      workspaceFlag === undefined &&
      roleValue === undefined &&
      hostProjectValues.length === 0 &&
      !clearHostProjects
    ) {
      invalid(
        'Pass --agent, --model, --effort, --workspace, --memory-role, --host-project or a combination.'
      )
    }

    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const updates: {
      setupEdit?: BotSetupEdit
      workspace?: string | null
      memoryRole?: 'root' | 'lead' | 'worker' | null
      hostProjects?: string[] | null
    } = {}
    if (setupEdit !== undefined) {
      updates.setupEdit = setupEdit
    }
    if (roleValue !== undefined) {
      if (roleValue === '-' || roleValue === '') {
        // `-` clears the role, so the bot reads as a worker again.
        updates.memoryRole = null
      } else {
        const role = MEMORY_ROLES.find((candidate) => candidate === roleValue)
        if (role === undefined) {
          throw new RuntimeClientError(
            'invalid_argument',
            '--memory-role takes root, lead, worker or - (clears it).'
          )
        }
        updates.memoryRole = role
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

    const botToken = !client.isRemote ? readInjectedBotToken() : undefined
    let result: Awaited<ReturnType<typeof callBots<{ bot: Bot }>>>
    try {
      result = await callBots<{ bot: Bot }>(client, 'bots.update', {
        botId: bot.id,
        updates,
        ...(botToken ? { botToken } : {}),
        ...callerChat()
      })
    } catch (error) {
      if (isUnsupportedSetupEditError(error)) {
        throw new RuntimeClientError(
          'incompatible_runtime',
          'The host running this bot is on an older Orca build that does not support validated bot setup edits yet. Update Orca on that host and try again.'
        )
      }
      throw error
    }
    printResult(result, json, ({ bot: updated }) => {
      const model = updated.launch?.model ?? 'the default model'
      const effort = updated.launch?.options?.effort
      const workspaceNote =
        workspaceValue === undefined
          ? ''
          : updated.workspace
            ? ` Its new chats run in ${updated.workspace}.`
            : ' Its new chats run in its home folder again.'
      return `Updated ${updated.name}'s default for future chats and automations to ${updated.agent} with ${model}${effort ? ` (effort ${effort})` : ''}.${workspaceNote} On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.`
    })
  }
}
