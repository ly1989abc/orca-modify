// The shared project memory's file IO: one key's folder under the memory root, its index, and its
// fact files. Serves the yardMemory RPC methods (the orchestrator's master copy) and the CLI's
// local writes with the same paths and the same traversal-safe keys.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultProjectMemoryRoot, projectMemoryFolder } from './bot-project-memory'

/** The index a project's chats read: <memoryRoot>/<key>/MEMORY.md, null when there is none yet. */
export async function readYardMemoryIndex(
  key: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): Promise<string | null> {
  try {
    return await readFile(join(projectMemoryFolder(key, memoryRoot), 'MEMORY.md'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
  // Older builds split the key's `:` into folder levels; an index there still reads.
  if (key.includes(':')) {
    try {
      return await readFile(join(memoryRoot, ...key.split(':'), 'MEMORY.md'), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
  }
  return null
}

/** Writes one fact file of a project's shared memory, creating the key's folder as needed. */
export async function writeYardMemoryFact(
  key: string,
  file: string,
  content: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): Promise<void> {
  const folder = projectMemoryFolder(key, memoryRoot)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, file), content, 'utf8')
}

/** Writes a project's shared-memory index (MEMORY.md), creating the key's folder as needed. */
export async function writeYardMemoryIndex(
  key: string,
  content: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): Promise<void> {
  await writeYardMemoryFact(key, 'MEMORY.md', content, memoryRoot)
}
