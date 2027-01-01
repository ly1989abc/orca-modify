import { describe, expect, it } from 'vitest'
import { SettingsUpdate } from '../rpc-contract/client-ui/client-settings-params'
import {
  projectHostOwnedSettings,
  resolveHostOwnedSetting,
  settingScope
} from './host-owned-settings'

describe('host-owned native chat context compaction threshold', () => {
  it('declares nativeChatContextCompactionTokens as host-owned with a 250000 default and 0 disabling', () => {
    expect(settingScope('nativeChatContextCompactionTokens')).toBe('host')
    expect(resolveHostOwnedSetting({}, 'nativeChatContextCompactionTokens')).toBe(250_000)
    expect(
      resolveHostOwnedSetting(
        { nativeChatContextCompactionTokens: 0 },
        'nativeChatContextCompactionTokens'
      )
    ).toBe(0)
    expect(projectHostOwnedSettings({}).nativeChatContextCompactionTokens).toBe(250_000)
    expect(projectHostOwnedSettings({}).hostSettingWrites).toContain(
      'nativeChatContextCompactionTokens'
    )
    expect(SettingsUpdate.parse({ nativeChatContextCompactionTokens: 300_000 })).toEqual({
      nativeChatContextCompactionTokens: 300_000
    })
    expect(() => SettingsUpdate.parse({ nativeChatContextCompactionTokens: -1 })).toThrow()
  })

  it('declares the four idle-compaction settings as host-owned with their defaults and ranges', () => {
    const defaults = projectHostOwnedSettings({})
    expect(defaults.nativeChatIdleCompactionFallbackMinutes).toBe(45)
    expect(defaults.nativeChatIdleCompactionMinContextTokens).toBe(250_000)
    expect(defaults.nativeChatContextCompactionMinIntervalMinutes).toBe(120)
    expect(defaults.nativeChatThresholdCompactionDelayMinutes).toBe(5)
    expect(settingScope('nativeChatIdleCompactionFallbackMinutes')).toBe('host')
    expect(settingScope('nativeChatIdleCompactionMinContextTokens')).toBe('host')
    expect(settingScope('nativeChatContextCompactionMinIntervalMinutes')).toBe('host')
    expect(settingScope('nativeChatThresholdCompactionDelayMinutes')).toBe('host')
    expect(defaults.hostSettingWrites).toContain('nativeChatIdleCompactionFallbackMinutes')
    expect(defaults.hostSettingWrites).toContain('nativeChatIdleCompactionMinContextTokens')
    expect(defaults.hostSettingWrites).toContain('nativeChatContextCompactionMinIntervalMinutes')
    expect(defaults.hostSettingWrites).toContain('nativeChatThresholdCompactionDelayMinutes')

    expect(
      SettingsUpdate.parse({
        nativeChatIdleCompactionFallbackMinutes: 0,
        nativeChatIdleCompactionMinContextTokens: 1_000,
        nativeChatContextCompactionMinIntervalMinutes: 1,
        nativeChatThresholdCompactionDelayMinutes: 0
      })
    ).toEqual({
      nativeChatIdleCompactionFallbackMinutes: 0,
      nativeChatIdleCompactionMinContextTokens: 1_000,
      nativeChatContextCompactionMinIntervalMinutes: 1,
      nativeChatThresholdCompactionDelayMinutes: 0
    })
    expect(() => SettingsUpdate.parse({ nativeChatIdleCompactionFallbackMinutes: 721 })).toThrow()
    expect(() => SettingsUpdate.parse({ nativeChatIdleCompactionMinContextTokens: 0 })).toThrow()
    expect(() =>
      SettingsUpdate.parse({ nativeChatContextCompactionMinIntervalMinutes: 0 })
    ).toThrow()
    expect(() => SettingsUpdate.parse({ nativeChatThresholdCompactionDelayMinutes: 61 })).toThrow()
  })
})
