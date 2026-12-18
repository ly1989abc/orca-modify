// Settings → Bots: the owner's gate and quotas for `orca bot create --direct`.
import { useState } from 'react'
import { toast } from 'sonner'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  BOTS_TL_CREATE_LIMIT_MAX,
  DEFAULT_BOTS_TL_CREATE_SETTINGS,
  resolveBotsTlCreateSettings
} from '../../../../../shared/settings/bots-tl-create-settings'
import { BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostHas } from '@/lib/bot-host-status'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroupHeader } from '../section-layout/SettingsGroup'

type LimitKey =
  | 'botsTlCreateMaxLivePerTl'
  | 'botsTlCreateMaxPerTlPerDay'
  | 'botsTlCreateMaxTotalBots'

type LimitResolvedKey = 'maxLivePerTl' | 'maxPerTlPerDay' | 'maxTotalBots'

export function BotTlCreateSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const supported = useBotHostHas(LOCAL_EXECUTION_HOST_ID, BOTS_CREATE_BY_TL_RUNTIME_CAPABILITY)
  const resolved = resolveBotsTlCreateSettings(settings)
  const [drafts, setDrafts] = useState<Partial<Record<LimitKey, string>>>({})
  const limitFields: readonly {
    key: LimitKey
    resolved: LimitResolvedKey
    label: string
    description: string
  }[] = [
    {
      key: 'botsTlCreateMaxLivePerTl',
      resolved: 'maxLivePerTl',
      label: t('settings.bots.tlCreate.maxLivePerTl', 'Living bots per TL'),
      description: t(
        'settings.bots.tlCreate.maxLivePerTlDetail',
        'How many bots one TL may have created directly and still keep; deleting a bot frees its place.'
      )
    },
    {
      key: 'botsTlCreateMaxPerTlPerDay',
      resolved: 'maxPerTlPerDay',
      label: t('settings.bots.tlCreate.maxPerTlPerDay', 'Creations per TL per 24 hours'),
      description: t(
        'settings.bots.tlCreate.maxPerTlPerDayDetail',
        'Rolling 24-hour count; deleting a bot does not free a slot, and entries older than 24 hours are cleaned up.'
      )
    },
    {
      key: 'botsTlCreateMaxTotalBots',
      resolved: 'maxTotalBots',
      label: t('settings.bots.tlCreate.maxTotalBots', 'Total bots on this computer'),
      description: t(
        'settings.bots.tlCreate.maxTotalBotsDetail',
        'All bots on this computer, including those the owner created.'
      )
    }
  ]

  const commitLimit = (key: LimitKey, resolvedKey: LimitResolvedKey): void => {
    const raw = drafts[key]
    if (raw === undefined) {
      return
    }
    setDrafts((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    const value = Number(raw)
    if (!Number.isInteger(value) || value < 1 || value > BOTS_TL_CREATE_LIMIT_MAX) {
      toast.error(
        t('settings.bots.tlCreate.invalidLimit', 'Enter an integer between 1 and 100000.')
      )
      return
    }
    if (value !== resolved[resolvedKey]) {
      void updateSettings({ [key]: value })
    }
  }

  const resetLimits = (): void => {
    setDrafts({})
    void updateSettings({
      botsTlCreateMaxLivePerTl: DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxLivePerTl,
      botsTlCreateMaxPerTlPerDay: DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxPerTlPerDay,
      botsTlCreateMaxTotalBots: DEFAULT_BOTS_TL_CREATE_SETTINGS.botsTlCreateMaxTotalBots
    })
  }

  if (!supported) {
    return null
  }

  return (
    <div className="space-y-3">
      <SettingsGroupHeader
        title={t('settings.bots.tlCreate.title', 'Direct bot creation by TLs')}
        description={t(
          'settings.bots.tlCreate.description',
          'Allow global TLs (root) and project TLs (lead, for their hosted projects only) to create worker bots directly with orca bot create --direct; when off, they can still propose bots with --offer.'
        )}
      />
      <SettingsSwitchRow
        label={t('settings.bots.tlCreate.enabled', 'Allow TLs to create bots directly')}
        description={t(
          'settings.bots.tlCreate.enabledDescription',
          'Lets root and lead bots create bots without a card; each creation records its creator and notifies you.'
        )}
        checked={resolved.enabled}
        onChange={() => void updateSettings({ botsTlCreateEnabled: !resolved.enabled })}
      />
      {limitFields.map((field) => (
        <SettingsRow
          key={field.key}
          label={field.label}
          description={field.description}
          control={
            <Input
              className="w-28"
              density="compact"
              inputMode="numeric"
              value={drafts[field.key] ?? String(resolved[field.resolved])}
              aria-label={field.label}
              onChange={(event) =>
                setDrafts((current) => ({ ...current, [field.key]: event.currentTarget.value }))
              }
              onBlur={() => commitLimit(field.key, field.resolved)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  commitLimit(field.key, field.resolved)
                }
              }}
            />
          }
        />
      ))}
      <SettingsSwitchRow
        label={t('settings.bots.tlCreate.allowOverQuota', 'Temporarily allow over-quota creation')}
        description={t(
          'settings.bots.tlCreate.allowOverQuotaDescription',
          'When on, quotas are still recorded but do not block; turn off to restore limits.'
        )}
        checked={resolved.allowOverQuota}
        onChange={() =>
          void updateSettings({ botsTlCreateAllowOverQuota: !resolved.allowOverQuota })
        }
      />
      <div>
        <Button variant="outline" size="xs" onClick={resetLimits}>
          {t('settings.bots.tlCreate.reset', 'Reset quotas to default')}
        </Button>
      </div>
    </div>
  )
}
