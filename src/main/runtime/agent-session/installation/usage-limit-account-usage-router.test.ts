import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const { routerSessionEnv } = vi.hoisted(() => ({ routerSessionEnv: vi.fn() }))
vi.mock('../../../router-gateway/router-gateway-wiring', () => ({ routerSessionEnv }))

import { usageLimitAccountSources } from './usage-limit-account-usage'

describe('usageLimitAccountSources router gateway env', () => {
  it('classifies a claude launch through the configured router gateway as non-subscription', async () => {
    routerSessionEnv.mockResolvedValueOnce({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
    const sources = usageLimitAccountSources({
      rateLimits: () => ({
        usageReadingAccount: () => null,
        usageReading: () => null,
        requestUsageReading: () => true
      }),
      settings: () => ({ routerGatewayUrl: 'http://127.0.0.1:19974' }),
      shellEnvironment: async () => ({}),
      shellEnvironmentRevision: () => 1,
      claudeLaunchEnv: () => ({}),
      processEnvironment: {}
    })

    const usage = await sources.accountUsage('claude', {
      variable: 'CLAUDE_CONFIG_DIR',
      path: join(tmpdir(), 'router-gateway-usage-home')
    })

    expect(routerSessionEnv).toHaveBeenCalledWith('http://127.0.0.1:19974')
    expect(usage?.scope).toContain('non-subscription')
  })
})
