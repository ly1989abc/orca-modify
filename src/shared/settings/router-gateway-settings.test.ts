import { describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../orca-profiles/constants'
import { SettingsUpdate } from '../rpc-contract/client-ui/client-settings-params'
import { DEFAULT_ROUTER_GATEWAY_URL } from './router-gateway-settings'

describe('routerGatewayEnabled 设置字段', () => {
  it('默认启用且默认地址保持 19974', () => {
    const defaults = getDefaultSettings('/home/user')
    expect(defaults.routerGatewayEnabled).toBe(true)
    expect(defaults.routerGatewayUrl).toBe(DEFAULT_ROUTER_GATEWAY_URL)
  })

  it('routerFailoverProxyEnabled 默认关闭，settings.update 接受显式布尔开关', () => {
    const defaults = getDefaultSettings('/home/user')
    expect(defaults.routerFailoverProxyEnabled).toBe(false)
    expect(SettingsUpdate.parse({ routerFailoverProxyEnabled: true })).toEqual({
      routerFailoverProxyEnabled: true
    })
    expect(SettingsUpdate.parse({ routerFailoverProxyEnabled: false })).toEqual({
      routerFailoverProxyEnabled: false
    })
  })

  it('settings.update 接受显式布尔开关', () => {
    expect(SettingsUpdate.parse({ routerGatewayEnabled: false })).toEqual({
      routerGatewayEnabled: false
    })
    expect(SettingsUpdate.parse({ routerGatewayEnabled: true })).toEqual({
      routerGatewayEnabled: true
    })
  })
})
