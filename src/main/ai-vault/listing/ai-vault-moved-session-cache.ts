// Bugs moved transcripts leave parse/list caches keyed by the old path and a search index that may
// still hold the old row. Clear only the affected paths and let an active search service reconcile.
import { getRemoteAiVaultSessionDeleteDeps } from '../deletion/ai-vault-remote-delete-registry'
import { invalidateAiVaultSessionListCache } from './cached-session-list'
import { invalidateSessionParseCacheEntry } from '../parse-cache/session-parse-cache-store'
import { invalidateAiVaultBackgroundCache } from '../scan-service/session-scanner-background'
import {
  aiVaultServiceClientActive,
  reconcileSessionSearchInService
} from '../scan-service/session-scanner-service-spawn'

export type MovedAiVaultSessionPath = { from: string; to: string }

export type MovedAiVaultSessionCacheDeps = {
  invalidateParseCache?: (path: string) => void
  invalidateListCache?: () => void
  invalidateMultiHostListCache?: () => void
  invalidateBackgroundCache?: (paths: string[]) => Promise<void>
  reconcileSearch?: () => Promise<void> | void
}

function warn(message: string, error: unknown): void {
  console.warn(`[ai-vault] ${message}:`, error)
}

export async function invalidateMovedAiVaultSessionPaths(
  moves: readonly MovedAiVaultSessionPath[],
  deps: MovedAiVaultSessionCacheDeps = {}
): Promise<void> {
  if (moves.length === 0) {
    return
  }
  const paths = new Set<string>()
  for (const move of moves) {
    paths.add(move.from)
    paths.add(move.to)
  }
  const pathList = [...paths]
  const invalidateParse = deps.invalidateParseCache ?? invalidateSessionParseCacheEntry
  for (const path of pathList) {
    invalidateParse(path)
  }
  const invalidateList = deps.invalidateListCache ?? invalidateAiVaultSessionListCache
  const invalidateMultiHost =
    deps.invalidateMultiHostListCache ??
    (() => getRemoteAiVaultSessionDeleteDeps().invalidateMultiHostListCache?.())
  try {
    invalidateList()
    invalidateMultiHost()
  } catch (error) {
    warn('list cache invalidation failed after transcript move', error)
  }
  try {
    await (deps.invalidateBackgroundCache ?? invalidateAiVaultBackgroundCache)(pathList)
  } catch (error) {
    warn('background cache invalidation failed after transcript move', error)
  }
  try {
    const reconcile =
      deps.reconcileSearch ??
      (() => {
        if (!aiVaultServiceClientActive()) {
          return
        }
        void reconcileSessionSearchInService().catch((error: unknown) =>
          warn('session search reconcile failed after transcript move', error)
        )
      })
    await reconcile()
  } catch (error) {
    warn('session search reconcile failed after transcript move', error)
  }
}
