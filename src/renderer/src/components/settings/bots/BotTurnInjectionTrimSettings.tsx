// Settings → Bots: owner switches trimming optional notes injected into bot turns.
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { resolveBotInjectionTrimSettings } from '../../../../../shared/settings/bot-injection-trim-settings'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroupHeader } from '../section-layout/SettingsGroup'

export function BotTurnInjectionTrimSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const trim = resolveBotInjectionTrimSettings(settings)
  return (
    <div className="space-y-3">
      <SettingsGroupHeader
        title={t('settings.bots.turnInjectionTrim.title', 'Turn note injection trimming')}
        description={t(
          'settings.bots.turnInjectionTrim.description',
          'Hide optional notes Orca adds to bot turns. Off keeps today’s behavior; turn one on to compare context use.'
        )}
      />
      <SettingsSwitchRow
        label={t('settings.bots.turnInjectionTrim.otherChats', 'Trim other chats note')}
        description={t(
          'settings.bots.turnInjectionTrim.otherChatsDescription',
          'Stop injecting the list of the bot’s other chats active in the last 48 h.'
        )}
        checked={trim.otherChats}
        onChange={() => void updateSettings({ botInjectionTrimOtherChats: !trim.otherChats })}
      />
      <SettingsSwitchRow
        label={t('settings.bots.turnInjectionTrim.liveWork', 'Trim live work note')}
        description={t(
          'settings.bots.turnInjectionTrim.liveWorkDescription',
          'Stop injecting the “your live work now” summary. Idle-item and Needs you notices stay.'
        )}
        checked={trim.liveWork}
        onChange={() => void updateSettings({ botInjectionTrimLiveWork: !trim.liveWork })}
      />
      <SettingsSwitchRow
        label={t('settings.bots.turnInjectionTrim.soulUpdate', 'Trim SOUL.md update note')}
        description={t(
          'settings.bots.turnInjectionTrim.soulUpdateDescription',
          'Stop re-injecting SOUL.md when it changes mid-chat. Memory updates stay.'
        )}
        checked={trim.soulUpdate}
        onChange={() => void updateSettings({ botInjectionTrimSoulUpdate: !trim.soulUpdate })}
      />
    </div>
  )
}
