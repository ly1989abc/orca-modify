import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../shared/orca-profiles/constants'
import { RuntimeClientSettingsController } from '../runtime/client/settings/runtime-client-settings'

vi.mock('../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: vi.fn().mockResolvedValue(undefined) })
}))

describe('runtime client settings 投影 routerGatewayEnabled', () => {
  it('显式 false 保持关闭，旧存储缺失按启用', () => {
    const defaults = getDefaultSettings('/home/user')
    expect(
      new RuntimeClientSettingsController({ getSettings: () => defaults }).get()
        .routerGatewayEnabled
    ).toBe(true)

    const { routerGatewayEnabled: _omitted, ...legacy } = defaults
    expect(
      new RuntimeClientSettingsController({ getSettings: () => ({ ...legacy }) }).get()
        .routerGatewayEnabled
    ).toBe(true)
    expect(
      new RuntimeClientSettingsController({
        getSettings: () => ({ ...defaults, routerGatewayEnabled: false })
      }).get().routerGatewayEnabled
    ).toBe(false)
  })
})
