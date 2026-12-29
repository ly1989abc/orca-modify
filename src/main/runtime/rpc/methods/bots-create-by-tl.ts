// `bots.createByTl`: a root/lead bot or the owner's own terminal creates a bot directly when the
// owner's switch is on; workers and unlisted callers still only propose one with `--offer`.
import { BOT_TOKEN_ENDED } from '../../../bots/access/bot-of-caller'
import { demotedMemoryRoles } from '../../../bots/workspaces/bot-home'
import { botTlCreateLedger } from '../../../bots/bot-tl-create-ledger'
import { runtimeBotChats } from '../../../bots/chats/bot-chat-session'
import { botFirstKickoff } from '../../../../shared/bots/create/bot-import'
import type { Bot } from '../../../../shared/bot-types'
import type { BotOrigin } from '../../../bots/core/bot-controller'
import type { BotCreateByTlParams } from '../../../../shared/rpc-contract/bots-lifecycle-params'
import { BotCreateByTlRequest } from '../../../../shared/rpc-contract/bots-lifecycle-params'
import type { BotCreateParams } from '../../../../shared/rpc-contract/bots-params'
import { resolveBotsTlCreateSettings } from '../../../../shared/settings/bots-tl-create-settings'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { serializeDirectCreate } from './bots-direct-create-queue'
import {
  BOT_CALLER_MISMATCH,
  BOT_TOKEN_REQUIRED,
  resolveDirectBotCaller,
  type DirectBotCaller
} from './bots-direct-caller'

const OFFER_HINT = 'Propose one with `orca bot create --offer` instead.'
const SWITCH_OFF = `Your owner hasn’t allowed bots to create bots directly. Ask them to turn it on in Settings → Bots, or ${OFFER_HINT}`
const OWNER_SWITCH_OFF =
  'Direct bot creation is off. Turn it on in Settings → Bots to use --direct.'
const ROLE_REFUSAL = `Only a root or project TL can create a bot directly. ${OFFER_HINT}`
const OWNER_LEAD_REFUSAL =
  'The owner terminal can create only worker bots. Create a lead from a root TL or from New bot in Orca.'
const QUOTA_HINT =
  'Ask your owner to raise the limit or turn on temporary over-quota in Settings → Bots.'

type CallerRole = 'owner' | 'root' | 'lead' | 'worker'
type NewBotRole = { memoryRole?: 'lead'; hostProjects?: string[] }

function callerRoleOf(caller: DirectBotCaller): CallerRole {
  if (caller.kind === 'owner') {
    return 'owner'
  }
  return caller.bot.memoryRole === 'root' || caller.bot.memoryRole === 'lead'
    ? caller.bot.memoryRole
    : 'worker'
}

function existingProjectIds(runtime: {
  listProjects?: () => readonly { id: string }[]
}): Set<string> | null {
  const projects = runtime.listProjects?.()
  // Only a host whose catalog never loaded skips existence checks; an empty catalog is strict.
  return projects === undefined ? null : new Set(projects.map((project) => project.id))
}

function resolveNewBotRole(
  params: BotCreateByTlParams,
  caller: DirectBotCaller,
  role: Exclude<CallerRole, 'worker'>,
  runtime: { listProjects?: () => readonly { id: string }[] }
): NewBotRole {
  const projects = existingProjectIds(runtime)
  const requireExistingProject = (projectId: string, label: string): void => {
    if (projects && !projects.has(projectId)) {
      throw new InvalidArgumentError(`Unknown ${label} ${projectId}.`)
    }
  }
  if (params.projectId !== undefined) {
    if (role === 'lead') {
      const hosted = caller.kind === 'bot' ? (caller.bot.hostProjects ?? []) : []
      if (!hosted.includes(params.projectId)) {
        throw new InvalidArgumentError(
          'A project TL can only bind a new bot to one of its host projects (--project <projectId>).'
        )
      }
    }
    requireExistingProject(params.projectId, 'project')
  }
  if (role === 'owner') {
    if (params.memoryRole === 'lead' || params.hostProjects !== undefined) {
      throw new InvalidArgumentError(OWNER_LEAD_REFUSAL)
    }
    return {}
  }
  if (role === 'lead') {
    if (params.memoryRole === 'lead' || params.hostProjects !== undefined) {
      throw new InvalidArgumentError('A project TL can only create a worker bot.')
    }
    if (params.projectId === undefined) {
      throw new InvalidArgumentError(
        'A project TL must bind the new bot to one of its host projects (--project <projectId>).'
      )
    }
    return {}
  }
  if (params.memoryRole !== 'lead') {
    if (params.hostProjects !== undefined) {
      throw new InvalidArgumentError('--host-project is only for a new lead (--memory-role lead).')
    }
    return {}
  }
  if (!params.hostProjects?.length) {
    throw new InvalidArgumentError('A new lead needs at least one --host-project.')
  }
  const hostProjects = [...new Set(params.hostProjects)]
  for (const projectId of hostProjects) {
    requireExistingProject(projectId, 'host project')
  }
  return { memoryRole: 'lead', hostProjects }
}

