import { omitChatNamingForNonDesktopCaller } from '../../../client/settings/runtime-client-settings-shape'
import { BOTS_TL_CREATE_SETTING_KEYS } from '../../../../../shared/settings/bots-tl-create-settings'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'

export const isPairedDesktopPerson = (ctx: RpcContext): boolean =>
  ctx.callerScope?.kind === 'runtime-paired' &&
  !ctx.callerScope.browser &&
  ctx.caller?.kind === 'paired-device' &&
  isPersonCaller(ctx)

export const projectSettingsForCaller = <T extends { chatNaming?: unknown }>(
  settings: T,
  ctx: RpcContext
): T => (isPairedDesktopPerson(ctx) ? settings : omitChatNamingForNonDesktopCaller(settings))

export function assertBotsTlCreateSettingsWritable(
  params: Record<string, unknown>,
  opts: {
    clientKind: RpcContext['clientKind']
    plugin?: unknown
    caller?: RpcContext['caller']
  }
): void {
  if (
    BOTS_TL_CREATE_SETTING_KEYS.some((key) => params[key] !== undefined) &&
    (opts.clientKind === 'mobile' || Boolean(opts.plugin) || isAgentRpcCaller(opts.caller))
  ) {
    throw new InvalidArgumentError('Change TL bot creation settings from Orca Settings on desktop.')
  }
}
