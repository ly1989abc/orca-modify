// Moves a project's shared memory between memory keys on this host: whole-folder move when the
// target is new, or a non-destructive merge when both exist (conflicting facts are kept).
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { isSafeMemoryKey } from '../project/project-memory-key'
import { defaultProjectMemoryRoot, projectMemoryFolder } from './memory-fs'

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

type IdentityReplacement = { from: string; to: string }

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

function replaceIdentityTokens(
  line: string,
  replacements: readonly IdentityReplacement[]
): { line: string; changed: boolean } {
  let next = line
  let changed = false
  for (const { from, to } of replacements) {
    if (!from || from === to || !next.includes(from)) {
      continue
    }
    next = next.split(from).join(to)
    changed = true
  }
  return { line: next, changed }
}

/** Updates only the leading `>` metadata block, falling back to exact token replacement. */
function applyIdentityReplacements(
  text: string,
  replacements: readonly IdentityReplacement[]
): string {
  if (replacements.length === 0) {
    return text
  }
  const lines = text.split('\n')
  let headerEnd = 0
  while (headerEnd < lines.length) {
    const trimmed = lines[headerEnd]!.trim()
    if (trimmed === '' || trimmed.startsWith('>')) {
      headerEnd += 1
    } else {
      break
    }
  }
  let replaced = false
  if (headerEnd > 0) {
    for (let index = 0; index < headerEnd; index += 1) {
      const result = replaceIdentityTokens(lines[index]!, replacements)
      if (result.changed) {
        lines[index] = result.line
        replaced = true
      }
    }
  }
  if (replaced) {
    return lines.join('\n')
  }
  return lines.map((line) => replaceIdentityTokens(line, replacements).line).join('\n')
}

function mergeMemoryIndexText(target: string, source: string): string {
  const lines = target.split(/\r?\n/)
  const seen = new Set(lines.map((line) => line.trim()).filter(Boolean))
  const appended: string[] = []
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const key = line.trim()
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    appended.push(line)
  }
  if (appended.length === 0) {
    return target
  }
  const base = target.length === 0 ? '' : target.endsWith('\n') ? target : `${target}\n`
  return `${base}${appended.join('\n')}\n`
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
  const next = applyIdentityReplacements(text, replacements)
  if (next !== text) {
    await writeFile(indexPath, next, 'utf8')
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
      const sourceText = applyIdentityReplacements(
        await readFile(sourcePath, 'utf8'),
        context.replacements
      )
      const targetRaw = await readFile(targetPath, 'utf8')
      const targetText = applyIdentityReplacements(targetRaw, context.replacements)
      const merged = mergeMemoryIndexText(targetText, sourceText)
      if (merged !== targetRaw) {
        await writeFile(targetPath, merged, 'utf8')
      }
      await unlink(sourcePath)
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
  const sourceFolder = projectMemoryFolder(fromKey, memoryRoot)
  const targetFolder = projectMemoryFolder(toKey, memoryRoot)
  if (!(await pathExists(sourceFolder))) {
    await rewriteMemoryIndexIdentity(targetFolder, replacements)
    return { status: 'no-source', conflicts: [] }
  }
  if (!(await pathExists(targetFolder))) {
    await mkdir(dirname(targetFolder), { recursive: true })
    await rename(sourceFolder, targetFolder)
    await rewriteMemoryIndexIdentity(targetFolder, replacements)
    console.info(`[yard-memory] moved ${basename(sourceFolder)} -> ${basename(targetFolder)}`)
    return { status: 'moved', conflicts: [] }
  }
  const targetStat = await stat(targetFolder)
  if (!targetStat.isDirectory()) {
    throw new Error(`Memory target is not a directory: ${targetFolder}`)
  }
  const context: MergeDirectoryContext = { replacements, conflicts: [] }
  await mergeMemoryDirectory(sourceFolder, targetFolder, context)
  await rewriteMemoryIndexIdentity(targetFolder, replacements)
  let backupFolder: string | undefined
  try {
    const backup = await uniqueBackupPath(sourceFolder)
    await rename(sourceFolder, backup)
    backupFolder = backup
    console.info(
      `[yard-memory] merged ${basename(sourceFolder)} into ${basename(targetFolder)}; backup: ${basename(backup)}`
    )
  } catch (error) {
    console.warn(
      `[yard-memory] merged ${basename(sourceFolder)} but could not move it to backup`,
      error
    )
  }
  return {
    status: 'merged',
    conflicts: context.conflicts,
    ...(backupFolder ? { backupFolder } : {})
  }
}
