// Settings → Bots: let a worktree chat keep Claude's project identity on the project checkout.
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { resolveReuseProjectChatCwd } from '#shared/settings/reuse-project-chat-cwd-settings'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'

export function ReuseProjectChatCwdSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const enabled = resolveReuseProjectChatCwd(settings)
  return (
    <SettingsSwitchRow
      label={t(
        'settings.bots.reuseProjectChatCwd',
        'Share the project’s Claude memory with side chats in worktrees'
      )}
      description={t(
        'settings.bots.reuseProjectChatCwdDescription',
        'A new side chat or worker running in a worktree still edits and runs commands in that worktree, but Claude files its session and project memory under the project’s main checkout so it can be resumed there and shared with the project’s main chat.'
      )}
      checked={enabled}
      onChange={() => void updateSettings({ reuseProjectChatCwd: !enabled })}
    />
  )
}
