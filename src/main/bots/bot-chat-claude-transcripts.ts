// Moves one Claude Code session's transcript bucket files from a bot home to the bot's workspace
// without ever overwriting a target file or folder.
import type { Dirent } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { comparableDir, sameDir, type ClaudeProjectBuckets } from './bot-chat-claude-buckets'
import {
  errorMessage,
  isDirectoryPath,
  movePath,
  pathPresent,
  removeEmptyDirectory
} from './bot-chat-fs-move'
import type {
  BotChatTranscriptMove,
  ClaudeBucketRef,
  ClaudeSessionMoveResult
} from './bot-chat-workspace-migration-types'

async function walkJsonlRelative(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix ? join(prefix, entry.name) : entry.name
    if (entry.isDirectory()) {
      out.push(...(await walkJsonlRelative(join(dir, entry.name), relative)))
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(relative)
    }
  }
  return out
}

type ItemKind = 'file' | 'dir'
type ItemPlan = {
  kind: ItemKind
  source: string
  target: string
  sourceExists: boolean
  targetExists: boolean
}

type BucketPlan = {
  sourceBucket: ClaudeBucketRef
  targetBucket: ClaudeBucketRef
  items: ItemPlan[]
}

async function inspectTargetOnly(args: {
  catalog: ClaudeProjectBuckets
  sourceCwds: readonly string[]
  targetPath: string
  sessionIds: readonly string[]
  result: ClaudeSessionMoveResult
}): Promise<ClaudeSessionMoveResult> {
  const { catalog, sourceCwds, targetPath, sessionIds, result } = args
  const sourceCwd = sourceCwds[0]
  if (!sourceCwd) {
    return result
  }
  for (const targetBucket of await catalog.existingTargetBuckets(targetPath)) {
    const sourceBucketDir = catalog.encodedBucketDir(targetBucket.projectsDir, sourceCwd)
    if (sameDir(sourceBucketDir, targetBucket.bucketDir)) {
      continue
    }
    for (const sessionId of sessionIds) {
      const jsonlTarget = join(targetBucket.bucketDir, `${sessionId}.jsonl`)
      if (await pathPresent(jsonlTarget)) {
        result.presentAtTargetMoves.push({
          from: join(sourceBucketDir, `${sessionId}.jsonl`),
          to: jsonlTarget
        })
      }
      const dirTarget = join(targetBucket.bucketDir, sessionId)
      if (await pathPresent(dirTarget)) {
        try {
          for (const relative of await walkJsonlRelative(dirTarget)) {
            result.presentAtTargetMoves.push({
              from: join(sourceBucketDir, sessionId, relative),
              to: join(dirTarget, relative)
            })
          }
        } catch (error) {
          result.failures.push({ stage: 'inspect', path: dirTarget, error: errorMessage(error) })
          return result
        }
      }
    }
  }
  return result
}

/**
 * Moves each session's `<sessionId>.jsonl` and `<sessionId>/` from every existing source bucket
 * into the target bucket in the same Claude projects directory. Any conflict aborts all moves.
 */
