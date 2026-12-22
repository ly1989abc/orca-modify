// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import { useAppStore } from '@/store'
import { MemoryHostSetting } from './MemoryHostSetting'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the selector reads only id, name, source and orcadDeployment.
const server = { id: 'srv-1', name: 'Build server' } as unknown as PublicKnownRuntimeEnvironment

const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

function show(memoryHost: string | null): ReturnType<typeof vi.fn> {
  const save = vi.fn(async () => {})
  useAppStore.setState({ runtimeEnvironments: [server] })
  render(
    <MemoryHostSetting
      settings={createGlobalSettingsFixture({ memoryHost })}
      updateSettings={save}
    />
  )
  return save
}

async function pick(optionName: string): Promise<void> {
  const trigger = screen.getByRole('combobox', { name: '记忆主副本' })
  await act(async () => {
    fireEvent.keyDown(trigger, { key: 'Enter' })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: optionName }))
  })
}

describe('Settings › Agents › 记忆主副本', () => {
  it('keeps this host as the master copy until a saved server is picked', async () => {
    const save = show(null)
    expect(screen.getByRole('combobox', { name: '记忆主副本' }).textContent).toBe('本机')

    await pick('Build server')
    expect(save).toHaveBeenCalledWith({ memoryHost: 'srv-1' })
  })

  it('returns the master copy to this host', async () => {
    const save = show('srv-1')
    expect(screen.getByRole('combobox', { name: '记忆主副本' }).textContent).toBe('Build server')

    await pick('本机')
    expect(save).toHaveBeenCalledWith({ memoryHost: null })
  })

  it('keeps a host that unpaired since it was saved visible and pickable', async () => {
    show('srv-gone')
    expect(screen.getByRole('combobox', { name: '记忆主副本' }).textContent).toBe('srv-gone')

    const trigger = screen.getByRole('combobox', { name: '记忆主副本' })
    await act(async () => {
      fireEvent.keyDown(trigger, { key: 'Enter' })
    })
    expect(screen.getByRole('option', { name: 'srv-gone' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Build server' })).toBeTruthy()
  })
})
