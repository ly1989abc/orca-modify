import type React from 'react'
import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { useFieldError } from '../../ui/field-error'
import {
  SettingsBadge,
  SettingsRow,
  SettingsSwitchRow
} from '../form-controls/SettingsFormControls'
import { SettingsGroupNestedRows } from '../section-layout/SettingsGroup'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting,
  useSettingsHostLabel
} from '../host-scope/use-host-setting'
import { getChatBehaviorEntriesByKey } from './chat-behavior-search'
import {
  DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES,
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES,
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS,
  DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES,
  NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES_RANGE,
  NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES_RANGE,
  NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS_RANGE,
  NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES_RANGE
} from '#shared/native-chat/settings/native-chat-idle-compaction'

type NumericSettingKey =
  | 'nativeChatIdleCompactionFallbackMinutes'
  | 'nativeChatIdleCompactionMinContextTokens'
  | 'nativeChatContextCompactionMinIntervalMinutes'
  | 'nativeChatThresholdCompactionDelayMinutes'

const identityNumber = (value: number): number => value

type IdleCompactionNumberRowProps = {
  id: string
  value: number | undefined
  defaultValue: number
  min: number
  max: number
  step: number
  unit: string
  defaultNoteValue: string
  label: string
  description: string
  inputLabel: string
  decreaseLabel: string
  increaseLabel: string
  errorMessage: string
  disabled: boolean
  onChange: (value: number) => void | Promise<void>
  showOffBadge?: boolean
  fromStored?: (stored: number) => number
  toStored?: (shown: number) => number
}

function IdleCompactionNumberRow({
  id,
  value,
  defaultValue,
  min,
  max,
  step,
  unit,
  defaultNoteValue,
  label,
  description,
  inputLabel,
  decreaseLabel,
  increaseLabel,
  errorMessage,
  disabled,
  onChange,
  showOffBadge = false,
  fromStored = identityNumber,
  toStored = identityNumber
}: IdleCompactionNumberRowProps): React.JSX.Element {
  const t = useTranslate()
  const savedStored = value ?? defaultValue
  const savedShown = fromStored(savedStored)
  const savedDraft = String(savedShown)
  const [draft, setDraft] = useState(savedDraft)
  const [prevShown, setPrevShown] = useState(savedShown)
  if (savedShown !== prevShown) {
    setPrevShown(savedShown)
    setDraft(savedDraft)
  }
  const parseShown = (raw: string): number | null => {
    const trimmed = raw.trim()
    if (trimmed === '') {
      return null
    }
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      return null
    }
    return parsed
  }
  const currentShown = parseShown(draft)
  const invalid = currentShown === null
  const field = useFieldError(invalid ? errorMessage : null)
  const commit = (): void => {
    if (disabled || currentShown === null) {
      return
    }
    setDraft(String(currentShown))
    const stored = toStored(currentShown)
    if (stored !== savedStored) {
      void onChange(stored)
    }
  }
  const stepBy = (delta: number): void => {
    if (disabled) {
      return
    }
    const base = currentShown ?? fromStored(defaultValue)
    const next = Math.min(max, Math.max(min, base + delta))
    setDraft(String(next))
    const stored = toStored(next)
    if (stored !== savedStored) {
      void onChange(stored)
    }
  }
  const labelNode = (
    <>
      {label}
      {showOffBadge && currentShown === 0 ? (
        <SettingsBadge tone="muted">
          {t('components.settings.nativeChat.idleCompactionOffBadge', 'Off')}
        </SettingsBadge>
      ) : null}
    </>
  )
  return (
    <SettingsRow
      id={id}
      className={disabled ? 'border-t border-border opacity-50' : 'border-t border-border'}
      label={labelNode}
      description={description}
      note={
        <>
          <p className="select-text text-xs text-muted-foreground">
            {t('components.settings.nativeChat.idleCompactionDefaultNote', '· Default: {{value}}', {
              value: defaultNoteValue
            })}
          </p>
          {field.hint}
        </>
      }
      control={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon-sm"
            className="size-7"
            onClick={() => stepBy(-step)}
            disabled={disabled || (currentShown ?? savedShown) <= min}
            aria-label={decreaseLabel}
          >
            <Minus className="size-3" />
          </Button>
          <Input
            type="number"
            min={min}
            max={max}
            step={step}
            aria-label={inputLabel}
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => commit()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                commit()
              }
              if (event.key === 'Escape' && draft !== savedDraft) {
                event.preventDefault()
                setDraft(savedDraft)
              }
            }}
            className="w-24"
            {...field.props}
          />
          <Button
            variant="outline"
            size="icon-sm"
            className="size-7"
            onClick={() => stepBy(step)}
            disabled={disabled || (currentShown ?? savedShown) >= max}
            aria-label={increaseLabel}
          >
            <Plus className="size-3" />
          </Button>
          <span className="shrink-0 text-xs text-muted-foreground">{unit}</span>
        </div>
      }
    />
  )
}

