import { existsSync } from 'node:fs'
import type { GitRemoteIdentity } from '../../../shared/git/remotes/git-remote-identity'
import { getProjectIdentityKey } from '../../../shared/project/host-setup/project-host-setup-projection'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  legacyProjectMemoryFolder,
  projectMemoryFolder
} from '../../../shared/yard-memory/memory-fs'
import {
  collectRepoClaimedProjectIds,
  discoverForkOriginOldProjectIds,
  forkOriginOldMemoryKeys,
  isForkUpstreamIdentityCandidate,
  type ForkOriginProjectIdentityDiscoveryState
} from '../../persistence/loading-store/profile-loading/fork-origin-project-identity-migration'

export type ForkOriginRepoAssessment = {
  repo: Repo
  candidate: boolean
  probeNeeded: boolean
  knownOriginIdentity: GitRemoteIdentity | null
  oldProjectIds: readonly string[]
}

function memoryFolderExists(key: string, memoryRoot: string): boolean {
  if (existsSync(projectMemoryFolder(key, memoryRoot))) {
    return true
  }
  const legacy = legacyProjectMemoryFolder(key, memoryRoot)
  return legacy !== null && existsSync(legacy)
}

function localMemoryEvidence(
  state: ForkOriginProjectIdentityDiscoveryState,
  repo: Repo,
  potentialIds: readonly string[],
  knownOrigin: GitRemoteIdentity | null,
  memoryRoot: string
): boolean {
  if (potentialIds.length === 0) {
    return false
  }
  const keys = forkOriginOldMemoryKeys(state, repo, potentialIds, knownOrigin ?? undefined)
  return keys.some((key) => memoryFolderExists(key, memoryRoot))
}

/**
 * Finds every repo that still needs a fork-origin pass: stale saved identity, stale persisted
 * references, or an old local memory folder even when enrichment already saved origin identity.
 */
export function assessForkOriginMigrationRepos(
  state: ForkOriginProjectIdentityDiscoveryState,
  options: {
    memoryHost: string | null
    memoryRoot: string
    reservedOldProjectIds?: ReadonlySet<string>
  }
): ForkOriginRepoAssessment[] {
  const claimsByRepoId = collectRepoClaimedProjectIds(state)
  const claimedByOther = (repoId: string): Set<string> => {
    const blocked = new Set<string>()
    for (const [otherId, ids] of claimsByRepoId) {
      if (otherId !== repoId) {
        for (const id of ids) {
          blocked.add(id)
        }
      }
    }
    return blocked
  }
  const reserved = options.reservedOldProjectIds ?? new Set<string>()
  const assessments: ForkOriginRepoAssessment[] = []
  for (const repo of state.repos ?? []) {
    if (repo.kind === 'folder') {
      continue
    }
    const upstreamLike = isForkUpstreamIdentityCandidate(repo)
    const hasUpstreamMeta = Boolean(repo.upstream?.owner?.trim() && repo.upstream?.repo?.trim())
    const current = repo.gitRemoteIdentity
    const knownOrigin = current && !upstreamLike ? current : null
    const newProjectId = knownOrigin
      ? getProjectIdentityKey({ ...repo, gitRemoteIdentity: knownOrigin })
      : undefined
    const otherClaims = claimedByOther(repo.id)
    const discovery = discoverForkOriginOldProjectIds(state, repo, newProjectId, {
      keeperProjectIds: otherClaims,
      reservedOldProjectIds: reserved
    })
    const memoryCandidateIds = discovery.potentialIds.filter(
      (id) => !otherClaims.has(id) && !reserved.has(id)
    )
    const memoryEvidence =
      options.memoryHost === null &&
      localMemoryEvidence(state, repo, memoryCandidateIds, knownOrigin, options.memoryRoot)
    const candidate =
      upstreamLike ||
      discovery.referencedIds.length > 0 ||
      (memoryEvidence && memoryCandidateIds.length > 0) ||
      (!current && (hasUpstreamMeta || discovery.potentialIds.length > 0))
    assessments.push({
      repo,
      candidate,
      probeNeeded: candidate && knownOrigin === null,
      knownOriginIdentity: knownOrigin,
      oldProjectIds: discovery.ids
    })
  }
  return assessments
}
