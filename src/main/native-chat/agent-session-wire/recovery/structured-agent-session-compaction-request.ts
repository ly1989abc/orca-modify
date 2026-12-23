import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type { StructuredAgentSessionHost } from '../host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from '../host/structured-agent-session-provider-child'
import { agentSessionConversationCommandFields } from '../../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import type {
  AgentSessionCompactionResult,
  AgentSessionCompactionSource
} from '../../../../shared/agent-session/conversation-context/agent-session-compaction-result'
import { computeAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { randomUUID } from 'node:crypto'
import { createStructuredAgentSessionOperationId } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  COMPACTION_AUDIT_SCOPE,
  compactionOperationId,
  contextCompactionUsedTokens
} from './structured-agent-session-compaction-policy'

const IDLE_COMPACTION_CALLER = { callerKey: 'trusted-local:idle-compaction' }
const AUTO_COMPACTION_CALLER = { callerKey: 'trusted-local:compaction' }

export type StructuredCompactionRuntime = {
  ctx: () => StructuredAgentSessionMutationContext
  host: Pick<StructuredAgentSessionHost, 'conversationCommand'>
  releaseAfter: Map<string, 'sent' | 'running'>
  lastTriggerSource: Map<string, AgentSessionCompactionSource>
  isDisposed: () => boolean
}

export type CompactionRequestOptions = {
  source: AgentSessionCompactionSource
  idle: boolean
  userSend: boolean
  turnId: string
  completedAt?: number
  usedTokens?: number | null
  thresholdTokens?: number
  operationId?: string
}

export async function sendStructuredAgentSessionCompaction(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  options: CompactionRequestOptions
): Promise<AgentSessionCompactionResult> {
  const context = runtime.ctx()
  const base: Pick<AgentSessionCompactionResult, 'command' | 'source' | 'usedTokens'> = {
    command: 'compact',
    source: options.source,
    ...(options.usedTokens !== undefined ? { usedTokens: options.usedTokens } : {})
  }
  const operationId =
    options.operationId ??
    (options.source === 'idle-ttl'
      ? createStructuredAgentSessionOperationId(randomUUID, context.now())
      : compactionOperationId({
          sessionId,
          turnId: options.turnId,
          ...(options.completedAt !== undefined ? { at: options.completedAt } : {}),
          now: context.now()
        }))
  const auditInfo = (message: string, fields: Record<string, unknown>) =>
    context.deps.logger.info?.(message, { scope: COMPACTION_AUDIT_SCOPE, ...fields })
  const auditWarn = (message: string, fields: Record<string, unknown>) =>
    context.deps.logger.warn(message, { scope: COMPACTION_AUDIT_SCOPE, ...fields })
  auditInfo('compaction requested', {
    sessionId,
    source: options.source,
    turnId: options.turnId,
    usedTokens: options.usedTokens ?? null,
    ...(options.thresholdTokens !== undefined ? { thresholdTokens: options.thresholdTokens } : {}),
    operationId
  })
  // Before sending: the compaction may start running before the send returns.
  if (!context.sessions.get(sessionId)?.child) {
    runtime.releaseAfter.set(sessionId, 'sent')
  }
  runtime.lastTriggerSource.set(sessionId, options.source)
  try {
    const result = await runtime.host.conversationCommand(
      options.source === 'idle-ttl' ? IDLE_COMPACTION_CALLER : AUTO_COMPACTION_CALLER,
      {
        envelope: {
          sessionId,
          clientOperationId: operationId,
          expectedRuntimeFence: structuredAgentSessionConversationFence(
            context.deps.store,
            sessionId
          ),
          payloadFingerprint: computeAgentSessionPayloadFingerprint({
            method: 'agentSession.conversationCommand',
            sessionId,
            fields: agentSessionConversationCommandFields('compact')
          })
        },
        command: 'compact',
        ...(options.idle ? { idle: true } : {}),
        ...(options.userSend ? { userSend: true } : {})
      }
    )
    if (!result.ok) {
      runtime.releaseAfter.delete(sessionId)
      const message = result.refusal.message
      auditWarn('compaction request refused', {
        sessionId,
        source: options.source,
        operationId,
        code: result.refusal.code,
        message
      })
      return {
        ...base,
        state: 'skipped',
        started: false,
        reason: 'refused',
        message,
        error: message
      }
    }
    const error = result.value.error
    if (error || result.value.state !== 'completed') {
      runtime.releaseAfter.delete(sessionId)
      const message = error ?? 'The compaction may not have run.'
      auditWarn('compaction request unconfirmed', {
        sessionId,
        source: options.source,
        operationId,
        state: result.value.state,
        error: message
      })
      return {
        ...base,
        state: result.value.state,
        started: true,
        error: message
      }
    }
    auditInfo('compaction request completed', {
      sessionId,
      source: options.source,
      operationId,
      state: result.value.state
    })
    return { ...base, state: result.value.state, started: true }
  } catch (error) {
    runtime.releaseAfter.delete(sessionId)
    auditWarn('compaction request failed', {
      sessionId,
      source: options.source,
      operationId,
      error
    })
    const message = error instanceof Error ? error.message : String(error)
    return {
      ...base,
      state: 'unknown',
      started: false,
      reason: 'refused',
      message,
      error: message
    }
  }
}

export async function recordStructuredAgentSessionCompactionCompleted(
  runtime: StructuredCompactionRuntime,
  sessionId: string,
  turnId: string
): Promise<void> {
  const source = runtime.lastTriggerSource.get(sessionId)
  if (!source || runtime.isDisposed()) {
    return
  }
  try {
    const context = runtime.ctx()
    const { journal } = await context.conversation(sessionId)
    const turn = await journal.reads.newestTurn()
    const usedTokens = contextCompactionUsedTokens(
      turn?.contextUsage?.used,
      turn?.contextUsage?.window?.tokens
    )
    context.deps.logger.info?.('compaction completed', {
      scope: COMPACTION_AUDIT_SCOPE,
      sessionId,
      source,
      turnId,
      usedTokensAfter: usedTokens
    })
    runtime.lastTriggerSource.delete(sessionId)
  } catch (error) {
    runtime.ctx().deps.logger.warn('could not audit compaction completion', {
      scope: 'idle-compaction',
      sessionId,
      error
    })
  }
}
