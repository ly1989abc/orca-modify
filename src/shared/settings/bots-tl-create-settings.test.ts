import { describe, expect, it } from 'vitest'
import {
  BOTS_TL_CREATE_LIMIT_MAX,
  DEFAULT_BOTS_TL_CREATE_SETTINGS,
  normalizeLoadedBotsTlCreateSettings,
  resolveBotsTlCreateSettings
} from './bots-tl-create-settings'

describe('bots TL create settings', () => {
  it('defaults off with 100 / 20 / 300 quotas and no override', () => {
    expect(resolveBotsTlCreateSettings(undefined)).toEqual({
      enabled: false,
      maxLivePerTl: 100,
      maxPerTlPerDay: 20,
      maxTotalBots: 300,
      allowOverQuota: false
    })
    expect(DEFAULT_BOTS_TL_CREATE_SETTINGS).toMatchObject({
      botsTlCreateEnabled: false,
      botsTlCreateMaxLivePerTl: 100,
      botsTlCreateMaxPerTlPerDay: 20,
      botsTlCreateMaxTotalBots: 300,
      botsTlCreateAllowOverQuota: false
    })
  })

  it('keeps valid stored values and replaces invalid or out-of-range limits with defaults', () => {
    expect(
      normalizeLoadedBotsTlCreateSettings({
        botsTlCreateEnabled: true,
        botsTlCreateMaxLivePerTl: 5,
        botsTlCreateMaxPerTlPerDay: 0,
        botsTlCreateMaxTotalBots: BOTS_TL_CREATE_LIMIT_MAX + 1,
        botsTlCreateAllowOverQuota: true
      })
    ).toEqual({
      botsTlCreateEnabled: true,
      botsTlCreateMaxLivePerTl: 5,
      botsTlCreateMaxPerTlPerDay: 20,
      botsTlCreateMaxTotalBots: 300,
      botsTlCreateAllowOverQuota: true
    })
    expect(
      resolveBotsTlCreateSettings({
        botsTlCreateMaxLivePerTl: 1.5,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deliberately feeds a non-boolean persisted value to check normalization.
        botsTlCreateEnabled: 'yes' as never
      })
    ).toMatchObject({
      enabled: false,
      maxLivePerTl: 100
    })
    expect(
      resolveBotsTlCreateSettings({
        botsTlCreateMaxPerTlPerDay: -5,
        botsTlCreateMaxTotalBots: 2.5
      })
    ).toMatchObject({ maxPerTlPerDay: 20, maxTotalBots: 300 })
  })
})
