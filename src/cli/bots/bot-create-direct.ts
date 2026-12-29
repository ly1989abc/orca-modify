// `orca bot create --direct`: root/lead bots (with the owner's switch on) or the owner's terminal
// create a bot now, instead of proposing a card with --offer.
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { Bot } from '../../shared/bot-types'
import { BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import { BOT_TEMPLATES, botTemplate } from '../../shared/bots/create/bot-templates'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalStringFlag,
  getPresentStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { applyBotAgentSetupEdit } from './bot-agent-setup-edit'
import { callerChat } from '../automations/automation-caller-chat'
import { agentFlag, parseHostStatusCapabilities } from './bot-create-shared'

function directRoleFlag(
  flags: Parameters<CommandHandler>[0]['flags']
): 'lead' | 'worker' | undefined {
  const role = getOptionalStringFlag(flags, 'memory-role')
  if (role === undefined) {
    return undefined
  }
  if (role === 'root') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--direct cannot create a root bot. Use --memory-role lead or worker.'
    )
  }
  if (role !== 'lead' && role !== 'worker') {
    throw new RuntimeClientError('invalid_argument', '--memory-role is lead or worker.')
  }
  return role
}

export async function directCreate({
  flags,
  client,
  json
}: Parameters<CommandHandler>[0]): Promise<void> {
  if (flags.has('on')) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--direct runs on this computer only; --on is not supported yet. Use --offer to propose a bot on a saved server.'
    )
  }
  if (flags.has('worktree')) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--direct does not take --worktree. Use --offer for workspaces a new bot should take over.'
    )
  }
  const agent = agentFlag(getOptionalStringFlag(flags, 'agent'))
  const model = getPresentStringFlag(flags, 'model')
  const effort = getPresentStringFlag(flags, 'effort')
  if (model?.trim() === '' || effort?.trim() === '') {
    throw new RuntimeClientError('invalid_argument', 'Invalid launch choice')
  }
  const launch =
    model !== undefined || effort !== undefined
      ? applyBotAgentSetupEdit({ agent }, { kind: 'set', model, effort })?.launch
      : undefined
  const templateId = getOptionalStringFlag(flags, 'template')
  const template = templateId === undefined ? null : botTemplate(templateId)
  if (templateId !== undefined && !template) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--template is one of: ${BOT_TEMPLATES.map((entry) => entry.id).join(', ')}`
    )
  }
  const purpose = getOptionalStringFlag(flags, 'purpose') ?? template?.line
  if (!purpose) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--direct needs --purpose: what the bot is for, in one sentence.'
    )
  }
  const field = (name: 'watches' | 'does' | 'reports') =>
    getOptionalStringFlag(flags, name) ?? template?.[name]
  const watches = field('watches')
  const does = field('does')
  const reports = field('reports')
  const projectId = flags.has('project')
    ? getPresentStringFlag(flags, 'project')?.trim()
    : undefined
  if (flags.has('project') && !projectId) {
    throw new RuntimeClientError('invalid_argument', '--project requires a project id.')
  }
  const memoryRole = directRoleFlag(flags)
  const hostProjects = getRepeatedStringFlag(flags, 'host-project').map((project) => project.trim())
  if (hostProjects.some((project) => project === '')) {
    throw new RuntimeClientError('invalid_argument', '--host-project requires a project id.')
  }
  const botToken = readInjectedBotToken()
  const name =
    getOptionalStringFlag(flags, 'name') ?? template?.name ?? getRequiredStringFlag(flags, 'name')
  const params = {
    name,
    seed: {
      purpose,
      ...(watches ? { watches } : {}),
      ...(does ? { does } : {}),
      ...(reports ? { reports } : {}),
      ...(template ? { templateId: template.id } : {})
    },
    ...(agent ? { agent } : {}),
    ...(launch ? { launch } : {}),
    ...(projectId ? { projectId } : {}),
    ...(memoryRole ? { memoryRole } : {}),
    ...(hostProjects.length ? { hostProjects } : {}),
    ...(botToken ? { botToken } : {}),
    ...callerChat()
  }
  const result = await client.call<{ bot: Bot }>('bots.createByTl', params, {
    requestSelection: {
      paramsForStatus: (raw) => {
        const capabilities = parseHostStatusCapabilities(raw)
        if (capabilities === null) {
          throw new RuntimeClientError(
            'invalid_runtime_response',
            'The Orca host returned an invalid status response.'
          )
        }
        if (!capabilities.includes(BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY)) {
          throw new RuntimeClientError(
            'incompatible_runtime',
            'This Orca can’t create a bot directly from a chat yet. Update Orca, or use `orca bot create --offer`.'
          )
        }
        return params
      }
    }
  })
  printResult(result, json, ({ bot }) => {
    const role = bot.memoryRole ?? 'worker'
    const hosted = bot.hostProjects?.length ? ` Host projects: ${bot.hostProjects.join(', ')}.` : ''
    return `Created ${bot.name} (${role}), id: ${bot.id}. It starts with your purpose in its SOUL.md.${hosted}`
  })
}
