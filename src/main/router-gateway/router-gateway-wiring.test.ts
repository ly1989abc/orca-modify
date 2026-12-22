import { describe, expect, it } from 'vitest'
import { routerGatewayStatus, stopRouterGatewayHealthPolling } from './router-gateway-wiring'

describe('routerGatewayStatus：未配置短路', () => {
  it('空串或 null 的网关地址返回未配置，不触发探活', async () => {
    await expect(routerGatewayStatus('')).resolves.toEqual({
      configured: false,
      url: null,
      online: false,
      checkedAt: null,
      baseUrl: null
    })
    await expect(routerGatewayStatus(null)).resolves.toMatchObject({ configured: false })
    stopRouterGatewayHealthPolling()
  })
})
