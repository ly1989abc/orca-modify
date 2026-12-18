// The TL that created a bot directly, under its name; absent for bots the owner created.
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'

export function BotCreatedByLine({
  bot,
  className = 'truncate text-xs leading-4 text-muted-foreground'
}: {
  bot: Pick<Bot, 'createdBy'>
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const by = bot.createdBy
  if (!by) {
    return null
  }
  return (
    <div className={className} title={`${by.name} · ${by.role}`}>
      {t('bots.createdBy.line', '由 {{name}} 创建', { name: by.name })}
    </div>
  )
}
