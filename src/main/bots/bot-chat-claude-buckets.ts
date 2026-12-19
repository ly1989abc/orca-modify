// Claude Code project bucket lookup: encoded cwd names with Windows case and Unicode folding.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  encodeClaudeProjectPath,
  encodeClaudeProjectPaths,
  isClaudeProjectOwnBucketName
} from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { normalizeRuntimePathForLocalPlatform } from '../../shared/file-access/cross-platform-path'
import type { ClaudeBucketRef } from './bot-chat-workspace-migration-types'

export function comparableDir(path: string): string {
  const normalized = normalizeRuntimePathForLocalPlatform(path, process.platform)
  return process.platform === 'linux' ? normalized : normalized.toLowerCase()
}

export function sameDir(left: string, right: string): boolean {
  return comparableDir(left) === comparableDir(right)
}

function foldBucketName(name: string): string {
  return process.platform === 'linux' ? name.normalize('NFC') : name.normalize('NFC').toLowerCase()
}

function bucketNameMatches(name: string, cwdPath: string): boolean {
  const nameFolded = foldBucketName(name)
  return encodeClaudeProjectPaths(cwdPath).some((encoded) => {
    const encodedFolded = foldBucketName(encoded)
    return nameFolded === encodedFolded || isClaudeProjectOwnBucketName(nameFolded, encodedFolded)
  })
}

/** Existing Claude project buckets for candidate cwds, cached per projects directory for one run. */
export class ClaudeProjectBuckets {
  private readonly entriesCache = new Map<string, Promise<string[]>>()

  constructor(private readonly projectsDirs: readonly string[]) {}

  private entries(projectsDir: string): Promise<string[]> {
    let cached = this.entriesCache.get(projectsDir)
    if (!cached) {
      cached = readdir(projectsDir, { withFileTypes: true }).then(
        (entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
        (error: unknown) => {
          if (isDefinitiveAbsence(error)) {
            return []
          }
          throw error
        }
      )
      this.entriesCache.set(projectsDir, cached)
    }
    return cached
  }

  async sourceBuckets(cwdPaths: readonly string[]): Promise<ClaudeBucketRef[]> {
    const buckets: ClaudeBucketRef[] = []
    const seen = new Set<string>()
    for (const projectsDir of this.projectsDirs) {
      for (const bucketName of await this.entries(projectsDir)) {
        if (!cwdPaths.some((cwdPath) => bucketNameMatches(bucketName, cwdPath))) {
          continue
        }
        const bucketDir = join(projectsDir, bucketName)
        const key = comparableDir(bucketDir)
        if (seen.has(key)) {
          continue
        }
        seen.add(key)
        buckets.push({ projectsDir, bucketName, bucketDir })
      }
    }
    return buckets
  }

  async targetBucket(projectsDir: string, targetPath: string): Promise<ClaudeBucketRef> {
    const names = await this.entries(projectsDir)
    const existing = names.find((name) => bucketNameMatches(name, targetPath))
    if (existing) {
      return { projectsDir, bucketName: existing, bucketDir: join(projectsDir, existing) }
    }
    const bucketName =
      encodeClaudeProjectPaths(targetPath)[0] ?? encodeClaudeProjectPath(targetPath)
    return { projectsDir, bucketName, bucketDir: join(projectsDir, bucketName) }
  }

  /** Target buckets that already exist across the projects directories. */
  async existingTargetBuckets(targetPath: string): Promise<ClaudeBucketRef[]> {
    const buckets: ClaudeBucketRef[] = []
    for (const projectsDir of this.projectsDirs) {
      const existing = (await this.entries(projectsDir)).find((name) =>
        bucketNameMatches(name, targetPath)
      )
      if (existing) {
        buckets.push({
          projectsDir,
          bucketName: existing,
          bucketDir: join(projectsDir, existing)
        })
      }
    }
    return buckets
  }

  /** The bucket path Claude would use for `cwdPath` in `projectsDir`, whether or not it exists. */
  encodedBucketDir(projectsDir: string, cwdPath: string): string {
    return join(
      projectsDir,
      encodeClaudeProjectPaths(cwdPath)[0] ?? encodeClaudeProjectPath(cwdPath)
    )
  }
}
