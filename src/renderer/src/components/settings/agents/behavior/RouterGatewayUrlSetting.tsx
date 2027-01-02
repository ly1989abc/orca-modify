import { useState } from 'react'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { DEFAULT_ROUTER_GATEWAY_URL } from '../../../../../../shared/settings/router-gateway-settings'
import { useTranslate } from '@/i18n/use-translate'
import { Input } from '../../../ui/input'
import { SettingsRow } from '../../form-controls/SettingsFormControls'

type RouterGatewayUrlSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

/** The model-router address new sessions route through while it is up; emptying the field opts this
 *  host out (the host reads absent as the product default, and ''/null as routing off). */
export function RouterGatewayUrlSetting({
  settings,
  updateSettings
}: RouterGatewayUrlSettingProps): React.JSX.Element {
  const t = useTranslate()
  const saved =
    settings.routerGatewayUrl === undefined
      ? DEFAULT_ROUTER_GATEWAY_URL
      : (settings.routerGatewayUrl ?? '')
  const [draft, setDraft] = useState<string | null>(null)

  const commit = (): void => {
    const next = (draft ?? saved).trim()
    setDraft(null)
    if (next === saved.trim()) {
      return
    }
    void updateSettings({ routerGatewayUrl: next === '' ? null : next })
  }

  return (
    <SettingsRow
      label={t('settings.agents.routerGatewayUrl', '模型路由地址')}
      description={t(
        'settings.agents.routerGatewayUrlDetail',
        '新会话经此地址使用模型路由台；留空表示不启用路由。'
      )}
      control={
        <Input
          density="compact"
          className="w-64"
          value={draft ?? saved}
          placeholder={DEFAULT_ROUTER_GATEWAY_URL}
          aria-label={t('settings.agents.routerGatewayUrl', '模型路由地址')}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commit()
            }
          }}
        />
      }
    />
  )
}
