// Bounded retry for transient Feishu/Lark network failures (connect timeouts, resets, refused).
// Reuses the shared transient-network predicate; Lark API refusals (4xx/auth/params) never retry.
import { isRetryableDownloadError } from '../network/transient-download-error'

export const LARK_NETWORK_MAX_RETRIES = 2
export const LARK_NETWORK_RETRY_BASE_MS = 2_000
export const LARK_NETWORK_RETRY_MAX_MS = 5_000

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.()
  })

export const larkNetworkRetryDelayMs = (attempt: number): number =>
  Math.min(LARK_NETWORK_RETRY_MAX_MS, LARK_NETWORK_RETRY_BASE_MS * 2 ** attempt)

/** A failure before Lark answered; named check avoids a cycle with the transport's LarkApiError. */
export function isLarkNetworkFailure(error: unknown): boolean {
  if (error instanceof Error && error.name === 'LarkApiError') {
    return false
  }
  return isRetryableDownloadError(error)
}

export async function retryLarkNetwork<T>(
  work: (attempt: number) => Promise<T>,
  options: {
    maxRetries?: number
    sleep?: (ms: number) => Promise<void>
    signal?: AbortSignal
    onRetry?: (error: unknown, delayMs: number, retry: number) => void
  } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? LARK_NETWORK_MAX_RETRIES
  const sleep = options.sleep ?? defaultSleep
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await work(attempt)
    } catch (error) {
      if (attempt >= maxRetries || options.signal?.aborted || !isLarkNetworkFailure(error)) {
        throw error
      }
      const delayMs = larkNetworkRetryDelayMs(attempt)
      options.onRetry?.(error, delayMs, attempt + 1)
      await sleep(delayMs)
      if (options.signal?.aborted) {
        throw error
      }
    }
  }
}
