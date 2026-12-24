export { BUN_AOT_RUNTIME_AUTO_DOWNLOAD_ENABLED } from '../../shared/runtime/desktop-bun-aot-runtime'

export function createStallTimer(
  timeoutMs: number,
  onStall: () => void
): { arm: () => void; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  return {
    arm: () => {
      clear()
      timer = setTimeout(onStall, timeoutMs)
    },
    clear
  }
}
