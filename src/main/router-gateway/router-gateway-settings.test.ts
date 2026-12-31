import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { RuntimeClientSettingsController } from '../runtime/client/settings/runtime-client-settings'

vi.mock('../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: vi.fn().mockResolvedValue(undefined) })
}))

describe('runtime client settings 投影 routerGatewayEnabled', () => {
  const storeReading = (settings: ReturnType<typeof getDefaultSettings>) => ({
    getSettings: () => settings,
    updateSettings: vi.fn(),
    updateSettingsAndFlush: vi.fn(),
    runDurableMutation: vi.fn(),
    isWritesFrozen: () => false
  })

  it('显式 false 保持关闭，旧存储缺失按启用', () => {
    const defaults = getDefaultSettings('/home/user')
    expect(
      new RuntimeClientSettingsController(storeReading(defaults)).get().routerGatewayEnabled
    ).toBe(true)

    const { routerGatewayEnabled: _omitted, ...legacy } = defaults
    expect(
      new RuntimeClientSettingsController(storeReading({ ...legacy })).get().routerGatewayEnabled
    ).toBe(true)
    expect(
      new RuntimeClientSettingsController(
        storeReading({ ...defaults, routerGatewayEnabled: false })
      ).get().routerGatewayEnabled
    ).toBe(false)
  })

  it('routerFailoverProxyEnabled 默认 false，显式 true 保持开启', () => {
    const defaults = getDefaultSettings('/home/user')
    expect(
      new RuntimeClientSettingsController(storeReading(defaults)).get().routerFailoverProxyEnabled
    ).toBe(false)

    const { routerFailoverProxyEnabled: _omitted, ...legacy } = defaults
    expect(
      new RuntimeClientSettingsController(storeReading({ ...legacy })).get()
        .routerFailoverProxyEnabled
    ).toBe(false)

    expect(
      new RuntimeClientSettingsController(
        storeReading({ ...defaults, routerFailoverProxyEnabled: true })
      ).get().routerFailoverProxyEnabled
    ).toBe(true)
  })
})
