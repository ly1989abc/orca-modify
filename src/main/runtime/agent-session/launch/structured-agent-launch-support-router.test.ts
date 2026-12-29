import { describe, expect, it, vi } from 'vitest'

const { routerSessionEnv } = vi.hoisted(() => ({
  routerSessionEnv: vi.fn(async (url: string | null | undefined) =>
    url ? { ANTHROPIC_BASE_URL: url } : {}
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
      { routerGatewayUrl: 'http://127.0.0.1:19974' },
      true
    )

    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:19974')
    expect(env.PATH).toBe('/usr/bin')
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
    const settings = { routerGatewayUrl: 'http://127.0.0.1:19974' }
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
  })
})
