import type { RouterGatewayStatus } from '../../../../../../shared/settings/router-gateway-settings'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow } from '../../form-controls/SettingsFormControls'
import { useRouterGatewayStatus } from './use-router-gateway-status'

function statusLabel(
  status: RouterGatewayStatus | null,
  t: ReturnType<typeof useTranslate>
): string {
  if (status === null) {
    return t('settings.agents.routerGatewayChecking', '正在检查…')
  }
  if (!status.configured) {
    return t('settings.agents.routerGatewayOff', '模型路由台：未启用')
  }
  return status.online
    ? t('settings.agents.routerGatewayOnline', '模型路由台：运行中')
    : t('settings.agents.routerGatewayOffline', '模型路由台：未运行（已暂切直连，上线后自动启用）')
}

/** The model-router gateway row: its address in settings, and the health the host last probed. */
export function RouterGatewayStatusRow(): React.JSX.Element {
  const t = useTranslate()
  const status = useRouterGatewayStatus()
  return (
    <SettingsRow
      label={t('settings.agents.routerGateway', '模型路由台')}
      description={statusLabel(status, t)}
      control={<span className="text-xs text-muted-foreground">{status?.url ?? ''}</span>}
    />
  )
}
