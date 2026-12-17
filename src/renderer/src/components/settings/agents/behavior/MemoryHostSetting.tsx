import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { isListedRemoteServer } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { SettingsRow } from '../../form-controls/SettingsFormControls'

/** The Select value standing for this host keeping the master copy itself (saved as null). */
const LOCAL_MEMORY_HOST = '__local__'

type MemoryHostSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

/** Where this host reads project shared memory's master copy from: itself or a paired server. */
export function MemoryHostSetting({
  settings,
  updateSettings
}: MemoryHostSettingProps): React.JSX.Element {
  const t = useTranslate()
  const servers = useAppStore((state) => state.runtimeEnvironments).filter(isListedRemoteServer)
  const saved = settings.memoryHost ?? LOCAL_MEMORY_HOST
  // A host that unpaired since it was saved stays selectable, so the pick never shows blank.
  const named = servers.find((server) => server.id === saved || server.name === saved)
  const localLabel = t('settings.agents.memoryHostLocal', '本机')
  const select = (value: string): void => {
    void updateSettings({ memoryHost: value === LOCAL_MEMORY_HOST ? null : value })
  }

  return (
    <SettingsRow
      label={t('settings.agents.memoryHost', '记忆主副本')}
      description={t(
        'settings.agents.memoryHostDetail',
        '项目共享记忆的主副本保存在哪台电脑；选「本机」表示由这台电脑保管。'
      )}
      control={
        <Select value={saved} onValueChange={select}>
          <SelectTrigger
            className="h-7 w-40 text-xs"
            aria-label={t('settings.agents.memoryHost', '记忆主副本')}
          >
            {/* SelectValue only learns the label from an open list; children keep the closed pick readable. */}
            <SelectValue>
              {named ? named.name : saved === LOCAL_MEMORY_HOST ? localLabel : saved}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={LOCAL_MEMORY_HOST} className="text-xs">
              {localLabel}
            </SelectItem>
            {servers.map((server) => (
              <SelectItem key={server.id} value={server.id} className="text-xs">
                {server.name}
              </SelectItem>
            ))}
            {saved !== LOCAL_MEMORY_HOST && !named ? (
              <SelectItem value={saved} className="text-xs">
                {saved}
              </SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      }
    />
  )
}
