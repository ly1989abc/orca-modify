import { describe, expect, it, vi } from 'vitest'

const { routerSessionEnv } = vi.hoisted(() => ({
  routerSessionEnv: vi.fn(
    async (url: string | null | undefined, enabled?: boolean, _failover?: boolean) =>
      url && enabled !== false ? { ANTHROPIC_BASE_URL: url } : {}
  )
}))
vi.mock('../../../router-gateway/router-gateway-wiring', () => ({ routerSessionEnv }))
vi.mock('../environment/structured-agent-shell-environment', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hostShellEnvironment: async () => ({
    PATH: '/usr/bin',
    HOME: '/home/me',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
  }),
  resolveHostAgentBaseEnvironment: async () => ({ PATH: '', HOME: '/nonexistent-home' }),
  refreshHostAgentBaseEnvironmentAfterMiss: async () => {}
}))

import {
  resolveHostStructuredAgentLaunchEnvironment,
  structuredAgentHostLaunchSources
} from './structured-agent-launch-support'

describe('launch environments carry the router gateway', () => {
  it('injects the configured router gateway into the cached-only launch environment', async () => {
    const env = await resolveHostStructuredAgentLaunchEnvironment(
      'claude',
      {
        routerGatewayUrl: 'http://127.0.0.1:19974',
        routerGatewayEnabled: true,
        routerFailoverProxyEnabled: true
      },
      true
    )

    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:19974')
    expect(env.PATH).toBe('/usr/bin')
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:19974', true, true)
  })

  it('passes the explicit router switch through so off leaves the inherited base url', async () => {
    const env = await resolveHostStructuredAgentLaunchEnvironment(
      'claude',
      { routerGatewayUrl: 'http://127.0.0.1:19974', routerGatewayEnabled: false },
      true
    )

    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:15721')
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:19974', false, undefined)
  })

  it('leaves the inherited base url when the router gateway is unconfigured', async () => {
    const env = await resolveHostStructuredAgentLaunchEnvironment(
      'claude',
      { routerGatewayUrl: '' },
      true
    )

    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:15721')
  })

  it('gives structured launch sources their base env through the router gateway', async () => {
    const settings = {
      routerGatewayUrl: 'http://127.0.0.1:19974',
      routerGatewayEnabled: true,
      routerFailoverProxyEnabled: true
    }
    const sources = await structuredAgentHostLaunchSources(
      'claude',
      {
        parts: {
          host: { requireStore: () => ({ getSettings: () => settings }) },
          chatHost: {
            resolveStructuredAgentAccountHome: async () => ({
              variable: 'CLAUDE_CONFIG_DIR',
              path: '/tmp/claude-home'
            })
          }
        }
      },
      new AbortController().signal
    )

    expect(sources.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:19974')
    expect(routerSessionEnv).toHaveBeenLastCalledWith('http://127.0.0.1:19974', true, true)
  })
})
