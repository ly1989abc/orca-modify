import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClaudeStructuredSdkOptions } from './claude-structured-launch-types'
import {
  claudeRouterSettingsBaseUrl,
  withClaudeRouterSettings,
  withClaudeRouterSettingsArgs
} from './claude-structured-router-settings'

const GATEWAY = 'http://127.0.0.1:19974'
const DIRECT = 'https://direct.example.test'
const tempDirs: string[] = []
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'claude-router-settings-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('claudeRouterSettingsBaseUrl', () => {
  it('uses the router gateway when no explicit overlay names a base url', () => {
    expect(claudeRouterSettingsBaseUrl({ routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } })).toBe(
      GATEWAY
    )
  })

  it('uses the direct fallback the router reports while the gateway is offline', () => {
    expect(claudeRouterSettingsBaseUrl({ routerEnv: { ANTHROPIC_BASE_URL: DIRECT } })).toBe(DIRECT)
  })

  it('injects nothing when the router is unconfigured', () => {
    expect(claudeRouterSettingsBaseUrl({ routerEnv: {} })).toBeNull()
  })

  it('keeps an explicit agent overlay base url ahead of the router env', () => {
    expect(
      claudeRouterSettingsBaseUrl({
        launchEnv: { ANTHROPIC_BASE_URL: 'https://overlay.example.test' },
        routerEnv: { ANTHROPIC_BASE_URL: GATEWAY }
      })
    ).toBe('https://overlay.example.test')
  })
})

describe('withClaudeRouterSettings', () => {
  it('writes the router gateway into the SDK flag settings layer', async () => {
    const options: ClaudeStructuredSdkOptions = {}

    const next = await withClaudeRouterSettings(options, {
      cwd: process.cwd(),
      routerEnv: { ANTHROPIC_BASE_URL: GATEWAY }
    })

    expect(next.settings).toEqual({ env: { ANTHROPIC_BASE_URL: GATEWAY } })
  })

  it('writes the direct fallback while the gateway is offline', async () => {
    const next = await withClaudeRouterSettings(
      {},
      { cwd: process.cwd(), routerEnv: { ANTHROPIC_BASE_URL: DIRECT } }
    )

    expect(next.settings).toEqual({ env: { ANTHROPIC_BASE_URL: DIRECT } })
  })

  it('leaves settings untouched when the router is unconfigured and no overlay names one', async () => {
    const options: ClaudeStructuredSdkOptions = {
      settings: { disableAllHooks: true },
      extraArgs: { fastMode: 'true' }
    }

    const next = await withClaudeRouterSettings(options, { cwd: process.cwd(), routerEnv: {} })

    expect(next).toBe(options)
    expect(next.settings).toEqual({ disableAllHooks: true })
  })

  it('keeps an explicit agent overlay base url in the flag settings layer', async () => {
    const next = await withClaudeRouterSettings(
      {},
      {
        cwd: process.cwd(),
        launchEnv: { ANTHROPIC_BASE_URL: 'https://overlay.example.test' },
        routerEnv: { ANTHROPIC_BASE_URL: GATEWAY }
      }
    )

    expect(next.settings).toEqual({ env: { ANTHROPIC_BASE_URL: 'https://overlay.example.test' } })
  })

  it('merges the router env into existing settings without dropping their fields', async () => {
    const next = await withClaudeRouterSettings(
      {
        settings: {
          disableAllHooks: true,
          fastMode: true,
          env: { FOO: 'user-value' }
        },
        extraArgs: { fastMode: 'true' }
      },
      { cwd: process.cwd(), routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } }
    )

    expect(next.settings).toEqual({
      disableAllHooks: true,
      fastMode: true,
      env: { FOO: 'user-value', ANTHROPIC_BASE_URL: GATEWAY }
    })
    expect(next.extraArgs).toEqual({ fastMode: 'true' })
  })

  it('merges configured --settings JSON, preserving its fields and other env values', async () => {
    const options: ClaudeStructuredSdkOptions = {
      extraArgs: {
        settings: JSON.stringify({
          permissions: { allow: ['Bash'] },
          env: { FOO: 'configured' }
        })
      }
    }

    const next = await withClaudeRouterSettings(options, {
      cwd: process.cwd(),
      routerEnv: { ANTHROPIC_BASE_URL: GATEWAY }
    })

    expect(next.settings).toEqual({
      permissions: { allow: ['Bash'] },
      env: { FOO: 'configured', ANTHROPIC_BASE_URL: GATEWAY }
    })
    expect(next.extraArgs?.settings).toBe(options.extraArgs?.settings)
  })

  it('reads a configured --settings file path and preserves every field in it', async () => {
    const dir = await tempDir()
    const settingsFile = join(dir, 'settings.json')
    await writeFile(
      settingsFile,
      JSON.stringify({
        permissions: { defaultMode: 'plan' },
        env: { USER_SETTING: 'kept' }
      })
    )

    const next = await withClaudeRouterSettings(
      { extraArgs: { settings: settingsFile } },
      { cwd: dir, routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } }
    )

    expect(next.settings).toEqual({
      permissions: { defaultMode: 'plan' },
      env: { USER_SETTING: 'kept', ANTHROPIC_BASE_URL: GATEWAY }
    })
  })

  it('keeps a base url explicitly configured in --settings ahead of the router', async () => {
    const next = await withClaudeRouterSettings(
      {
        extraArgs: {
          settings: JSON.stringify({
            env: { ANTHROPIC_BASE_URL: 'https://explicit.example.test' }
          })
        }
      },
      { cwd: process.cwd(), routerEnv: { ANTHROPIC_BASE_URL: GATEWAY } }
    )

    expect(next.settings).toEqual({
      env: { ANTHROPIC_BASE_URL: 'https://explicit.example.test' }
    })
  })

  it('leaves an unreadable configured --settings path untouched instead of dropping it', async () => {
    const options: ClaudeStructuredSdkOptions = {
      extraArgs: { settings: join(tmpdir(), 'missing-claude-settings-2f1a.json') }
    }

    const next = await withClaudeRouterSettings(options, {
      cwd: process.cwd(),
      routerEnv: { ANTHROPIC_BASE_URL: GATEWAY }
    })

    expect(next).toBe(options)
    expect(next.settings).toBeUndefined()
  })
})

