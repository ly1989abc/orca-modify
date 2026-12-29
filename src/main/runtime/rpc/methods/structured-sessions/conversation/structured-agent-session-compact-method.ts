import { defineMethod } from '../../../core'
import {
  ensureStructuredHostInstalled,
  requireStructuredCapability,
  requireStructuredSessionHost
} from '../creation/structured-agent-session-gate'
import { CompactParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-compact-params'

export const STRUCTURED_AGENT_SESSION_COMPACT_METHOD = defineMethod({
  name: 'agentSession.compact',
  permission: 'workspace',
  share: 'not-shared',
  callers: {
    phone: 'refused',
    teammate: { class: 'scoped', hostWindow: 'none', member: false }
  },
  params: CompactParams,
  handler: async (params, ctx) => {
    requireStructuredCapability(ctx)
    await ensureStructuredHostInstalled(ctx)
    const host = requireStructuredSessionHost(ctx, params.sessionId)
    return host.requestCompaction(params.sessionId, { idle: params.idle === true })
  }
})
