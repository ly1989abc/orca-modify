import { useEffect, useState } from 'react'
import type { RouterGatewayStatus } from '../../../../../../shared/settings/router-gateway-settings'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

/** Re-read the gateway's health while the row showing it is mounted. */
const STATUS_REFRESH_MS = 5_000

/** The router gateway's state, refreshed on an interval; null until the first answer. */
export function useRouterGatewayStatus(): RouterGatewayStatus | null {
  const [status, setStatus] = useState<RouterGatewayStatus | null>(null)
  useEffect(() => {
    let current = true
    const read = (): void => {
      void callRuntimeRpc<RouterGatewayStatus>({ kind: 'local' }, 'routerGateway.status')
        .then((latest) => {
          if (current) {
            setStatus(latest)
          }
        })
        .catch(() => undefined)
    }
    read()
    const timer = setInterval(read, STATUS_REFRESH_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [])
  return status
}