describe('withClaudeRouterSettingsArgs', () => {
  const routerEnv = { ANTHROPIC_BASE_URL: GATEWAY }
  const input = () => ({ cwd: process.cwd(), routerEnv })

  it('appends a settings overlay with the router env when the CLI args carry none', async () => {
    const args = await withClaudeRouterSettingsArgs(['-p', '--model', 'sonnet'], input())

    expect(args.slice(0, 3)).toEqual(['-p', '--model', 'sonnet'])
    expect(args[3]).toBe('--settings')
    expect(JSON.parse(args[4]!)).toEqual({ env: { ANTHROPIC_BASE_URL: GATEWAY } })
  })

  it('merges the router env into configured --settings without dropping its fields', async () => {
    const configured = JSON.stringify({
      permissions: { allow: ['Bash'] },
      env: { FOO: 'configured' }
    })
    const args = await withClaudeRouterSettingsArgs(
      ['--settings', configured, '--model', 'sonnet'],
      input()
    )

    expect(args[2]).toBe('--model')
    expect(JSON.parse(args[1]!)).toEqual({
      permissions: { allow: ['Bash'] },
      env: { FOO: 'configured', ANTHROPIC_BASE_URL: GATEWAY }
    })
  })

  it('merges an inline --settings= argument and keeps its other arguments', async () => {
    const configured = JSON.stringify({ fastMode: true, env: { FOO: 'configured' } })
    const args = await withClaudeRouterSettingsArgs(
      [`--settings=${configured}`, '--model', 'sonnet'],
      input()
    )

    expect(args[0]!.startsWith('--settings=')).toBe(true)
    expect(JSON.parse(args[0]!.slice('--settings='.length))).toEqual({
      fastMode: true,
      env: { FOO: 'configured', ANTHROPIC_BASE_URL: GATEWAY }
    })
    expect(args.slice(1)).toEqual(['--model', 'sonnet'])
  })

  it('leaves arguments untouched when the router is unconfigured', async () => {
    const args = await withClaudeRouterSettingsArgs(['-p', '--settings', '{"fastMode":true}'], {
      cwd: process.cwd(),
      routerEnv: {}
    })

    expect(args).toEqual(['-p', '--settings', '{"fastMode":true}'])
  })

  it('inserts before -- instead of treating a prompt after it as the settings flag', async () => {
    const args = await withClaudeRouterSettingsArgs(['-p', '--', '--settings', '--model'], input())

    expect(args[0]).toBe('-p')
    expect(args[1]).toBe('--settings')
    expect(JSON.parse(args[2]!)).toEqual({ env: { ANTHROPIC_BASE_URL: GATEWAY } })
    expect(args.slice(3)).toEqual(['--', '--settings', '--model'])
  })
})
