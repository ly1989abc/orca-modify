import type React from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { FileExplorerSourceTabs } from './FileExplorerSourceTabs'

const noop = (): void => {}
const settings = { ...getDefaultSettings('/home/fixture'), uiLanguage: 'zh' as const }

function Frame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-8 items-center justify-between border-b border-sidebar-border px-3">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Explorer
        </span>
        <span className="text-2xs text-muted-foreground">··· ＋</span>
      </div>
      {children}
      <div className="px-2 py-2 text-xs text-muted-foreground">src / main / bots</div>
    </div>
  )
}

export const workspaceTab = defineFixture({
  width: 300,
  store: { settings },
  render: () => (
    <Frame>
      <FileExplorerSourceTabs
        tabs={['workspace', 'bot-config']}
        selected="workspace"
        onSelect={noop}
      />
    </Frame>
  )
})

export const botConfigTab = defineFixture({
  width: 300,
  store: { settings },
  render: () => (
    <Frame>
      <FileExplorerSourceTabs
        tabs={['workspace', 'bot-config']}
        selected="bot-config"
        onSelect={noop}
      />
    </Frame>
  )
})

export const botConfigOnly = defineFixture({
  width: 300,
  store: { settings },
  render: () => (
    <Frame>
      <FileExplorerSourceTabs tabs={['bot-config']} selected="bot-config" onSelect={noop} />
    </Frame>
  )
})
