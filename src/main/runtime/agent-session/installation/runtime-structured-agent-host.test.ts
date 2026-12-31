import { describe, expect, it, vi } from 'vitest'
import { agentModelCatalogDeps } from '../../session-tabs/chat/agent-model-catalog-deps'

const { routerSessionEnv } = vi.hoisted(() => ({
  routerSessionEnv: vi.fn(
    async (url: string | null | undefined, enabled?: boolean, _failover?: boolean) =>
      url && enabled !== false ? { ANTHROPIC_BASE_URL: url } : {}
  )
}))
vi.mock('../../../router-gateway/router-gateway-wiring', () => ({ routerSessionEnv }))

type CatalogDepsInput = Parameters<typeof agentModelCatalogDeps>

function depsReading(settings: {
  routerGatewayUrl?: string | null
  routerGatewayEnabled?: boolean
  routerFailoverProxyEnabled?: boolean
}) {
  const host = {
    requireStore: () => ({ getSettings: () => settings }),
    store: null,
    accounts: { usageRateLimits: () => null },
    inputs: {}
  }
  const catalog = {
    resolveRuntimeWorkspacePath: async () => null,
    createRuntimeWorkspacePathResolver: () => () => null
  }
  return agentModelCatalogDeps(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    { host, catalog } as unknown as CatalogDepsInput[0],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    {
      structuredAccountHomes: {
        resolve: () => ({ variable: 'CLAUDE_CONFIG_DIR', path: '/tmp/claude-home' })
      },
      structuredAgentLaunchEnv: () => ({})
    } as unknown as CatalogDepsInput[1]
  )
}

describe('agentModelCatalogDeps router gateway env', () => {
  it('resolves the router gateway env from current settings for structured sessions', async () => {
    const settings: {
      routerGatewayUrl?: string | null
      routerGatewayEnabled?: boolean
      routerFailoverProxyEnabled?: boolean
    } = {
      routerGatewayUrl: 'http://127.0.0.1:19974',
      routerGatewayEnabled: true,
      routerFailoverProxyEnabled: true
    }
    const deps = depsReading(settings)

    expect(deps.resolveRouterEnv).toBeTypeOf('function')
    await expect(deps.resolveRouterEnv?.()).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })

    settings.routerGatewayUrl = 'http://127.0.0.1:20000'
    await expect(deps.resolveRouterEnv?.()).resolves.toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:20000'
    })
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:20000', true, true)
  })

  it('passes the explicit router switch through so off injects nothing', async () => {
    const settings: {
      routerGatewayUrl?: string | null
      routerGatewayEnabled?: boolean
      routerFailoverProxyEnabled?: boolean
    } = {
      routerGatewayUrl: 'http://127.0.0.1:19974',
      routerGatewayEnabled: false
    }
    const deps = depsReading(settings)

    await expect(deps.resolveRouterEnv?.()).resolves.toEqual({})
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:19974', false, undefined)
  })
})
