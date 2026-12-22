import { useEffect, useRef } from 'react'
import { BotItemNavRow } from './BotItemStepper'

/** No item to show yet (reading, or the read failed): the arrows still sit at the bottom, and it holds
 *  focus a removed control (Retry) dropped. */
export function BotItemUnread({
  takeFocus,
  failed,
  deleted,
  nav,
  children
}: {
  takeFocus?: () => boolean
  failed: boolean
  deleted: boolean
  nav?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const pane = useRef<HTMLDivElement | null>(null)
  useEffect(
    () => void (takeFocus?.() && pane.current?.focus({ preventScroll: true })),
    [takeFocus, failed, deleted]
  )
  return (
    <div
      ref={pane}
      tabIndex={-1}
      data-bot-item-focus-home=""
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      {children}
      {nav ? <BotItemNavRow nav={nav} /> : null}
    </div>
  )
}
