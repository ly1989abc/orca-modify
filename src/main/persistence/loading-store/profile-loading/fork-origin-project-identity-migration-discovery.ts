import type { Repo } from '../../../../shared/repository/repo-types'
import { isUpstreamLikeRepoIdentity } from './fork-origin-project-identity-migration-identity'
import type { ForkOriginProjectIdentityDiscoveryState } from './fork-origin-project-identity-migration-identity'
import {
  attributedOldProjectIds,
  claimedProjectIdsByOtherRepos,
  collectReferencedProjectIds,
  inferredUpstreamIds
} from './fork-origin-project-identity-migration-ownership'
import { hasRepoContextReference } from './fork-origin-project-identity-migration-repo-context'
import { getProjectIdentityKey } from '../../../../shared/project/host-setup/project-host-setup-projection'

export type ForkOriginOldProjectIdDiscovery = {
  /** Old ids attributed to this repo that should be re-keyed to its origin project. */
  ids: readonly string[]
  /** Every old id this repo could own, including upstream inference, for memory probing. */
  potentialIds: readonly string[]
  /** Owned ids still referenced by persisted state or the repo's saved upstream identity. */
  referencedIds: readonly string[]
}

export type ForkOriginDiscoveryOptions = {
  /** Old ids claimed by other repos (live upstream checkouts / pending repos); inference needs own refs. */
  keeperProjectIds?: ReadonlySet<string>
  /** Old ids preserved this run for pending repos; inference must not treat them as this repo's stale ids. */
  reservedOldProjectIds?: ReadonlySet<string>
}

/**
 * Finds old upstream project ids owned by this repo. Ownership comes from the repo's own
 * setups/rows and saved upstream-derived identity; upstream metadata inference is used only
 * when no live keeper project claims that id or this repo has its own context reference to it.
 */
export function discoverForkOriginOldProjectIds(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo,
  newProjectId?: string,
  options: ForkOriginDiscoveryOptions = {}
): ForkOriginOldProjectIdDiscovery {
  const keeper = options.keeperProjectIds ?? claimedProjectIdsByOtherRepos(state, repo.id)
  const reserved = options.reservedOldProjectIds ?? new Set<string>()
  const blockedInference = new Set([...keeper, ...reserved])
  const attributed = attributedOldProjectIds(state, repo)
  const attributedSet = new Set(attributed)
  const referenced = collectReferencedProjectIds(state)
  const currentUpstreamId =
    repo.gitRemoteIdentity && isUpstreamLikeRepoIdentity(repo, repo.gitRemoteIdentity)
      ? getProjectIdentityKey(repo)
      : null
  const inferred = inferredUpstreamIds(repo)
  const canInfer = (id: string | null): boolean => {
    if (!id) {
      return false
    }
    if (attributedSet.has(id) || !blockedInference.has(id)) {
      return true
    }
    if (reserved.has(id)) {
      return false
    }
    return hasRepoContextReference(state, repo, [id])
  }
  const canInferGitKey =
    inferred.gitKeyId !== null &&
    canInfer(inferred.gitKeyId) &&
    (!inferred.githubId || canInfer(inferred.githubId) || attributedSet.has(inferred.gitKeyId))
  const potential: string[] = []
  const seenPotential = new Set<string>()
  const addPotential = (id: string | null | undefined): void => {
    if (!id || id === newProjectId || seenPotential.has(id)) {
      return
    }
    seenPotential.add(id)
    potential.push(id)
  }
  for (const id of attributed) {
    addPotential(id)
  }
  if (canInfer(inferred.githubId)) {
    addPotential(inferred.githubId)
  }
  if (canInferGitKey) {
    addPotential(inferred.gitKeyId)
  }

  const ids: string[] = []
  const seenIds = new Set<string>()
  const addId = (id: string | null | undefined): void => {
    if (!id || id === newProjectId || seenIds.has(id)) {
      return
    }
    seenIds.add(id)
    ids.push(id)
  }
  for (const id of attributed) {
    addId(id)
  }
  if (canInfer(inferred.githubId)) {
    addId(inferred.githubId)
  }
  if (
    inferred.gitKeyId &&
    canInferGitKey &&
    (referenced.has(inferred.gitKeyId) || currentUpstreamId === inferred.gitKeyId)
  ) {
    addId(inferred.gitKeyId)
  }
  const referencedIds = ids.filter((id) => referenced.has(id) || id === currentUpstreamId)
  return { ids, potentialIds: potential, referencedIds }
}
