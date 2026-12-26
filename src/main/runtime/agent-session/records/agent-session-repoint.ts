import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionRecordStore } from './agent-session-record-store'

type RepointTarget = Pick<AgentSessionRecordStore, 'updateRecord'>

/** Migration-only repoint; first-pin-wins stays on the store's pinLaunchDirectory. */
export function repointAgentSessionLaunchDirectory(
  this: RepointTarget,
  sessionId: string,
  from: string | null,
  launchDirectory: string
): Promise<AgentSessionRecord> {
  return this.updateRecord(sessionId, {
    kind: 'launch-directory',
    launchDirectory,
    from,
    now: Date.now()
  })
}
