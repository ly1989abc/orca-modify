import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { RpcSendParamsExcept } from '#shared/rpc-contract/rpc-send-params'
import { BOT_AGENTS, BOT_HELD_BACK_AGENTS, isBotAgent } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  BOT_WORK_CHOICE_NAMES,
  type BotWorkChoicesEdit,
  BotWorkChoicesEditSchema
} from '#shared/bots/settings/bot-work-choices'
import { CLAUDE_PROFILE_NAMES, isClaudeProfileName } from '#shared/bots/claude-profile'
import { BotSetupEditSchema, type BotSetupEdit } from '../../shared/rpc-contract/bots-params'
import {
  getPresentNonBlankStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot-client'
import { readCallerBot } from './caller-bot'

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

/** `--code-work` and `--questions`, `default` as null; null when neither was passed. */
function parseWorkChoices(flags: HandlerContext['flags']): BotWorkChoicesEdit | null {
  const read = (flag: string) => {
    const raw = getPresentNonBlankStringFlag(flags, flag)
    return raw === undefined ? undefined : defaultToNull(raw.toLowerCase())
  }
  const raw = { codeWork: read('code-work'), questions: read('questions') }
  if (raw.codeWork === undefined && raw.questions === undefined) {
    return null
  }
  const parsed = BotWorkChoicesEditSchema.safeParse(raw)
  if (!parsed.success) {
    invalid('Pass --code-work self, workers or default; --questions chat, needs-you or default.')
  }
  return parsed.data
}

/** An older host refuses a key it does not know; the rest of the command never reached it. */
async function onNewEnoughHost<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    if (
      error instanceof RuntimeClientError &&
      error.code === 'invalid_argument' &&
      /unrecognized key.*(setupEdit|codeWork|questions)/i.test(error.message)
    ) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'The host running this bot is on an older Orca build that does not support this setting yet. Update Orca on that host and try again.'
      )
    }
    throw error
  }
}

function savedChoices(who: string, { codeWork, questions }: BotWorkChoicesEdit): string {
  const state = (value: string | null, on: string) =>
    value === null ? 'as the default' : value === on ? 'on' : 'off'
  const saved = [
    codeWork !== undefined &&
      `"${BOT_WORK_CHOICE_NAMES.codeWork}" is ${state(codeWork, 'workers')}`,
    questions !== undefined &&
      `"${BOT_WORK_CHOICE_NAMES.questions}" is ${state(questions, 'needs-you')}`
  ].filter(Boolean)
  return `Saved for ${who}: ${saved.join(', ')}. Open chats follow from their next message; running workers finish and open items stay. If someone asked you for this in chat, tell them in one line what changed.`
}

/** Saves how one bot works, or with `--all-bots` how every bot without its own answer does. */
async function setWorkChoices(
  { flags, client, json }: HandlerContext,
  choices: BotWorkChoicesEdit
): Promise<void> {
  if (['agent', 'model', 'effort'].some((flag) => flags.has(flag))) {
    invalid('Set --code-work and --questions apart from --agent, --model and --effort.')
  }
  const name = getPresentNonBlankStringFlag(flags, 'bot')
  if (flags.has('all-bots')) {
    if (name || Object.values(choices).includes(null)) {
      invalid('--all-bots takes no --bot, and self|workers or chat|needs-you, not default.')
    }
    const result = await client.call<RpcResultByMethod['settings.update']>('settings.update', {
      botCodeWork: choices.codeWork,
      botQuestions: choices.questions
    } satisfies RpcSendParamsExcept<'settings.update', 'botCodeWork' | 'botQuestions'>)
    printResult(result, json, () => savedChoices('every bot without its own answer', choices))
    return
  }
  const bot = name ? await findBot(client, name) : await readCallerBot(client)
  if (!bot) {
    invalid('Pass --bot <name>, or --all-bots.')
  }
  const botToken = !client.isRemote ? readInjectedBotToken() : undefined
  const result = await callBots(client, 'bots.update', {
    botId: bot.id,
    ...(botToken ? { botToken } : {}),
    updates: choices
  })
  printResult(result, json, (value) => savedChoices(value.bot.name, choices))
}

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async (ctx) => {
    const { flags, client, json } = ctx
    const choices = parseWorkChoices(flags)
    if (choices) {
      await onNewEnoughHost(setWorkChoices(ctx, choices))
      return
    }
    const setupEdit = parseBotSetSetupEdit(flags)
    const workspaceFlag = flags.get('workspace')
    // `--workspace` with no value reads as true; treat it as clearing, like `-`.
    const workspaceValue =
      typeof workspaceFlag === 'string' ? workspaceFlag : workspaceFlag === true ? '' : undefined
    const roleFlag = flags.get('memory-role')
    const roleValue = typeof roleFlag === 'string' ? roleFlag : roleFlag === true ? '' : undefined
    const profileFlag = flags.get('claude-profile')
    const profileValue =
      typeof profileFlag === 'string' ? profileFlag : profileFlag === true ? '' : undefined
    const hostProjectValues = getRepeatedStringFlag(flags, 'host-project')
    const clearHostProjects = flags.get('host-project-clear') === true
    if (
      setupEdit === undefined &&
      workspaceFlag === undefined &&
      roleValue === undefined &&
      profileValue === undefined &&
      hostProjectValues.length === 0 &&
      !clearHostProjects
    ) {
      invalid(
        'Pass --agent, --model, --effort, --workspace, --memory-role, --claude-profile, --host-project or a combination.'
      )
    }

    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const updates: {
      setupEdit?: BotSetupEdit
      workspace?: string | null
      memoryRole?: 'root' | 'lead' | 'worker' | null
      claudeProfile?: (typeof CLAUDE_PROFILE_NAMES)[number] | null
      hostProjects?: string[] | null
    } = {}
    if (setupEdit !== undefined) {
      updates.setupEdit = setupEdit
    }
    if (profileValue !== undefined) {
      if (profileValue === 'default' || profileValue === '-' || profileValue === '') {
        // `default` clears it, so the bot follows its shared-memory role's profile again.
        updates.claudeProfile = null
      } else if (isClaudeProfileName(profileValue)) {
        updates.claudeProfile = profileValue
      } else {
        throw new RuntimeClientError(
          'invalid_argument',
          `--claude-profile takes ${CLAUDE_PROFILE_NAMES.join(', ')} or default.`
        )
      }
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
    const result = await onNewEnoughHost(
      callBots(client, 'bots.update', {
        botId: bot.id,
        updates,
        ...(botToken ? { botToken } : {}),
        ...callerChat()
      })
    )
    printResult(result, json, ({ bot: updated }) => {
      const model = updated.launch?.model ?? 'the default model'
      const effort = updated.launch?.options?.effort
      const workspaceNote =
        workspaceValue === undefined
          ? ''
          : updated.workspace
            ? ` Its new chats run in ${updated.workspace}.`
            : ' Its new chats run in its home folder again.'
      const profileNote =
        profileValue === undefined
          ? ''
          : updated.claudeProfile
            ? ` Its Claude profile is ${updated.claudeProfile}.`
            : ' Its Claude profile follows its role again.'
      return `Updated ${updated.name}'s default for future chats and automations to ${updated.agent} with ${model}${effort ? ` (effort ${effort})` : ''}.${workspaceNote}${profileNote} On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.`
    })
  }
}
