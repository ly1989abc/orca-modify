// Moves a project's shared memory between memory keys on this host: whole-folder move when the
// target is new, or a non-destructive merge when both exist (conflicting facts are kept).
import { mkdir, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative } from 'node:path'
import { isSafeMemoryKey } from '../project/project-memory-key'
import {
  defaultProjectMemoryRoot,
  legacyProjectMemoryFolder,
  projectMemoryFolder
} from './memory-fs'
import {
  applyIdentityReplacements,
  mergeMemoryIndexText,
  warnSkippedBodyMentions,
  type IdentityReplacement
} from './memory-key-migration-replacements'

export type YardMemoryKeyMigrationResult = {
  status: 'moved' | 'merged' | 'no-source'
  /** Fact files that collided with the target and were kept under a migrated name. */
  conflicts: string[]
  /** Where the old key folder was moved when the target already existed. */
  backupFolder?: string
}

export type YardMemoryKeyMigrationOptions = {
  fromProjectId?: string
  toProjectId?: string
}

type ResolvedMemoryFolder = {
  folder: string
  layout: 'encoded' | 'legacy'
}

function projectIdFromGitMemoryKey(key: string): string | null {
  if (!key.startsWith('git:')) {
    return null
  }
  const parts = key.slice(4).split('/')
  if (parts.length === 2) {
    return `github:${parts[0]}/${parts[1]}`
  }
  if (parts.length !== 3) {
    return null
  }
  const [host, owner, repo] = parts
  if (!host || !owner || !repo) {
    return null
  }
  const normalizedHost = host.toLowerCase().replace(/:\d+$/, '')
  const isGitHubHost =
    normalizedHost === 'github.com' ||
    normalizedHost.startsWith('github.') ||
    normalizedHost.startsWith('github-') ||
    normalizedHost.startsWith('ghe.') ||
    normalizedHost.startsWith('ghe-')
  if (!isGitHubHost) {
    return null
  }
  return normalizedHost === 'github.com'
    ? `github:${owner}/${repo}`
    : `github:${host}/${owner}/${repo}`
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return false
    }
    throw error
  }
}

async function resolveExistingFolder(
  key: string,
  memoryRoot: string
): Promise<ResolvedMemoryFolder | null> {
  const encoded = projectMemoryFolder(key, memoryRoot)
  if (await pathExists(encoded)) {
    return { folder: encoded, layout: 'encoded' }
  }
  const legacy = legacyProjectMemoryFolder(key, memoryRoot)
  if (legacy && (await pathExists(legacy))) {
    return { folder: legacy, layout: 'legacy' }
  }
  return null
}

async function pruneEmptyLegacyAncestors(startDir: string, memoryRoot: string): Promise<void> {
  let current = startDir
  while (current !== memoryRoot) {
    const relativePath = relative(memoryRoot, current)
    if (!relativePath || relativePath.startsWith('..') || relativePath === '.') {
      return
    }
    try {
      await rmdir(current)
    } catch {
      return
    }
    const parent = dirname(current)
    if (parent === current) {
      return
    }
    current = parent
  }
}

/** Moves a legacy split-path target folder to the canonical encoded name when needed. */
async function canonicalizeTargetFolder(targetKey: string, memoryRoot: string): Promise<string> {
  const encoded = projectMemoryFolder(targetKey, memoryRoot)
  if (!(await pathExists(encoded))) {
    const legacy = legacyProjectMemoryFolder(targetKey, memoryRoot)
    if (legacy && (await pathExists(legacy))) {
      await mkdir(dirname(encoded), { recursive: true })
      await rename(legacy, encoded)
      await pruneEmptyLegacyAncestors(dirname(legacy), memoryRoot)
      console.info(
        `[yard-memory] canonicalized legacy key folder ${basename(legacy)} -> ${basename(encoded)}`
      )
    }
  }
  return encoded
}

async function rewriteMemoryIndexIdentity(
  folder: string,
  replacements: readonly IdentityReplacement[]
): Promise<void> {
  const indexPath = join(folder, 'MEMORY.md')
  let text: string
  try {
    text = await readFile(indexPath, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return
    }
    throw error
  }
  const result = applyIdentityReplacements(text, replacements)
  warnSkippedBodyMentions(result.skippedBodyMentions, indexPath)
  if (result.changed) {
    await writeFile(indexPath, result.text, 'utf8')
  }
}

async function uniqueConflictName(directory: string, fileName: string): Promise<string> {
  const extension = extname(fileName)
  const stem = extension ? fileName.slice(0, -extension.length) : fileName
  let candidate = `${stem}.migrated${extension}`
  let counter = 2
  while (await pathExists(join(directory, candidate))) {
    candidate = `${stem}.migrated-${counter}${extension}`
    counter += 1
  }
  return candidate
}

type MergeDirectoryContext = {
  replacements: readonly IdentityReplacement[]
  conflicts: string[]
}

