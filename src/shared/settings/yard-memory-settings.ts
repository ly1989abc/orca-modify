/** Settings group owned by the shared project-memory feature, composed into GlobalSettings. */
export type YardMemoryGlobalSettings = {
  /** The saved Orca server (id or name) holding the master copy of project shared memory, which
   *  this host reads over RPC; ''/null means this host is the orchestrator with the master copy. */
  memoryHost?: string | null
  /** One-shot guard: fork repos' project identity moved from their upstream remote to origin. */
  forkOriginProjectIdentityMigrated?: boolean
  /** State migrated, but some bot.json mirrors failed to refresh and need another pass. */
  forkOriginProjectIdentityBotMirrorSyncPending?: boolean
}

export const DEFAULT_YARD_MEMORY_SETTINGS = {
  memoryHost: null,
  forkOriginProjectIdentityMigrated: false,
  forkOriginProjectIdentityBotMirrorSyncPending: false
} as const
