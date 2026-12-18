// Shared project memory's storage rules and file IO, importable from both the main process and
// the CLI (the CLI project must not pull src/main into its program).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isSafeMemoryKey } from '../project/project-memory-key'

/** Default root of shared project memory: ~/.yard/memory, short enough to type and outside every repo. */
export function defaultProjectMemoryRoot(): string {
  return process.env.YARD_MEMORY_ROOT || join(homedir(), '.yard', 'memory')
}

function memoryFolderEscape(character: string): string {
  return `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
}

/**
 * <memoryRoot>/<key>: a project's shared memory, keyed by git remote identity. The key becomes
 * one folder name — every character outside `[A-Za-z0-9._-]` is percent-encoded (`:` → `%3A`,
 * `/` → `%2F`) — so a key can never fan out into nested folders or escape the root.
 */
export function projectMemoryFolder(
  memoryKey: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): string {
  return join(memoryRoot, memoryKey.replace(/[^A-Za-z0-9._-]/g, memoryFolderEscape))
}

/**
 * Older builds split the key at `:` (and nested `/` path levels) under the memory root, e.g.
 * `git:github.com/Org/Repo` → `<root>/git/github.com/Org/Repo`. Read-compatible and migrated by
 * `migrateYardMemoryKey`.
 */
export function legacyProjectMemoryFolder(
  memoryKey: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): string | null {
  if (!memoryKey.includes(':') || !isSafeMemoryKey(memoryKey)) {
    return null
  }
  return join(memoryRoot, ...memoryKey.split(':').flatMap((segment) => segment.split('/')))
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error
    ? error.code === 'ENOENT'
    : false
}

/** The index a project's chats read: <memoryRoot>/<key>/MEMORY.md, null when there is none yet. */
export async function readYardMemoryIndex(
  key: string,
  memoryRoot: string = defaultProjectMemoryRoot()
): Promise<string | null> {
  try {
    return await readFile(join(projectMemoryFolder(key, memoryRoot), 'MEMORY.md'), 'utf8')
  } catch (error) {
    if (!isMissingFileError(error)) {
      throw error
    }
  }
  // Older builds split the key's `:` into folder levels; an index there still reads.
  const legacyFolder = legacyProjectMemoryFolder(key, memoryRoot)
  if (legacyFolder) {
    try {
      return await readFile(join(legacyFolder, 'MEMORY.md'), 'utf8')
    } catch (error) {
      if (!isMissingFileError(error)) {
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
