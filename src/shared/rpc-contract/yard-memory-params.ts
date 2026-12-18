// yardMemory.*: the shared project memory's master copy on the orchestrating host, served to
// paired executing hosts. The key is the project's memory key (see project-memory-key.ts).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isSafeMemoryFileName, isSafeMemoryKey } from '../project/project-memory-key'

const MEMORY_CONTENT_MAX = 1_000_000

const MemoryKeyParam = lazyZodSchema(() =>
  z.string().trim().min(1).max(512).refine(isSafeMemoryKey, {
    message: 'Not a memory key: git:<host>/<path>, manual:<name> or local:<projectId>.'
  })
)

const MemoryFileParam = lazyZodSchema(() =>
  z.string().trim().min(1).max(255).refine(isSafeMemoryFileName, {
    message: 'Not a memory file name: one [A-Za-z0-9._-] segment, no path separators.'
  })
)

export const YardMemoryReadParams = lazyZodSchema(() => z.object({ key: MemoryKeyParam }).strict())

export type YardMemoryReadResult = {
  content: string | null
}

export const YardMemoryWriteFactParams = lazyZodSchema(() =>
  z
    .object({
      key: MemoryKeyParam,
      file: MemoryFileParam,
      content: z.string().max(MEMORY_CONTENT_MAX)
    })
    .strict()
)

export const YardMemoryWriteIndexParams = lazyZodSchema(() =>
  z.object({ key: MemoryKeyParam, content: z.string().max(MEMORY_CONTENT_MAX) }).strict()
)

export const YardMemoryMigrateKeyParams = lazyZodSchema(() =>
  z
    .object({ fromKey: MemoryKeyParam, toKey: MemoryKeyParam })
    .strict()
    .refine((params) => params.fromKey !== params.toKey, {
      message: 'fromKey and toKey must differ.'
    })
)

export type YardMemoryKeyMigrationResult = {
  status: 'moved' | 'merged' | 'no-source'
  conflicts: string[]
  backupFolder?: string
}
