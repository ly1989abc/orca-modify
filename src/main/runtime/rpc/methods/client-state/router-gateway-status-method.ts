import { routerGatewayStatus } from '../../../../router-gateway/router-gateway-wiring'
import { defineMethod } from '../../core'

export const ROUTER_GATEWAY_STATUS_METHODS = [
  defineMethod({
    name: 'routerGateway.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime }) =>
      routerGatewayStatus(runtime.getClientSettings().routerGatewayUrl)
  })
]
