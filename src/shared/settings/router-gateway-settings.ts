/** The model-router gateway Claude sessions route through while it is up; the
 *  product default every host runs. Empty or null in settings opts out. */
export const DEFAULT_ROUTER_GATEWAY_URL = 'http://127.0.0.1:19974'

/** Settings group owned by the router-gateway feature, composed into GlobalSettings. */
export type RouterGatewayGlobalSettings = {
  /** Router gateway new Claude sessions point at while up, direct upstream while down; ''/null opts out. */
  routerGatewayUrl?: string | null
  /** Explicit model-router switch; false opts out like an empty URL. Absent reads as true. */
  routerGatewayEnabled?: boolean
  /** Loopback failover proxy switch (routerFailoverProxy.enabled); off by default, sessions keep Phase C env. */
  routerFailoverProxyEnabled?: boolean
}

/** Runtime state of the loopback failover proxy as the settings page sees it. */
export type RouterFailoverProxyStatus = {
  enabled: boolean
  listening: boolean
  url: string | null
  port: number | null
  error: string | null
}

/** The router-gateway state the UI shows; shared so the renderer can type the RPC answer. */
export type RouterGatewayStatus = {
  configured: boolean
  url: string | null
  online: boolean
  checkedAt: number | null
  baseUrl: string | null
  /** Present only when the failover proxy flag is on; `online` still means the real gateway. */
  failoverProxy?: RouterFailoverProxyStatus
}
