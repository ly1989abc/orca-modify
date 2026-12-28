import { useLayoutEffect } from 'react'
import { selectAgentPickerCatalog } from './agent-picker-acquisition-selection'

/** Non-selected agents read saved catalogs only; selecting one may start its listing. */
export function useAgentPickerSelectedCatalog(
  key: string,
  open: boolean,
  viewActive: boolean,
  selected: string | undefined
): void {
  useLayoutEffect(() => {
    if (open && viewActive && selected) {
      selectAgentPickerCatalog(key, selected)
    }
  }, [key, open, selected, viewActive])
}