function seedOf(params: BotCreateByTlParams): BotCreateParams['seed'] {
  if (params.seed) {
    return params.seed
  }
  if (!params.purpose) {
    return undefined
  }
  return {
    purpose: params.purpose,
    ...(params.watches ? { watches: params.watches } : {}),
    ...(params.does ? { does: params.does } : {}),
    ...(params.reports ? { reports: params.reports } : {}),
    ...(params.templateId ? { templateId: params.templateId } : {})
  }
}

function createInputOf(
  params: BotCreateByTlParams,
  target: NewBotRole,
  inheritedAgent: Bot['agent']
): BotCreateParams {
  const seed = seedOf(params)
  return {
    name: params.name,
    agent: params.agent ?? inheritedAgent,
    ...(params.launch ? { launch: params.launch } : {}),
    ...(seed ? { seed } : {}),
    ...(params.projectId ? { projectId: params.projectId } : {}),
    ...(target.memoryRole ? { memoryRole: target.memoryRole } : {}),
    ...(target.hostProjects ? { hostProjects: target.hostProjects } : {})
  }
}

function assertQuota(
  bots: readonly Bot[],
  callerBotId: string | null,
  daily: number,
  limits: ReturnType<typeof resolveBotsTlCreateSettings>
): { overQuota: boolean; live: number; daily: number; total: number } {
  const live =
    callerBotId === null
      ? 0
      : bots.filter(
          (bot) =>
            bot.createdBy !== undefined &&
            'botId' in bot.createdBy &&
            bot.createdBy.botId === callerBotId
        ).length
  const total = bots.length
  const overQuota =
    live >= limits.maxLivePerTl || daily >= limits.maxPerTlPerDay || total >= limits.maxTotalBots
  if (overQuota && !limits.allowOverQuota) {
    const reasons = [
      ...(live >= limits.maxLivePerTl
        ? [`this TL has ${live}/${limits.maxLivePerTl} living bots`]
        : []),
      ...(daily >= limits.maxPerTlPerDay
        ? [`${daily}/${limits.maxPerTlPerDay} created in 24h`]
        : []),
      ...(total >= limits.maxTotalBots
        ? [`this computer has ${total}/${limits.maxTotalBots} bots`]
        : [])
    ]
    throw new InvalidArgumentError(
      `Direct bot creation is over quota (${reasons.join('; ')}). ${QUOTA_HINT}`
    )
  }
  return { overQuota, live, daily, total }
}

