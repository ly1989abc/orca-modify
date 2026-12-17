// One project's shared-memory index read from its memoryHost: the orchestrating server the
// memoryHost setting names, over the saved-pairing channel every other remote call already uses.
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import type { YardMemoryReadResult } from '../../shared/rpc-contract/yard-memory-params'

const MEMORY_HOST_TIMEOUT_MS = 5_000

/**
 * The project's index from the orchestrating host's master copy. Null when no memoryHost is set
 * (this host is the orchestrator); rejects when the host cannot be reached or refuses the read.
 */
export async function readProjectMemoryIndexFromHost(
  memoryHost: string | null | undefined,
  key: string
): Promise<string | null> {
  if (!memoryHost) {
    return null
  }
  const response = await callRuntimeEnvironment(
    getCanonicalUserDataPath(),
    memoryHost,
    'yardMemory.read',
    { key },
    MEMORY_HOST_TIMEOUT_MS
  )
  if (!response.ok) {
    throw new Error(`yardMemory.read on ${memoryHost} failed: ${response.error.message}`)
  }
  const content = (response.result as YardMemoryReadResult | null)?.content
  return typeof content === 'string' ? content : null
}
