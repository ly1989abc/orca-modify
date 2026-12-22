import { describe, expect, it, vi } from 'vitest'
import type { StructuredAgentModelCatalogDeps } from './structured-agent-runtime-registration-types'

const { routerSessionEnv } = vi.hoisted(() => ({
  routerSessionEnv: vi.fn(async (url: string | null | undefined) =>
    url ? { ANTHROPIC_BASE_URL: url } : {}
  )
}))
vi.mock('../../../router-gateway/router-gateway-wiring', () => ({ routerSessionEnv }))

import { RuntimeStructuredAgentHost } from './runtime-structured-agent-host'

type CatalogDepsHost = {
  structuredAgentCatalogDependencies(): StructuredAgentModelCatalogDeps
}

function hostReading(settings: {
  routerGatewayUrl?: string | null
  routerGatewayEnabled?: boolean
}): CatalogDepsHost {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  const host = Object.create(RuntimeStructuredAgentHost.prototype) as Record<string, unknown>
  host.requireStore = () => ({ getSettings: () => settings })
  host.accounts = { usageRateLimits: () => null }
  host.prepareCodexCatalogProbeHomeFn = undefined
  host.resolveStructuredAgentAccountHome = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  return host as unknown as CatalogDepsHost
}

describe('RuntimeStructuredAgentHost.structuredAgentCatalogDependencies', () => {
  it('resolves the router gateway env from current settings for structured sessions', async () => {
    const settings: { routerGatewayUrl?: string | null; routerGatewayEnabled?: boolean } = {
      routerGatewayUrl: 'http://127.0.0.1:19974',
      routerGatewayEnabled: true
    }
    const deps = hostReading(settings).structuredAgentCatalogDependencies()

    expect(deps.resolveRouterEnv).toBeTypeOf('function')
    await expect(deps.resolveRouterEnv?.()).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })

    settings.routerGatewayUrl = 'http://127.0.0.1:20000'
    await expect(deps.resolveRouterEnv?.()).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:20000'
    })
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:20000', true)
  })
})
