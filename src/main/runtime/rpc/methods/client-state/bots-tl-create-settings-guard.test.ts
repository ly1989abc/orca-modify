import { describe, expect, it, vi } from 'vitest'
import { SettingsUpdate } from '../../../../../shared/rpc-contract/client-ui/client-settings-params'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../../callers/rpc-caller-identity'
import { CLIENT_UI_METHODS } from './client-ui'

function findSettingsUpdate() {
  const method = CLIENT_UI_METHODS.find((entry) => entry.name === 'settings.update')
  if (!method) {
    throw new Error('settings.update method is missing')
  }
  return method
}
const settingsUpdate = findSettingsUpdate()

function callUpdate(
  params: Record<string, unknown>,
  context: {
    caller?: unknown
    clientKind?: 'mobile' | 'runtime'
    plugin?: { key: string; name: string }
  } = {}
) {
  const updateClientSettings = vi.fn(async (updates: Record<string, unknown>) => updates)
  const runtime = { updateClientSettings, getClientSettings: () => ({}) }
  const result =
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard runs before reading the typed params or runtime; test supplies a minimal context.
    (settingsUpdate.handler as unknown as (p: unknown, c: unknown) => Promise<unknown>)(
      SettingsUpdate.parse(params),
      { runtime, ...context }
    )
  return { updateClientSettings, result }
}

describe('settings.update guard for TL bot-create settings', () => {
  it.each<[string, Record<string, unknown>]>([
    ['the local orca CLI', { caller: LOCAL_CLI_RPC_CALLER }],
    [
      'the orca CLI over a pairing',
      { caller: { kind: 'paired-device', deviceId: 'd1', agent: true } }
    ],
    ['a phone', { caller: DESKTOP_RPC_CALLER, clientKind: 'mobile' }],
    ['a plugin', { caller: DESKTOP_RPC_CALLER, plugin: { key: 'p', name: 'P' } }]
  ])('refuses %s widening the TL direct-create gate', async (_who, context) => {
    const { updateClientSettings, result } = callUpdate(
      { botsTlCreateEnabled: true, botsTlCreateAllowOverQuota: true },
      context
    )
    await expect(result).rejects.toThrow(/Orca Settings on desktop/)
    expect(updateClientSettings).not.toHaveBeenCalled()
  })

  it('lets the owner desktop app save the switch and quotas', async () => {
    const { updateClientSettings, result } = callUpdate(
      { botsTlCreateEnabled: true, botsTlCreateMaxLivePerTl: 50 },
      { caller: DESKTOP_RPC_CALLER }
    )
    await expect(result).resolves.toEqual({
      settings: { botsTlCreateEnabled: true, botsTlCreateMaxLivePerTl: 50 }
    })
    expect(updateClientSettings).toHaveBeenCalledWith({
      botsTlCreateEnabled: true,
      botsTlCreateMaxLivePerTl: 50
    })
  })

  it('rejects non-integer or out-of-range quota values in the schema', () => {
    for (const value of [0, -1, 1.5, 100_001]) {
      expect(SettingsUpdate.safeParse({ botsTlCreateMaxLivePerTl: value }).success).toBe(false)
    }
    expect(SettingsUpdate.safeParse({ botsTlCreateMaxLivePerTl: 100 }).success).toBe(true)
  })
})