export async function migrateClaudeSessionTranscripts(args: {
  catalog: ClaudeProjectBuckets
  sourceBuckets: readonly ClaudeBucketRef[]
  /** Home paths the source bucket may have encoded, used when the source bucket is already gone. */
  sourceCwds: readonly string[]
  targetPath: string
  sessionIds: readonly string[]
}): Promise<ClaudeSessionMoveResult> {
  const result: ClaudeSessionMoveResult = {
    movedAny: false,
    movedTranscripts: 0,
    moves: [],
    presentAtTargetMoves: [],
    conflicts: [],
    failures: []
  }
  const plans: BucketPlan[] = []
  const plannedTargets = new Set<string>()
  for (const sourceBucket of args.sourceBuckets) {
    const targetBucket = await args.catalog.targetBucket(sourceBucket.projectsDir, args.targetPath)
    if (sameDir(sourceBucket.bucketDir, targetBucket.bucketDir)) {
      continue
    }
    const items: ItemPlan[] = []
    for (const sessionId of args.sessionIds) {
      for (const item of [
        {
          kind: 'file' as const,
          source: join(sourceBucket.bucketDir, `${sessionId}.jsonl`),
          target: join(targetBucket.bucketDir, `${sessionId}.jsonl`)
        },
        {
          kind: 'dir' as const,
          source: join(sourceBucket.bucketDir, sessionId),
          target: join(targetBucket.bucketDir, sessionId)
        }
      ]) {
        const sourceExists = await pathPresent(item.source)
        const targetExists = await pathPresent(item.target)
        const targetKey = comparableDir(item.target)
        if (sourceExists && (targetExists || plannedTargets.has(targetKey))) {
          result.conflicts.push({ sourcePath: item.source, targetPath: item.target })
          continue
        }
        if (sourceExists) {
          plannedTargets.add(targetKey)
        }
        items.push({ ...item, sourceExists, targetExists })
      }
    }
    plans.push({ sourceBucket, targetBucket, items })
  }
  if (result.conflicts.length > 0) {
    return result
  }
  if (plans.length === 0 && args.sourceBuckets.length === 0) {
    return inspectTargetOnly({
      catalog: args.catalog,
      sourceCwds: args.sourceCwds,
      targetPath: args.targetPath,
      sessionIds: args.sessionIds,
      result
    })
  }

  for (const plan of plans) {
    let movedHere = false
    for (const item of plan.items) {
      if (item.sourceExists && !item.targetExists) {
        if (await pathPresent(item.target)) {
          result.conflicts.push({ sourcePath: item.source, targetPath: item.target })
          return result
        }
        const pairs: BotChatTranscriptMove[] = []
        try {
          if (item.kind === 'file') {
            pairs.push({ from: item.source, to: item.target })
          } else {
            for (const relative of await walkJsonlRelative(item.source)) {
              pairs.push({ from: join(item.source, relative), to: join(item.target, relative) })
            }
          }
          await movePath(item.source, item.target)
        } catch (error) {
          result.failures.push({ stage: 'move', path: item.source, error: errorMessage(error) })
          return result
        }
        result.movedAny = true
        movedHere = true
        result.moves.push(...pairs)
        result.movedTranscripts += pairs.length
      } else if (!item.sourceExists && item.targetExists) {
        if (item.kind === 'file') {
          result.presentAtTargetMoves.push({ from: item.source, to: item.target })
        } else {
          try {
            for (const relative of await walkJsonlRelative(item.target)) {
              result.presentAtTargetMoves.push({
                from: join(item.source, relative),
                to: join(item.target, relative)
              })
            }
          } catch (error) {
            result.failures.push({
              stage: 'inspect',
              path: item.target,
              error: errorMessage(error)
            })
            return result
          }
        }
      }
    }
    if (movedHere) {
      await removeEmptyDirectory(plan.sourceBucket.bucketDir)
    }
  }
  return result
}

/** Single-session migration kept for callers that only know the Orca session id. */
export async function migrateClaudeSessionTranscript(args: {
  catalog: ClaudeProjectBuckets
  sourceBuckets: readonly ClaudeBucketRef[]
  sourceCwds: readonly string[]
  targetPath: string
  sessionId: string
}): Promise<ClaudeSessionMoveResult> {
  return migrateClaudeSessionTranscripts({
    catalog: args.catalog,
    sourceBuckets: args.sourceBuckets,
    sourceCwds: args.sourceCwds,
    targetPath: args.targetPath,
    sessionIds: [args.sessionId]
  })
}

/** Moves files below two memory folders without overwriting any target file or folder. */
export async function mergeMemoryDirectory(
  sourceDir: string,
  targetDir: string
): Promise<{
  movedFiles: number
  conflicts: { sourcePath: string; targetPath: string }[]
  failures: { stage: string; path?: string; error: string }[]
}> {
  const conflicts: { sourcePath: string; targetPath: string }[] = []
  const failures: { stage: string; path?: string; error: string }[] = []
  const outcome = { movedFiles: 0, conflicts, failures }
  const walk = async (from: string, to: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await readdir(from, { withFileTypes: true })
    } catch (error) {
      outcome.failures.push({ stage: 'memory', path: from, error: errorMessage(error) })
      return
    }
    if (entries.length === 0) {
      await removeEmptyDirectory(from)
      return
    }
    for (const entry of entries) {
      const source = join(from, entry.name)
      const target = join(to, entry.name)
      if (entry.isDirectory()) {
        try {
          if (await pathPresent(target)) {
            if (!(await isDirectoryPath(target))) {
              outcome.conflicts.push({ sourcePath: source, targetPath: target })
              continue
            }
          } else {
            await mkdir(target, { recursive: true })
          }
        } catch (error) {
          outcome.failures.push({ stage: 'memory', path: target, error: errorMessage(error) })
          continue
        }
        await walk(source, target)
        continue
      }
      try {
        if (await pathPresent(target)) {
          outcome.conflicts.push({ sourcePath: source, targetPath: target })
          continue
        }
        await movePath(source, target)
        outcome.movedFiles += 1
      } catch (error) {
        outcome.failures.push({ stage: 'memory', path: source, error: errorMessage(error) })
      }
    }
    await removeEmptyDirectory(from)
  }
  await walk(sourceDir, targetDir)
  return outcome
}