async function mergeMemoryIndexFile(
  sourcePath: string,
  targetPath: string,
  replacements: readonly IdentityReplacement[]
): Promise<void> {
  const sourceResult = applyIdentityReplacements(await readFile(sourcePath, 'utf8'), replacements)
  warnSkippedBodyMentions(sourceResult.skippedBodyMentions, sourcePath)
  const targetRaw = await readFile(targetPath, 'utf8')
  const targetResult = applyIdentityReplacements(targetRaw, replacements)
  warnSkippedBodyMentions(targetResult.skippedBodyMentions, targetPath)
  const merged = mergeMemoryIndexText(targetResult.text, sourceResult.text)
  if (merged !== targetRaw) {
    await writeFile(targetPath, merged, 'utf8')
  }
  await unlink(sourcePath)
}

async function mergeMemoryDirectory(
  sourceDir: string,
  targetDir: string,
  context: MergeDirectoryContext
): Promise<void> {
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const sourcePath = join(sourceDir, entry.name)
    const targetPath = join(targetDir, entry.name)
    if (entry.isDirectory()) {
      await mkdir(targetPath, { recursive: true })
      await mergeMemoryDirectory(sourcePath, targetPath, context)
      continue
    }
    if (!(await pathExists(targetPath))) {
      await rename(sourcePath, targetPath)
      continue
    }
    if (entry.name === 'MEMORY.md') {
      await mergeMemoryIndexFile(sourcePath, targetPath, context.replacements)
      continue
    }
    const conflictName = await uniqueConflictName(targetDir, entry.name)
    await rename(sourcePath, join(targetDir, conflictName))
    context.conflicts.push(conflictName)
    console.warn(`[yard-memory] kept conflicting fact file as ${conflictName}`)
  }
}

async function uniqueBackupPath(sourceFolder: string): Promise<string> {
  let candidate = `${sourceFolder}.migrated-backup`
  let counter = 2
  while (await pathExists(candidate)) {
    candidate = `${sourceFolder}.migrated-backup-${counter}`
    counter += 1
  }
  return candidate
}

/**
 * Moves or merges one project's shared memory to another key on this host's memory root.
 * Never overwrites existing target files: colliding fact files are kept under a `.migrated` name,
 * and a pre-existing target merges the old index lines and leaves the old folder as a backup.
 * Legacy split-path folders are resolved as migration sources/targets and moved to encoded keys.
 */
export async function migrateYardMemoryKey(
  fromKey: string,
  toKey: string,
  memoryRoot: string = defaultProjectMemoryRoot(),
  options: YardMemoryKeyMigrationOptions = {}
): Promise<YardMemoryKeyMigrationResult> {
  if (!isSafeMemoryKey(fromKey)) {
    throw new Error('Not a memory key: git:<host>/<path>, manual:<name> or local:<projectId>.')
  }
  if (!isSafeMemoryKey(toKey)) {
    throw new Error('Not a memory key: git:<host>/<path>, manual:<name> or local:<projectId>.')
  }
  if (fromKey === toKey) {
    throw new Error('Memory keys must differ.')
  }
  const replacements: IdentityReplacement[] = [{ from: fromKey, to: toKey }]
  const fromProjectId = options.fromProjectId ?? projectIdFromGitMemoryKey(fromKey)
  const toProjectId = options.toProjectId ?? projectIdFromGitMemoryKey(toKey)
  if (fromProjectId && toProjectId && fromProjectId !== toProjectId) {
    replacements.push({ from: fromProjectId, to: toProjectId })
  }
  const targetFolder = await canonicalizeTargetFolder(toKey, memoryRoot)
  const source = await resolveExistingFolder(fromKey, memoryRoot)
  if (!source) {
    await rewriteMemoryIndexIdentity(targetFolder, replacements)
    return { status: 'no-source', conflicts: [] }
  }
  if (!(await pathExists(targetFolder))) {
    await mkdir(dirname(targetFolder), { recursive: true })
    await rename(source.folder, targetFolder)
    if (source.layout === 'legacy') {
      await pruneEmptyLegacyAncestors(dirname(source.folder), memoryRoot)
    }
    await rewriteMemoryIndexIdentity(targetFolder, replacements)
    console.info(`[yard-memory] moved ${basename(source.folder)} -> ${basename(targetFolder)}`)
    return { status: 'moved', conflicts: [] }
  }
  const targetStat = await stat(targetFolder)
  if (!targetStat.isDirectory()) {
    throw new Error(`Memory target is not a directory: ${targetFolder}`)
  }
  const context: MergeDirectoryContext = { replacements, conflicts: [] }
  await mergeMemoryDirectory(source.folder, targetFolder, context)
  let backupFolder: string | undefined
  try {
    const backup = await uniqueBackupPath(source.folder)
    await rename(source.folder, backup)
    backupFolder = backup
    console.info(
      `[yard-memory] merged ${basename(source.folder)} into ${basename(targetFolder)}; backup: ${basename(backup)}`
    )
  } catch (error) {
    console.warn(
      `[yard-memory] merged ${basename(source.folder)} but could not move it to backup`,
      error
    )
  }
  return {
    status: 'merged',
    conflicts: context.conflicts,
    ...(backupFolder ? { backupFolder } : {})
  }
}
