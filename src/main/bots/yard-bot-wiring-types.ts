// Fork-only additions to the bot session wiring's store and deps shapes. Intersecting these keeps
// memoryHost and routerEnv off upstream's inline type lines.
import type { YardMemoryGlobalSettings } from '../../shared/settings/yard-memory-settings'

export type YardBotWiringStore = {
  getSettings?: () => YardMemoryGlobalSettings
}

export type YardBotWiringOptions = {
  /** The model-router gateway's env for a bot's sessions; absent injects nothing. */
  routerEnv?: () => Promise<Record<string, string>>
}