type IdleCompactionSettingRowProps = Omit<
  IdleCompactionNumberRowProps,
  'value' | 'disabled' | 'onChange' | 'unit'
> & {
  settingKey: NumericSettingKey
  settings: GlobalSettings
  hostScope: SettingsHostScope
  parentEnabled: boolean
  parentDisabled: boolean
  unit: string
}

function IdleCompactionSettingRow({
  settingKey,
  settings,
  hostScope,
  parentEnabled,
  parentDisabled,
  description,
  ...row
}: IdleCompactionSettingRowProps): React.JSX.Element {
  const t = useTranslate()
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const updateSettingsOrThrow = appStoreActions.updateSettingsOrThrow
  const setting = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    settingKey,
    localSettings: settings,
    updateLocalSettings: updateSettingsOrThrow,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  })
  const disabled =
    !parentEnabled ||
    parentDisabled ||
    setting.setting.state !== 'ready' ||
    setting.readOnly ||
    !hostScope.available ||
    (hostScope.target.kind === 'local' && settings[settingKey] === undefined)
  return (
    <IdleCompactionNumberRow
      {...row}
      value={setting.setting.state === 'ready' ? setting.setting.value : undefined}
      description={
        setting.setting.state === 'unsupported' || setting.readOnly
          ? getHostSettingUnsupportedNote(hostLabel, t)
          : description
      }
      disabled={disabled}
      onChange={(value) => setting.update(value)}
    />
  )
}

