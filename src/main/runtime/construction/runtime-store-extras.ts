import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

export type StoreExtrasMethods = {
  applyForkOriginProjectIdentityMigration?: Store['applyForkOriginProjectIdentityMigration']
  getForkOriginProjectIdentityMigrationState?: Store['getForkOriginProjectIdentityMigrationState']
}

export type StoreExtrasSettings = {
  // Read by the bot session env wiring: which router gateway new sessions route through.
  routerGatewayUrl?: GlobalSettings['routerGatewayUrl']
  routerGatewayEnabled?: GlobalSettings['routerGatewayEnabled']
  routerFailoverProxyEnabled?: GlobalSettings['routerFailoverProxyEnabled']
  // Read by the bot memory wiring: which server holds the projects' shared memory master copy.
  memoryHost?: GlobalSettings['memoryHost']
  forkOriginProjectIdentityMigrated?: GlobalSettings['forkOriginProjectIdentityMigrated']
  forkOriginProjectIdentityBotMirrorSyncPending?: GlobalSettings['forkOriginProjectIdentityBotMirrorSyncPending']
  // Read by `bots.createByTl`: the owner's direct bot-create switch and TL quotas.
  botsTlCreateEnabled?: GlobalSettings['botsTlCreateEnabled']
  botsTlCreateMaxLivePerTl?: GlobalSettings['botsTlCreateMaxLivePerTl']
  botsTlCreateMaxPerTlPerDay?: GlobalSettings['botsTlCreateMaxPerTlPerDay']
  botsTlCreateMaxTotalBots?: GlobalSettings['botsTlCreateMaxTotalBots']
  botsTlCreateAllowOverQuota?: GlobalSettings['botsTlCreateAllowOverQuota']
  // Read by the bot turn wiring: switches trimming optional turn notes.
  botInjectionTrimOtherChats?: GlobalSettings['botInjectionTrimOtherChats']
  botInjectionTrimLiveWork?: GlobalSettings['botInjectionTrimLiveWork']
  botInjectionTrimSoulUpdate?: GlobalSettings['botInjectionTrimSoulUpdate']
  // Read by item-chat auto close: whether closing an item closes its finished side chat.
  botItemChatAutoClose?: GlobalSettings['botItemChatAutoClose']
  // Read by the bot session env/seed wiring: isolate each project's Claude config directory.
  botClaudeConfigIsolation?: GlobalSettings['botClaudeConfigIsolation']
  // Read by structured launches: file worktree chats under the project checkout's Claude project.
  reuseProjectChatCwd?: GlobalSettings['reuseProjectChatCwd']
  wslDriveLegacyGitRepoIds?: GlobalSettings['wslDriveLegacyGitRepoIds']
  managedAccountDisplayNames?: GlobalSettings['managedAccountDisplayNames']
}

export type RuntimeStoreSettings = StoreExtrasSettings
