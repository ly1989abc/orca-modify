// One direct creation at a time per host, so quota checks, creation and ledger writes stay atomic.
const directCreateTails = new WeakMap<object, Promise<void>>()

export function serializeDirectCreate<T>(runtime: object, operation: () => Promise<T>): Promise<T> {
  const previous = directCreateTails.get(runtime) ?? Promise.resolve()
  const current = previous.then(operation)
  directCreateTails.set(
    runtime,
    current.then(
      () => undefined,
      () => undefined
    )
  )
  return current
}
