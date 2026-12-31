// Async fs helpers for the Claude project config seed; the main thread never waits on sync I/O.
import { createHash, randomUUID } from 'node:crypto'
import {
  lstat,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { dirname } from 'node:path'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { ensureDirectory } from '../../filesystem/ensure-directory'

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

export async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

export async function readJsonOrNull(path: string): Promise<unknown> {
  const text = await readTextOrNull(path)
  if (text === null) {
    return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function contentHash(path: string): Promise<string> {
  const text = await readTextOrNull(path)
  return text === null ? 'absent' : createHash('sha256').update(text).digest('hex')
}

export async function listingHash(dir: string | undefined): Promise<string> {
  if (!dir) {
    return 'none'
  }
  try {
    const names = (await readdir(dir)).sort()
    return createHash('sha256').update(names.join('\n')).digest('hex')
  } catch {
    return 'absent'
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export type ManagedEntryRemoval = 'removed' | 'absent' | 'not-managed' | 'failed'

/** Unlinks a managed link or file only; a real directory may hold user files, so it is left alone. */
export async function removeManagedEntry(path: string): Promise<ManagedEntryRemoval> {
  try {
    const info = await lstat(path)
    if (!info.isSymbolicLink() && !info.isFile()) {
      return 'not-managed'
    }
    await unlink(path)
    return 'removed'
  } catch (error) {
    return isDefinitiveAbsence(error) ? 'absent' : 'failed'
  }
}

export async function writeFileAtomically(targetPath: string, contents: string): Promise<void> {
  await ensureDirectory(dirname(targetPath), { mode: 0o700 })
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmpPath, contents, 'utf8')
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(tmpPath, targetPath)
        return
      } catch (error) {
        const code =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          typeof error.code === 'string'
            ? error.code
            : ''
        if (attempt >= 4 || !RETRYABLE_RENAME_CODES.has(code)) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)))
      }
    }
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

export async function linkDirectory(
  source: string,
  target: string,
  platform: NodeJS.Platform
): Promise<'linked' | 'unchanged' | 'absent' | 'user-owned'> {
  let canonical: string
  try {
    canonical = await realpath(source)
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return 'absent'
    }
    throw error
  }
  let entry: Awaited<ReturnType<typeof lstat>> | undefined
  try {
    entry = await lstat(target)
  } catch (error) {
    if (!isDefinitiveAbsence(error)) {
      throw error
    }
  }
  if (entry?.isSymbolicLink()) {
    try {
      if ((await realpath(target)) === canonical) {
        return 'unchanged'
      }
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
    }
    await unlink(target)
  } else if (entry) {
    if (!entry.isDirectory() || (await readdir(target)).length > 0) {
      return 'user-owned'
    }
    await rmdir(target)
  }
  await ensureDirectory(dirname(target))
  await symlink(source, target, platform === 'win32' ? 'junction' : 'dir')
  return 'linked'
}
