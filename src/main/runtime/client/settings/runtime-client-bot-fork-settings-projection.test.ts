import { expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { normalizeLoadedBotItemChatAutoCloseSettings } from '../../../../shared/settings/bot-item-chat-autoclose-settings'
import { projectRuntimeClientSettingsDefaults } from './runtime-client-settings-shape'
import { projectRuntimeClientBotForkSettings } from './runtime-client-bot-fork-settings-projection'

it('projects fork bot switches to paired clients', () => {
  const defaults = getDefaultSettings('/Users/test')
  expect(projectRuntimeClientSettingsDefaults(defaults, false)).toMatchObject({
    botInjectionTrimOtherChats: false,
    botInjectionTrimLiveWork: false,
    botInjectionTrimSoulUpdate: false,
    botItemChatAutoClose: true,
    reuseProjectChatCwd: true
  })
  expect(
    projectRuntimeClientSettingsDefaults(
      {
        ...defaults,
        botInjectionTrimOtherChats: true,
        botInjectionTrimLiveWork: true,
        botInjectionTrimSoulUpdate: true,
        botItemChatAutoClose: false,
        reuseProjectChatCwd: false
      },
      false
    )
  ).toMatchObject({
    botInjectionTrimOtherChats: true,
    botInjectionTrimLiveWork: true,
    botInjectionTrimSoulUpdate: true,
    botItemChatAutoClose: false,
    reuseProjectChatCwd: false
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

it('projects reuseProjectChatCwd on when missing and keeps an explicit false', () => {
  expect(projectRuntimeClientBotForkSettings({}).reuseProjectChatCwd).toBe(true)
  expect(
    projectRuntimeClientBotForkSettings({ reuseProjectChatCwd: false }).reuseProjectChatCwd
  ).toBe(false)
})
