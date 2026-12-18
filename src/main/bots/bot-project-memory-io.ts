// Re-export of the shared project memory's file IO (shared/yard-memory/memory-fs): kept as the
// main-process entry point so existing imports stay put.
export {
  defaultProjectMemoryRoot,
  projectMemoryFolder,
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../shared/yard-memory/memory-fs'
export {
  migrateYardMemoryKey,
  type YardMemoryKeyMigrationOptions,
  type YardMemoryKeyMigrationResult
} from '../../shared/yard-memory/memory-key-migration'
