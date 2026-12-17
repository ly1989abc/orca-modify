import { expect, it } from 'vitest'
import { structuredAgentBaseEnvironment } from './structured-agent-shell-environment'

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
