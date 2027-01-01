import { defineFixture } from '../../../component-fixtures/component-fixture'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { LOCAL_SETTINGS_HOST_SCOPE } from '@/runtime/hosts/selection/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { getChatBehaviorEntriesByKey, getChatBehaviorTitle } from './chat-behavior-search'
import { NativeChatIdleCompactionSetting } from './NativeChatIdleCompactionSetting'
import { useTranslate } from '@/i18n/use-translate'

function IdleCompactionPreview(): React.JSX.Element | null {
  const t = useTranslate()
  const settings = useAppStoreKey('settings')
  const entries = getChatBehaviorEntriesByKey(t)
  return settings ? (
    <SettingsGroup id="chat-behavior-preview" title={getChatBehaviorTitle(t)}>
      <SearchableSetting {...entries.idleCompaction} forceVisible className="max-w-none">
        <NativeChatIdleCompactionSetting
          settings={settings}
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          title={entries.idleCompaction.title}
          description={entries.idleCompaction.description}
        />
      </SearchableSetting>
    </SettingsGroup>
  ) : null
}

const withSettings = (settings: Partial<GlobalSettings>) => ({
  settings: { ...getDefaultSettings('/home/fixture'), ...settings }
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForTexts(...texts: string[]): Promise<void> {
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    if (texts.every((text) => document.body.textContent?.includes(text))) {
      return
    }
    await wait(50)
  }
  throw new Error(`Missing text: ${texts.join(', ')}`)
}

async function typeMinContextZero(frame: HTMLElement): Promise<void> {
  const input = frame.querySelectorAll<HTMLInputElement>('input[type="number"]')[1]
  if (!input) {
    throw new Error('Missing minimum context input')
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, '0')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await wait(100)
}

export const defaultState = defineFixture({
  width: 720,
  store: withSettings({ uiLanguage: 'en' }),
  render: () => <IdleCompactionPreview />,
  interact: () => waitForTexts('Compact idle Claude chats', 'Idle fallback threshold')
})

export const validation = defineFixture({
  width: 720,
  store: withSettings({ uiLanguage: 'en', nativeChatIdleCompactionFallbackMinutes: 0 }),
  render: () => <IdleCompactionPreview />,
  interact: async (frame) => {
    await waitForTexts('Compact idle Claude chats', 'Idle fallback threshold')
    await typeMinContextZero(frame)
  }
})

export const disabled = defineFixture({
  width: 720,
  store: withSettings({ uiLanguage: 'en', nativeChatIdleCompaction: false }),
  render: () => <IdleCompactionPreview />,
  interact: () => waitForTexts('Compact idle Claude chats', 'Idle compaction is off')
})

export const defaultZh = defineFixture({
  width: 720,
  store: withSettings({ uiLanguage: 'zh' }),
  render: () => <IdleCompactionPreview />,
  interact: () => waitForTexts('压缩闲置 Claude 聊天的上下文', '空闲回退阈值')
})

export const validationZh = defineFixture({
  width: 720,
  store: withSettings({
    uiLanguage: 'zh',
    nativeChatIdleCompactionFallbackMinutes: 0
  }),
  render: () => <IdleCompactionPreview />,
  interact: async (frame) => {
    await waitForTexts('压缩闲置 Claude 聊天的上下文', '空闲回退阈值')
    await typeMinContextZero(frame)
  }
})

export const disabledZh = defineFixture({
  width: 720,
  store: withSettings({ uiLanguage: 'zh', nativeChatIdleCompaction: false }),
  render: () => <IdleCompactionPreview />,
  interact: () => waitForTexts('压缩闲置 Claude 聊天的上下文', '空闲压缩已关闭')
})
