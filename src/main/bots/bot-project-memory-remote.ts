// One project's shared-memory index read from its memoryHost: the orchestrating server the
// memoryHost setting names, over the saved-pairing channel every other remote call already uses.
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import type { YardMemoryKeyMigrationResult } from '../../shared/rpc-contract/yard-memory-params'

const MEMORY_HOST_TIMEOUT_MS = 5_000
const MEMORY_HOST_MIGRATION_TIMEOUT_MS = 30_000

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
  const result: unknown = response.result
  const content =
    typeof result === 'object' && result !== null && 'content' in result
      ? result.content
      : undefined
  return typeof content === 'string' ? content : null
}

/**
 * Moves one project's shared memory on the orchestrating host's master copy. Rejects when the
 * host cannot be reached, refuses the migration, or answers with an unusable result.
 */
export async function migrateProjectMemoryKeyOnHost(
  memoryHost: string,
  fromKey: string,
  toKey: string
): Promise<YardMemoryKeyMigrationResult> {
  if (!memoryHost) {
    throw new Error('memoryHost is required for a remote memory key migration')
  }
  const response = await callRuntimeEnvironment(
    getCanonicalUserDataPath(),
    memoryHost,
    'yardMemory.migrateKey',
    { fromKey, toKey },
    MEMORY_HOST_MIGRATION_TIMEOUT_MS
  )
  if (!response.ok) {
    throw new Error(`yardMemory.migrateKey on ${memoryHost} failed: ${response.error.message}`)
  }
  const result: unknown = response.result
  if (typeof result !== 'object' || result === null) {
    throw new Error(`yardMemory.migrateKey on ${memoryHost} returned an invalid result`)
  }
  const status = 'status' in result ? result.status : undefined
  const conflicts = 'conflicts' in result ? result.conflicts : undefined
  if (
    (status !== 'moved' && status !== 'merged' && status !== 'no-source') ||
    !Array.isArray(conflicts)
  ) {
    throw new Error(`yardMemory.migrateKey on ${memoryHost} returned an invalid result`)
  }
  const backupFolder =
    'backupFolder' in result && typeof result.backupFolder === 'string'
      ? result.backupFolder
      : undefined
  return {
    status,
    conflicts: conflicts.filter((entry): entry is string => typeof entry === 'string'),
    ...(backupFolder ? { backupFolder } : {})
  }
}