async function createDirectBot(
  params: BotCreateByTlParams,
  context: RpcContext
): Promise<{ bot: Bot }> {
  const { runtime, pairedDeviceId } = context
  const resolution = resolveDirectBotCaller(runtime, {
    botToken: params.botToken,
    callerSessionId: params.callerSessionId,
    pairedDeviceId
  })
  if (resolution.kind === 'ended') {
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  if (resolution.kind === 'token-required') {
    throw new InvalidArgumentError(BOT_TOKEN_REQUIRED)
  }
  if (resolution.kind === 'mismatch') {
    throw new InvalidArgumentError(BOT_CALLER_MISMATCH)
  }
  const caller = resolution
  const role = callerRoleOf(caller)
  const settings = resolveBotsTlCreateSettings(runtime.parts.host.requireStore().getSettings())
  if (!settings.enabled) {
    throw new InvalidArgumentError(caller.kind === 'owner' ? OWNER_SWITCH_OFF : SWITCH_OFF)
  }
  if (role === 'worker') {
    throw new InvalidArgumentError(ROLE_REFUSAL)
  }
  const target = resolveNewBotRole(params, caller, role, runtime)
  const bots = runtime.parts.bots.records.list()
  const wantedName = params.name.trim().toLowerCase()
  if (bots.some((bot) => bot.name.trim().toLowerCase() === wantedName)) {
    throw new InvalidArgumentError(
      `A bot named "${params.name.trim()}" already exists. Pick another name.`
    )
  }
  const now = Date.now()
  const ledger = runtime.parts.bots.botTlCreateLedger ?? botTlCreateLedger
  let overQuota = false
  if (caller.kind === 'bot') {
    const daily = await ledger.countForTl(caller.bot.id, now)
    const quota = assertQuota(bots, caller.bot.id, daily, settings)
    overQuota = quota.overQuota
    if (overQuota) {
      console.info('[bots] direct bot creation over quota', {
        callerBotId: caller.bot.id,
        role,
        ...quota,
        allowOverQuota: true
      })
    }
  } else {
    const quota = assertQuota(bots, null, 0, settings)
    overQuota = quota.overQuota
    if (overQuota) {
      console.info('[bots] direct bot creation over quota', {
        callerKind: 'owner',
        ...quota,
        allowOverQuota: true
      })
    }
  }
  const origin: BotOrigin =
    caller.kind === 'bot'
      ? {
          createdBy: {
            botId: caller.bot.id,
            role: caller.bot.memoryRole === 'root' ? ('root' as const) : ('lead' as const),
            name: caller.bot.name,
            at: now
          }
        }
      : { createdBy: { kind: 'owner', at: now } }
  const inheritedAgent = caller.kind === 'bot' ? caller.bot.agent : 'claude'
  const bot = await runtime.parts.bots.records.create(
    createInputOf(params, target, inheritedAgent),
    origin
  )
  if (caller.kind === 'bot') {
    try {
      await ledger.record(caller.bot.id, now)
    } catch (error: unknown) {
      console.error('[bots] direct bot creation was saved but its 24h ledger entry failed:', {
        botId: bot.id,
        callerBotId: caller.bot.id,
        error
      })
    }
  }
  // One lead per project: a lead made here takes each hosted project from its prior lead.
  if (bot.memoryRole === 'lead') {
    for (const demotion of demotedMemoryRoles(runtime.parts.bots.records.list(), bot)) {
      try {
        await runtime.parts.bots.records.update(demotion.botId, demotion.updates)
      } catch (error: unknown) {
        console.warn('[bots] could not demote the prior lead for a hosted project:', {
          botId: demotion.botId,
          error
        })
      }
    }
  }
  if (bot.projectId) {
    runtime.parts.events.notifyMcpServersChanged()
  }
  if (caller.kind === 'bot') {
    runtime.parts.bots.notifyBotCreatedByTl(bot)
  }
  const first = runtimeBotChats(runtime).sendToChat(
    bot.id,
    'owner',
    botFirstKickoff(bot),
    'bot-created'
  )
  first.catch((error: unknown) => console.warn('[bots] first-run kickoff failed:', error))
  return { bot }
}

export const BOT_CREATE_BY_TL_METHOD = defineMethod({
  name: 'bots.createByTl',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: BotCreateByTlRequest,
  handler: async (params, context) => {
    const { runtime, pairedDeviceId } = context
    runtime.parts.bots.records.assertEnabled()
    if (pairedDeviceId !== undefined) {
      throw new InvalidArgumentError(
        'Creating a bot directly works only in a bot’s chat or on this computer; paired devices and remote hosts are not supported yet.'
      )
    }
    return serializeDirectCreate(runtime, () => createDirectBot(params, context))
  }
})
