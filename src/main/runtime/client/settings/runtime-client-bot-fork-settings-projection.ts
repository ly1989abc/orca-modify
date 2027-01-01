// Fork-only bot settings that paired and mobile clients read back.
import { resolveBotInjectionTrimSettings } from '../../../../shared/settings/bot-injection-trim-settings'
import { resolveBotItemChatAutoClose } from '../../../../shared/settings/bot-item-chat-autoclose-settings'
import { resolveReuseProjectChatCwd } from '#shared/settings/reuse-project-chat-cwd-settings'

export type RuntimeClientBotForkSettings = {
  botInjectionTrimOtherChats: boolean
  botInjectionTrimLiveWork: boolean
  botInjectionTrimSoulUpdate: boolean
  botItemChatAutoClose: boolean
  reuseProjectChatCwd: boolean
}

type RuntimeClientBotForkSettingsInput = {
  botInjectionTrimOtherChats?: boolean
  botInjectionTrimLiveWork?: boolean
  botInjectionTrimSoulUpdate?: boolean
  botItemChatAutoClose?: boolean
  reuseProjectChatCwd?: boolean
}

export function projectRuntimeClientBotForkSettings(
  settings: RuntimeClientBotForkSettingsInput
): RuntimeClientBotForkSettings {
  const trim = resolveBotInjectionTrimSettings(settings)
  return {
    botInjectionTrimOtherChats: trim.otherChats,
    botInjectionTrimLiveWork: trim.liveWork,
    botInjectionTrimSoulUpdate: trim.soulUpdate,
    botItemChatAutoClose: resolveBotItemChatAutoClose(settings),
    reuseProjectChatCwd: resolveReuseProjectChatCwd(settings)
  }
}
