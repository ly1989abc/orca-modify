// Settings → Bots: switch closing a finished side chat when its item closes.
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { resolveBotItemChatAutoClose } from '../../../../../shared/settings/bot-item-chat-autoclose-settings'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'

export function BotItemChatAutoCloseSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const enabled = resolveBotItemChatAutoClose(settings)
  return (
    <SettingsSwitchRow
      label={t(
        'settings.bots.itemChatAutoClose',
        'Close a finished side chat when its item closes'
      )}
      description={t(
        'settings.bots.itemChatAutoCloseDescription',
        'When an item is done or canceled, close its chat once it is idle and owes nothing. Pinned chats and chats with live work stay open.'
      )}
      checked={enabled}
      onChange={() => void updateSettings({ botItemChatAutoClose: !enabled })}
    />
  )
}
