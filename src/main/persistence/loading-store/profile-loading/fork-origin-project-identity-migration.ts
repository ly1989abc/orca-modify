export type {
  ForkOriginProjectIdentityMigrationOutcome,
  ForkOriginProjectIdentityMigrationPlan,
  ForkOriginProjectRemap,
  ForkOriginRepoIdentityPlan,
  ForkProjectMemoryKeyMigration
} from './fork-origin-project-identity-migration-plan'
export {
  forkOriginOldMemoryKeys,
  planForkOriginProjectIdentityMigration,
  type ForkOriginProjectIdentityMigrationState
} from './fork-origin-project-identity-migration-plan'
export { applyForkOriginProjectIdentityMigration } from './fork-origin-project-identity-migration-apply'
export {
  discoverForkOriginOldProjectIds,
  isForkUpstreamIdentityCandidate,
  isUpstreamLikeRepoIdentity,
  oldIdentityForProjectId,
  upstreamCanonicalKey,
  type ForkOriginOldProjectIdDiscovery,
  type ForkOriginProjectIdentityDiscoveryState
} from './fork-origin-project-identity-migration-discovery'
