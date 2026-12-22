import { describe, expect, it, vi } from 'vitest'
import {
  createStructuredAgentEnvironmentResolvers,
  structuredAgentBaseEnvironment
} from './structured-agent-shell-environment'

it('drops the compatibility layer Windows applied to Orca.exe from a chat agent (#58145)', () => {
  const env = structuredAgentBaseEnvironment({
    shellEnv: {},
    policy: { inheritAll: false, names: [] },
    processEnv: { __COMPAT_LAYER: 'DetectorsAppHealth', PATH: 'C:\\Windows' },
    platform: 'win32'
  })

  expect(env.__COMPAT_LAYER).toBeUndefined()
})

it('names a Windows PATH saved as `path` the way chat launch lookups read it (#64437)', () => {
  const env = structuredAgentBaseEnvironment({
    shellEnv: { path: 'C:\\Users\\me\\scoop\\shims', USERPROFILE: 'C:\\Users\\me' },
    policy: { inheritAll: true, names: [] },
    platform: 'win32'
  })

  expect(env).toEqual({ PATH: 'C:\\Users\\me\\scoop\\shims', USERPROFILE: 'C:\\Users\\me' })
})

it('router env overrides an inherited ANTHROPIC_BASE_URL so a down gateway cannot shadow the direct fallback', () => {
  const env = structuredAgentBaseEnvironment({
    shellEnv: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974', HOME: '/home/me' },
    policy: { inheritAll: true, names: [] },
    routerEnv: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }
  })

  expect(env.ANTHROPIC_BASE_URL).toBe('https://api.anthropic.com')
  expect(env.HOME).toBe('/home/me')
})

it('an empty router env leaves the base untouched', () => {
  const env = structuredAgentBaseEnvironment({
    shellEnv: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' },
    policy: { inheritAll: true, names: [] },
    routerEnv: {}
  })

  expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:19974')
})

describe('createStructuredAgentEnvironmentResolvers router gateway env', () => {
  const shellEnvironment = async () => ({
    PATH: '/usr/bin',
    HOME: '/home/me',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
  })
  const baseSources = () => ({
    prewarm: false,
    resolveEnvironment: shellEnvironment,
    resolveShellEnvironmentPolicy: () => ({ inheritAll: true, names: [] })
  })

  it('injects the router gateway over an inherited base url', async () => {
    const resolvers = createStructuredAgentEnvironmentResolvers({
      ...baseSources(),
      resolveRouterEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
    })

    await expect(resolvers.resolveBaseEnvironment()).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974',
      HOME: '/home/me'
    })
  })

  it('injects the direct upstream the router env names when the gateway is offline', async () => {
    const resolvers = createStructuredAgentEnvironmentResolvers({
      ...baseSources(),
      resolveRouterEnv: async () => ({ ANTHROPIC_BASE_URL: 'https://direct.example.test' })
    })

    await expect(resolvers.resolveBaseEnvironment()).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'https://direct.example.test'
    })
  })

  it('leaves the inherited base untouched when no router env is configured', async () => {
    const resolvers = createStructuredAgentEnvironmentResolvers({
      ...baseSources(),
      resolveRouterEnv: async () => ({})
    })

    await expect(resolvers.resolveBaseEnvironment()).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:15721'
    })
  })

  it('keeps the agent overlay base url ahead of the router env', async () => {
    const resolvers = createStructuredAgentEnvironmentResolvers({
      ...baseSources(),
      resolveRouterEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' }),
      resolveAgentLaunchEnv: () => ({ ANTHROPIC_BASE_URL: 'https://overlay.example.test' })
    })

    await expect(resolvers.resolveAgentEnvironment('claude')).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'https://overlay.example.test'
    })
    await expect(resolvers.resolveBaseEnvironment()).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974'
    })
  })

  it('resolves the router env on each read, including cached-only reads', async () => {
    const urls = ['http://127.0.0.1:19974', 'https://direct.example.test']
    let next = 0
    const resolveRouterEnv = vi.fn(async () => ({ ANTHROPIC_BASE_URL: urls[next++] }))
    const resolvers = createStructuredAgentEnvironmentResolvers({
      ...baseSources(),
      resolveRouterEnv
    })

    await expect(resolvers.resolveBaseEnvironment(true)).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: urls[0]
    })
    await expect(resolvers.resolveBaseEnvironment()).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: urls[1]
    })
    expect(resolveRouterEnv).toHaveBeenCalledTimes(2)
  })
})
