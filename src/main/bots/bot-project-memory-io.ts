// Re-export of the shared project memory's file IO (shared/yard-memory/memory-fs): kept as the
// main-process entry point so existing imports stay put.
export {
  projectMemoryFolder,
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../shared/yard-memory/memory-fs'
export { migrateYardMemoryKey } from '../../shared/yard-memory/memory-key-migration'