export function NativeChatIdleCompactionSetting({
  settings,
  hostScope,
  title,
  description
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
  title: string
  description: string
}): React.JSX.Element {
  const t = useTranslate()
  const entries = getChatBehaviorEntriesByKey(t)
  const updateSettingsOrThrow = appStoreActions.updateSettingsOrThrow
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const parent = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    settingKey: 'nativeChatIdleCompaction',
    localSettings: settings,
    updateLocalSettings: updateSettingsOrThrow,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  })
  const parentReady = parent.setting.state === 'ready'
  const parentEnabled = parent.setting.state === 'ready' && parent.setting.value === true
  const parentDisabled =
    !parentReady ||
    parent.readOnly ||
    (hostScope.target.kind === 'local' && settings.nativeChatIdleCompaction === undefined)
  const shared = { settings, hostScope, parentEnabled, parentDisabled }
  return (
    <>
      <SettingsSwitchRow
        label={title}
        description={
          parent.setting.state === 'unsupported' || parent.readOnly
            ? getHostSettingUnsupportedNote(hostLabel, t)
            : description
        }
        note={
          parentReady && !parentEnabled ? (
            <p role="note" className="select-text text-xs text-muted-foreground">
              {t(
                'components.settings.nativeChat.idleCompactionParentOffNote',
                'Idle compaction is off; the settings below have no effect.'
              )}
            </p>
          ) : undefined
        }
        checked={parentEnabled}
        disabled={parentDisabled}
        ariaLabel={t(
          'components.settings.nativeChat.idleCompactionToggleLabel',
          'Toggle compacting idle Claude chats'
        )}
        onChange={() => void parent.update(!parentEnabled)}
      />
      <SettingsGroupNestedRows className="tabular-nums">
        <IdleCompactionSettingRow
          {...shared}
          settingKey="nativeChatIdleCompactionFallbackMinutes"
          id={entries.idleCompactionFallbackMinutes.targetSectionId}
          defaultValue={DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES}
          min={NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES_RANGE.min}
          max={NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES_RANGE.max}
          step={NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES_RANGE.step}
          unit={t('components.settings.nativeChat.idleCompactionUnitMin', 'min')}
          defaultNoteValue={String(DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES)}
          label={entries.idleCompactionFallbackMinutes.title}
          description={entries.idleCompactionFallbackMinutes.description ?? ''}
          inputLabel={t(
            'components.settings.nativeChat.idleCompactionFallbackMinutesInputLabel',
            'Idle fallback threshold in minutes'
          )}
          decreaseLabel={t(
            'components.settings.nativeChat.idleCompactionFallbackMinutesDecrease',
            'Decrease idle fallback threshold by 5 minutes'
          )}
          increaseLabel={t(
            'components.settings.nativeChat.idleCompactionFallbackMinutesIncrease',
            'Increase idle fallback threshold by 5 minutes'
          )}
          errorMessage={t(
            'components.settings.nativeChat.idleCompactionFallbackMinutesError',
            'Enter a number between 0 and 720.'
          )}
          showOffBadge
        />
        <IdleCompactionSettingRow
          {...shared}
          settingKey="nativeChatIdleCompactionMinContextTokens"
          id={entries.idleCompactionMinContextTokens.targetSectionId}
          defaultValue={DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS}
          min={NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS_RANGE.min / 1000}
          max={NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS_RANGE.max / 1000}
          step={NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS_RANGE.step / 1000}
          unit={t('components.settings.nativeChat.idleCompactionUnitKTokens', 'K tokens')}
          defaultNoteValue={`${DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS / 1000} K`}
          label={entries.idleCompactionMinContextTokens.title}
          description={entries.idleCompactionMinContextTokens.description ?? ''}
          inputLabel={t(
            'components.settings.nativeChat.idleCompactionMinContextTokensInputLabel',
            'Minimum context size in K tokens'
          )}
          decreaseLabel={t(
            'components.settings.nativeChat.idleCompactionMinContextTokensDecrease',
            'Decrease minimum context size by 10 K tokens'
          )}
          increaseLabel={t(
            'components.settings.nativeChat.idleCompactionMinContextTokensIncrease',
            'Increase minimum context size by 10 K tokens'
          )}
          errorMessage={t(
            'components.settings.nativeChat.idleCompactionMinContextTokensError',
            'Enter a number between 1 and 2,000. 0 is not valid — eligibility needs a context size.'
          )}
          fromStored={(stored) => stored / 1000}
          toStored={(shown) => shown * 1000}
        />
        <IdleCompactionSettingRow
          {...shared}
          settingKey="nativeChatContextCompactionMinIntervalMinutes"
          id={entries.idleCompactionMinIntervalMinutes.targetSectionId}
          defaultValue={DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES}
          min={NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES_RANGE.min}
          max={NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES_RANGE.max}
          step={NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES_RANGE.step}
          unit={t('components.settings.nativeChat.idleCompactionUnitMin', 'min')}
          defaultNoteValue={String(DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES)}
          label={entries.idleCompactionMinIntervalMinutes.title}
          description={entries.idleCompactionMinIntervalMinutes.description ?? ''}
          inputLabel={t(
            'components.settings.nativeChat.idleCompactionMinIntervalMinutesInputLabel',
            'Minimum interval between compactions in minutes'
          )}
          decreaseLabel={t(
            'components.settings.nativeChat.idleCompactionMinIntervalMinutesDecrease',
            'Decrease minimum interval by 5 minutes'
          )}
          increaseLabel={t(
            'components.settings.nativeChat.idleCompactionMinIntervalMinutesIncrease',
            'Increase minimum interval by 5 minutes'
          )}
          errorMessage={t(
            'components.settings.nativeChat.idleCompactionMinIntervalMinutesError',
            'Enter a number between 1 and 1440.'
          )}
        />
        <IdleCompactionSettingRow
          {...shared}
          settingKey="nativeChatThresholdCompactionDelayMinutes"
          id={entries.idleCompactionThresholdDelayMinutes.targetSectionId}
          defaultValue={DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES}
          min={NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES_RANGE.min}
          max={NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES_RANGE.max}
          step={NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES_RANGE.step}
          unit={t('components.settings.nativeChat.idleCompactionUnitMin', 'min')}
          defaultNoteValue={String(DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES)}
          label={entries.idleCompactionThresholdDelayMinutes.title}
          description={entries.idleCompactionThresholdDelayMinutes.description ?? ''}
          inputLabel={t(
            'components.settings.nativeChat.idleCompactionThresholdDelayMinutesInputLabel',
            'Threshold fallback delay in minutes'
          )}
          decreaseLabel={t(
            'components.settings.nativeChat.idleCompactionThresholdDelayMinutesDecrease',
            'Decrease threshold fallback delay by 1 minute'
          )}
          increaseLabel={t(
            'components.settings.nativeChat.idleCompactionThresholdDelayMinutesIncrease',
            'Increase threshold fallback delay by 1 minute'
          )}
          errorMessage={t(
            'components.settings.nativeChat.idleCompactionThresholdDelayMinutesError',
            'Enter a number between 0 and 60.'
          )}
        />
      </SettingsGroupNestedRows>
    </>
  )
}
