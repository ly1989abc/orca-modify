import { afterEach, describe, expect, it, vi } from 'vitest'
import { invalidateMovedAiVaultSessionPaths } from './ai-vault-moved-session-cache'
import {
  getSessionParseCacheEntry,
  invalidateSessionParseCacheEntry,
  resetSessionParseCacheForTests,
  storeSessionParseCacheEntry
} from '../parse-cache/session-parse-cache-store'

const OLD_PATH = '/claude/projects/old-bucket/session-1.jsonl'
const NEW_PATH = '/claude/projects/new-bucket/session-1.jsonl'
const OLD_SUB = '/claude/projects/old-bucket/session-1/subagents/sub.jsonl'
const NEW_SUB = '/claude/projects/new-bucket/session-1/subagents/sub.jsonl'

afterEach(() => {
  resetSessionParseCacheForTests()
})

describe('invalidateMovedAiVaultSessionPaths', () => {
  it('clears parse cache entries for both old and new paths and requests a search reconcile', async () => {
    storeSessionParseCacheEntry(OLD_PATH, {
      mtimeMs: 1,
      sizeBytes: 10,
      platform: 'linux',
      session: null,
      resume: null
    })
    storeSessionParseCacheEntry(NEW_PATH, {
      mtimeMs: 2,
      sizeBytes: 10,
      platform: 'linux',
      session: null,
      resume: null
    })
    const invalidateParseCache = vi.fn((path: string) => invalidateSessionParseCacheEntry(path))
    const invalidateListCache = vi.fn()
    const invalidateMultiHostListCache = vi.fn()
    const invalidateBackgroundCache = vi.fn(async (_paths: string[]) => undefined)
    const reconcileSearch = vi.fn(async () => undefined)

    await invalidateMovedAiVaultSessionPaths(
      [
        { from: OLD_PATH, to: NEW_PATH },
        { from: OLD_SUB, to: NEW_SUB }
      ],
      {
        invalidateParseCache,
        invalidateListCache,
        invalidateMultiHostListCache,
        invalidateBackgroundCache,
        reconcileSearch
      }
    )

    expect(getSessionParseCacheEntry(OLD_PATH)).toBeUndefined()
    expect(getSessionParseCacheEntry(NEW_PATH)).toBeUndefined()
    expect(invalidateParseCache.mock.calls.map(([path]) => path).sort()).toEqual(
      [NEW_PATH, NEW_SUB, OLD_PATH, OLD_SUB].sort()
    )
    expect(invalidateListCache).toHaveBeenCalledTimes(1)
    expect(invalidateMultiHostListCache).toHaveBeenCalledTimes(1)
    expect(invalidateBackgroundCache).toHaveBeenCalledTimes(1)
    expect(invalidateBackgroundCache.mock.calls[0]?.[0].sort()).toEqual(
      [NEW_PATH, NEW_SUB, OLD_PATH, OLD_SUB].sort()
    )
    expect(reconcileSearch).toHaveBeenCalledTimes(1)
  })

  it('invalidates the real hot parse cache by default and continues after cache errors', async () => {
    storeSessionParseCacheEntry(OLD_PATH, {
      mtimeMs: 1,
      sizeBytes: 10,
      platform: 'linux',
      session: null,
      resume: null
    })
    const invalidateBackgroundCache = vi.fn(async () => {
      throw new Error('background down')
    })

    await expect(
      invalidateMovedAiVaultSessionPaths([{ from: OLD_PATH, to: NEW_PATH }], {
        invalidateListCache: () => {
          throw new Error('list down')
        },
        invalidateMultiHostListCache: () => undefined,
        invalidateBackgroundCache,
        reconcileSearch: () => undefined
      })
    ).resolves.toBeUndefined()
    expect(getSessionParseCacheEntry(OLD_PATH)).toBeUndefined()
    expect(invalidateBackgroundCache).toHaveBeenCalledTimes(1)
  })

  it('does nothing for an empty move list', async () => {
    const invalidateListCache = vi.fn()
    await invalidateMovedAiVaultSessionPaths([], {
      invalidateListCache,
      invalidateBackgroundCache: vi.fn(async () => undefined)
    })
    expect(invalidateListCache).not.toHaveBeenCalled()
  })
})
