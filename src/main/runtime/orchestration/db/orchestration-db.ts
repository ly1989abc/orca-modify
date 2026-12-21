import { OrchestrationDb } from './orchestration-db-core'
import { registerOrchestrationDbClass } from './orchestration-db-class'

export { OrchestrationDb, initializeOrchestrationDatabaseFile } from './orchestration-db-core'
export type { OrchestrationDbConnection } from './orchestration-db-core'
export type {
  OrchestrationDbInitOutcome,
  OrchestrationDbOptions,
  OrchestrationDbPreparedSchema
} from './orchestration-db-persistent-schema'

registerOrchestrationDbClass(OrchestrationDb)
