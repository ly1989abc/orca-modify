import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { BotItemChatAutoCloseSetting } from './BotItemChatAutoCloseSetting'

const render = (settings: GlobalSettings): React.JSX.Element => (
  <div className="settings-view-shell w-[784px] px-4 pb-4">
    <BotItemChatAutoCloseSetting settings={settings} updateSettings={() => {}} />
  </div>
)

export const on = defineFixture({
  width: 784,
  store: { settings: getDefaultSettings('/Users/test') },
  render: () => render(getDefaultSettings('/Users/test'))
})

export const off = defineFixture({
  width: 784,
  store: { settings: getDefaultSettings('/Users/test') },
  render: () =>
    render({
      ...getDefaultSettings('/Users/test'),
      botItemChatAutoClose: false
    })
})
