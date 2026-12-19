import { FolderOpen, Settings } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { FileExplorerSourceTab } from '@/lib/workspace/explorer/file-explorer-source'

export function FileExplorerSourceTabs({
  tabs,
  selected,
  onSelect
}: {
  tabs: readonly FileExplorerSourceTab[]
  selected: FileExplorerSourceTab
  onSelect: (tab: FileExplorerSourceTab) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="tablist"
      aria-label={t('fileExplorer.source.label', 'Explorer source')}
      data-file-explorer-source-tabs=""
      className="flex shrink-0 items-stretch gap-0.5 border-b border-border px-1.5"
    >
      {tabs.map((tab) => {
        const active = selected === tab
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(tab)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 border-b-2 px-2 text-xs transition-colors',
              active
                ? 'border-foreground font-medium text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            {tab === 'workspace' ? (
              <FolderOpen className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <Settings className="size-3.5 shrink-0" aria-hidden />
            )}
            {tab === 'workspace'
              ? t('fileExplorer.source.workspace', 'Workspace')
              : t('fileExplorer.source.botConfig', 'Bot config')}
          </button>
        )
      })}
    </div>
  )
}
