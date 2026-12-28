import { expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { normalizeLoadedBotItemChatAutoCloseSettings } from '../../../../shared/settings/bot-item-chat-autoclose-settings'
import { projectRuntimeClientSettingsDefaults } from './runtime-client-settings-shape'

it('projects fork bot switches to paired clients', () => {
  const defaults = getDefaultSettings('/Users/test')
  expect(projectRuntimeClientSettingsDefaults(defaults, false)).toMatchObject({
    botInjectionTrimOtherChats: false,
    botInjectionTrimLiveWork: false,
    botInjectionTrimSoulUpdate: false,
    botItemChatAutoClose: true
  })
  expect(
    projectRuntimeClientSettingsDefaults(
      {
        ...defaults,
        botInjectionTrimOtherChats: true,
        botInjectionTrimLiveWork: true,
        botInjectionTrimSoulUpdate: true,
        botItemChatAutoClose: false
      },
      false
    )
  ).toMatchObject({
    botInjectionTrimOtherChats: true,
    botInjectionTrimLiveWork: true,
    botInjectionTrimSoulUpdate: true,
    botItemChatAutoClose: false
  })
})

it('normalizes the item-chat auto-close switch on by default', () => {
  expect(normalizeLoadedBotItemChatAutoCloseSettings({})).toEqual({ botItemChatAutoClose: true })
  expect(normalizeLoadedBotItemChatAutoCloseSettings({ botItemChatAutoClose: false })).toEqual({
    botItemChatAutoClose: false
  })
  expect(normalizeLoadedBotItemChatAutoCloseSettings({ botItemChatAutoClose: 'off' })).toEqual({
    botItemChatAutoClose: true
  })
})
