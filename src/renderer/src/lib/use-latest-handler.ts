import { useCallback, useLayoutEffect, useRef } from 'react'

/** A stable function that calls the latest committed `handler`, so memoized children skip re-rendering when only a closure changed. */
export function useLatestHandler<A extends unknown[], R>(
  handler: (...args: A) => R
): (...args: A) => R {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  return useCallback((...args: A) => latest.current(...args), [])
}

/** The latest committed `value`, for callbacks that read it outside React's render closure. */
export function useLatestValue<T>(value: T): { current: T } {
  const latest = useRef(value)
  useLayoutEffect(() => {
    latest.current = value
  })
  return latest
}
