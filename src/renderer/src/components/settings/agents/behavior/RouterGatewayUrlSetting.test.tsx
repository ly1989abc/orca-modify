// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../../../../../shared/settings/router-gateway-settings'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import { RouterGatewayUrlSetting } from './RouterGatewayUrlSetting'

afterEach(() => {
  cleanup()
})

function show(routerGatewayUrl?: string | null): ReturnType<typeof vi.fn> {
  const save = vi.fn(async () => {})
  render(
    <RouterGatewayUrlSetting
      settings={createGlobalSettingsFixture({ routerGatewayUrl })}
      updateSettings={save}
    />
  )
  return save
}

const field = (): HTMLInputElement => screen.getByRole('textbox', { name: '模型路由地址' })

describe('Settings › Agents › 模型路由地址', () => {
  it('reads the product default when settings never saved an address', () => {
    show(undefined)
    expect(field().value).toBe(DEFAULT_ROUTER_GATEWAY_URL)
  })

  it('shows an empty field as routing off', () => {
    show(null)
    expect(field().value).toBe('')
  })

  it('saves a trimmed address on blur', () => {
    const save = show(DEFAULT_ROUTER_GATEWAY_URL)
    fireEvent.change(field(), { target: { value: '  http://10.0.0.8:8080  ' } })
    fireEvent.blur(field())
    expect(save).toHaveBeenCalledWith({ routerGatewayUrl: 'http://10.0.0.8:8080' })
  })

  it('saves null when the field is emptied with Enter', () => {
    const save = show(DEFAULT_ROUTER_GATEWAY_URL)
    fireEvent.change(field(), { target: { value: '' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(save).toHaveBeenCalledWith({ routerGatewayUrl: null })
  })

  it('writes nothing when the address is unchanged', () => {
    const save = show(DEFAULT_ROUTER_GATEWAY_URL)
    fireEvent.change(field(), { target: { value: `${DEFAULT_ROUTER_GATEWAY_URL} ` } })
    fireEvent.blur(field())
    expect(save).not.toHaveBeenCalled()
    expect(field().value).toBe(DEFAULT_ROUTER_GATEWAY_URL)
  })
})
