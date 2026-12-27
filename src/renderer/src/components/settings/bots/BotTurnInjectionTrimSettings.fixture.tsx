import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { BotTurnInjectionTrimSettings } from './BotTurnInjectionTrimSettings'

const render = (settings: GlobalSettings): React.JSX.Element => (
  <div className="settings-view-shell w-[784px] px-4 pb-4">
    <BotTurnInjectionTrimSettings settings={settings} updateSettings={() => {}} />
  </div>
)

export const off = defineFixture({
  width: 784,
  store: { settings: getDefaultSettings('/Users/test') },
  render: () => render(getDefaultSettings('/Users/test'))
})

export const on = defineFixture({
  width: 784,
  store: { settings: getDefaultSettings('/Users/test') },
  render: () =>
    render({
      ...getDefaultSettings('/Users/test'),
      botInjectionTrimOtherChats: true,
      botInjectionTrimLiveWork: true,
      botInjectionTrimSoulUpdate: true
    })
})
