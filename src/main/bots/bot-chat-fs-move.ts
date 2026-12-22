// Filesystem moves for bot chat migration: same-device rename first, verified copy on EXDEV.
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  rmdir,
  symlink
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function pathPresent(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return false
    }
    throw error
  }
}

export async function isDirectoryPath(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return false
    }
    throw error
  }
}

export async function removeEmptyDirectory(path: string): Promise<void> {
  try {
    await rmdir(path)
  } catch {
    // Non-empty or already gone: leave it for the next run.
  }
}

async function copyTree(source: string, target: string): Promise<void> {
  const info = await lstat(source)
  if (info.isSymbolicLink()) {
    await symlink(await readlink(source), target)
    return
  }
  if (info.isDirectory()) {
    await mkdir(target, { recursive: true })
    for (const name of await readdir(source)) {
      await copyTree(join(source, name), join(target, name))
    }
    return
  }
  await copyFile(source, target)
}

async function verifyCopy(source: string, target: string): Promise<void> {
  const sourceInfo = await lstat(source)
  const targetInfo = await lstat(target)
  if (sourceInfo.isSymbolicLink()) {
    if (!targetInfo.isSymbolicLink() || (await readlink(source)) !== (await readlink(target))) {
      throw new Error('copied symlink differs from source')
    }
    return
  }
  if (sourceInfo.isDirectory()) {
    if (!targetInfo.isDirectory()) {
      throw new Error('copied entry is not a directory')
    }
    const sourceNames = (await readdir(source)).sort()
    const targetNames = (await readdir(target)).sort()
    if (
      sourceNames.length !== targetNames.length ||
      sourceNames.some((name, i) => name !== targetNames[i])
    ) {
      throw new Error('copied directory entries differ from source')
    }
    for (const name of sourceNames) {
      await verifyCopy(join(source, name), join(target, name))
    }
    return
  }
  if (!targetInfo.isFile() || sourceInfo.size !== targetInfo.size) {
    throw new Error('copied file size differs from source')
  }
}

/** Rename when on one device; on EXDEV copy to a temp sibling, verify, rename, then remove source. */
export async function movePath(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  try {
    await rename(source, target)
    return
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'EXDEV') {
      throw error
    }
  }
  const temp = `${target}.migrating-${process.pid}-${Date.now().toString(36)}`
  try {
    await copyTree(source, temp)
    await verifyCopy(source, temp)
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  await rm(source, { recursive: true, force: true })
}
