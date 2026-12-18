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
      label: t('settings.bots.tlCreate.maxLivePerTl', '每个 TL 可存活创建的 bot 上限'),
      description: t(
        'settings.bots.tlCreate.maxLivePerTlDetail',
        '每个 TL 直接创建且仍存活的 bot 数量；删除 bot 会释放名额。'
      )
    },
    {
      key: 'botsTlCreateMaxPerTlPerDay',
      resolved: 'maxPerTlPerDay',
      label: t('settings.bots.tlCreate.maxPerTlPerDay', '每个 TL 24 小时创建次数上限'),
      description: t(
        'settings.bots.tlCreate.maxPerTlPerDayDetail',
        '按滚动 24 小时计数；删除 bot 不释放次数，超过 24 小时的记录会清理。'
      )
    },
    {
      key: 'botsTlCreateMaxTotalBots',
      resolved: 'maxTotalBots',
      label: t('settings.bots.tlCreate.maxTotalBots', '全局 bot 总数上限'),
      description: t(
        'settings.bots.tlCreate.maxTotalBotsDetail',
        '这台电脑上的 bot 总数（含 owner 创建的）。'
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
      toast.error(t('settings.bots.tlCreate.invalidLimit', '请输入 1–100000 之间的整数'))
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
        title={t('settings.bots.tlCreate.title', 'TL 直接创建 bot')}
        description={t(
          'settings.bots.tlCreate.description',
          '允许全局 TL（root）和项目 TL（lead，仅限其托管项目）在聊天里用 orca bot create --direct 直接新建 worker bot；关闭时仍可使用 --offer 卡片提案。'
        )}
      />
      <SettingsSwitchRow
        label={t('settings.bots.tlCreate.enabled', '允许 TL 直接新建 bot')}
        description={t(
          'settings.bots.tlCreate.enabledDescription',
          '开启后 root / lead 免确认直接创建 bot；每次创建都会记录来源并通知你。'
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
        label={t('settings.bots.tlCreate.allowOverQuota', '临时放行超配额创建')}
        description={t(
          'settings.bots.tlCreate.allowOverQuotaDescription',
          '开启后上述配额只记录不拦截；关闭即恢复限额。'
        )}
        checked={resolved.allowOverQuota}
        onChange={() =>
          void updateSettings({ botsTlCreateAllowOverQuota: !resolved.allowOverQuota })
        }
      />
      <div>
        <Button variant="outline" size="xs" onClick={resetLimits}>
          {t('settings.bots.tlCreate.reset', '恢复默认配额')}
        </Button>
      </div>
    </div>
  )
}
