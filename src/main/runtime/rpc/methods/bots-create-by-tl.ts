// `bots.createByTl`: a root/lead bot (with the owner's switch on) or the owner's own terminal creates a
// bot directly; workers and unlisted callers still only propose one with `--offer`.
import { BOT_TOKEN_ENDED, botOfToken } from '../../../bots/bot-of-caller'
import { demotedMemoryRoles } from '../../../bots/bot-home'
import { botTlCreateLedger } from '../../../bots/bot-tl-create-ledger'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { botFirstKickoff } from '../../../../shared/bots/bot-import'
import type { Bot } from '../../../../shared/bot-types'
import type { BotCreateParams } from '../../../../shared/rpc-contract/bots-params'
import { BotCreateByTlRequest } from '../../../../shared/rpc-contract/bots-lifecycle-params'
import { resolveBotsTlCreateSettings } from '../../../../shared/settings/bots-tl-create-settings'
import { defineMethod, InvalidArgumentError } from '../core'

const OFFER_HINT = 'Propose one with `orca bot create --offer` instead.'
const SWITCH_OFF = `Your owner hasn’t allowed bots to create bots directly. Ask them to turn it on in Settings → Bots, or ${OFFER_HINT}`
const ROLE_REFUSAL = `Only a root or project TL can create a bot directly. ${OFFER_HINT}`
const QUOTA_HINT =
  'Ask your owner to raise the limit or turn on temporary over-quota in Settings → Bots.'

type CallerRole = 'owner' | 'root' | 'lead' | 'worker'
type NewBotRole = { memoryRole?: 'lead'; hostProjects?: string[] }
type LiveBotCaller = Exclude<ReturnType<typeof botOfToken>, { kind: 'ended' }>

function callerRoleOf(caller: LiveBotCaller): CallerRole {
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
  // A host still loading its catalog can't tell; lead ownership alone is still enforced as a string match.
  return projects && projects.length > 0 ? new Set(projects.map((project) => project.id)) : null
}

function resolveNewBotRole(
  params: ReturnType<typeof BotCreateByTlRequest.parse>,
  caller: LiveBotCaller,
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
    } else {
      requireExistingProject(params.projectId, 'project')
    }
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

function seedOf(params: ReturnType<typeof BotCreateByTlRequest.parse>): BotCreateParams['seed'] {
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
  params: ReturnType<typeof BotCreateByTlRequest.parse>,
  target: NewBotRole
): BotCreateParams {
  const seed = seedOf(params)
  return {
    name: params.name,
    ...(params.agent ? { agent: params.agent } : {}),
    ...(params.launch ? { launch: params.launch } : {}),
    ...(seed ? { seed } : {}),
    ...(params.projectId ? { projectId: params.projectId } : {}),
    ...(target.memoryRole ? { memoryRole: target.memoryRole } : {}),
    ...(target.hostProjects ? { hostProjects: target.hostProjects } : {})
  }
}

function assertQuota(
  bots: readonly Bot[],
  callerBotId: string,
  daily: number,
  limits: ReturnType<typeof resolveBotsTlCreateSettings>
): { overQuota: boolean; live: number; daily: number; total: number } {
  const live = bots.filter((bot) => bot.createdBy?.botId === callerBotId).length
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

export const BOT_CREATE_BY_TL_METHOD = defineMethod({
  name: 'bots.createByTl',
  permission: 'workspace',
  share: 'not-shared',
  params: BotCreateByTlRequest,
  handler: async (params, context) => {
    const { runtime, pairedDeviceId } = context
    runtime.bots.assertEnabled()
    if (pairedDeviceId !== undefined) {
      throw new InvalidArgumentError(
        'Creating a bot directly works only in a bot’s chat or on this computer; paired devices and remote hosts are not supported yet.'
      )
    }
    const caller = botOfToken(runtime, params.botToken, pairedDeviceId)
    if (caller.kind === 'ended') {
      throw new InvalidArgumentError(BOT_TOKEN_ENDED)
    }
    const role = callerRoleOf(caller)
    const settings = resolveBotsTlCreateSettings(runtime.requireStore().getSettings())
    if (role !== 'owner' && !settings.enabled) {
      throw new InvalidArgumentError(SWITCH_OFF)
    }
    if (role === 'worker') {
      throw new InvalidArgumentError(ROLE_REFUSAL)
    }
    const target = resolveNewBotRole(params, caller, role, runtime)
    const bots = runtime.bots.list()
    const wantedName = params.name.trim().toLowerCase()
    if (bots.some((bot) => bot.name.trim().toLowerCase() === wantedName)) {
      throw new InvalidArgumentError(
        `A bot named "${params.name.trim()}" already exists. Pick another name.`
      )
    }
    const now = Date.now()
    let overQuota = false
    if (caller.kind === 'bot' && role !== 'owner') {
      const daily = await botTlCreateLedger.countForTl(caller.bot.id, now)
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
    }
    const origin =
      caller.kind === 'bot'
        ? {
            createdBy: {
              botId: caller.bot.id,
              role: caller.bot.memoryRole === 'root' ? ('root' as const) : ('lead' as const),
              name: caller.bot.name,
              at: now
            }
          }
        : undefined
    const bot = await runtime.bots.create(createInputOf(params, target), origin)
    if (caller.kind === 'bot') {
      try {
        await botTlCreateLedger.record(caller.bot.id, now)
      } catch (error: unknown) {
        console.warn('[bots] could not record direct bot creation:', error)
      }
    }
    // One lead per project: a lead made here takes each hosted project from its prior lead.
    if (bot.memoryRole === 'lead') {
      for (const demotion of demotedMemoryRoles(runtime.bots.list(), bot)) {
        await runtime.bots.update(demotion.botId, demotion.updates)
      }
    }
    if (bot.projectId) {
      runtime.notifyMcpServersChanged?.()
    }
    if (caller.kind === 'bot') {
      runtime.notifyBotCreatedByTl?.(bot)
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
})

/** Kept for type tests: a created bot's audit fields are never taken from request input. */
export type BotCreateByTlResult = { bot: Bot }
