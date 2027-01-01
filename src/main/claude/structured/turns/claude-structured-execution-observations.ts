import {
  claudeObservedEffort,
  claudeShownFallbackModel,
  observeClaudeFastModeFacts
} from '../launch/claude-structured-session-options'
import type { ClaudeSession } from '../claude-structured-session-state'
import { claudeSessionStateEndsTurn } from './claude-session-state-turn-over'
import { isRootClaudeFrame } from './claude-turn-opening'
import {
  continueWorkerWithFallbackModel,
  readClaudeModelSwitchFrame,
  recordWorkerModelFailureAudit,
  recordWorkerModelRetryAudit
} from '../../../router-gateway/worker-model-fallback'

/** Fast routing reports precede this input and cannot vouch for its execution. */
export function claudeExecutionObservations(session: ClaudeSession): Record<string, string> {
  const model =
    session.reportedModelMutation === session.optionMutationSequence
      ? (session.reportedOptions.model ?? session.appliedOptions?.model)
      : session.appliedOptions?.model
  const effort = claudeObservedEffort(
    session.appliedOptions?.effort,
    session.appliedOptions?.ultracode
  )
  return {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {})
  }
}

/** Retire affected evidence before a control can change the child, even if its answer is lost. */
export function beginClaudeOptionMutation(session: ClaudeSession, key: string): number {
  const previous = session.optionMutationSequence++
  const sequence = session.optionMutationSequence
  if (key === 'model') {
    delete session.appliedOptions
  } else {
    if (session.reportedModelMutation === previous) {
      session.reportedModelMutation = sequence
    }
    if (key === 'effort' && session.appliedOptions) {
      const { effort: _old, ...applied } = session.appliedOptions
      session.appliedOptions = applied
    }
  }
  return sequence
}

/** An init names execution; a control answer only acknowledges its input. */
function observeClaudeExecutionModel(
  session: ClaudeSession | null,
  model: string | null | undefined
): { model: string } | null {
  if (!session || !model) {
    return null
  }
  const previous = claudeExecutionObservations(session).model
  if (previous !== model) {
    delete session.appliedOptions
  }
  session.reportedOptions.model = model
  session.reportedModelMutation = session.optionMutationSequence
  return previous !== model ? { model } : null
}

/** A session-scope refusal fallback swaps Claude's session model; a local one (subagent, /btw) does not. */
function observeClaudeModelFallback(
  session: ClaudeSession | null,
  frame: Record<string, unknown>
): boolean {
  const swap =
    frame.type === 'system'
      ? frame.subtype === 'model_refusal_fallback' && frame.scope !== 'local'
        ? { model: frame.fallback_model, replaced: frame.original_model }
        : frame.subtype === 'model_fallback'
          ? { model: frame.fallback_model, replaced: frame.original_model }
          : null
      : null
  if (
    !session ||
    typeof swap?.model !== 'string' ||
    typeof swap.replaced !== 'string' ||
    session.modelFallback?.model === swap.model
  ) {
    return false
  }
  // The input Orca sends, which may be an alias of the resolved id Claude names.
  const replaced = session.appliedInputOptions.get('model') ?? swap.replaced
  session.modelFallback = { model: swap.model, replaced }
  return true
}

/** Each model report restates the fallback, so a model write's clear reaches the status too. */
export function observeClaudeFrameModels(
  session: ClaudeSession | null,
  frame: Record<string, unknown>,
  initModel: string | null | undefined
): { model?: string; fallbackModel: string | undefined } | null {
  const execution = observeClaudeExecutionModel(session, initModel)
  const fallbackChanged = observeClaudeModelFallback(session, frame)
  return session && (execution || fallbackChanged)
    ? { ...execution, fallbackModel: claudeShownFallbackModel(session) }
    : null
}

/** Session facts Claude restates on its frames: Fast mode state and compaction. */
export function observeClaudeSessionFrameFacts(
  session: ClaudeSession,
  frame: Record<string, unknown>
): void {
  observeClaudeFastModeFacts(session, frame)
  observeClaudeCompaction(session, frame)
  observeClaudeProviderRetry(session, frame)
}

function providerRetryError(frame: Record<string, unknown>): string | undefined {
  const status = frame.error_status
  if (typeof status === 'number' || typeof status === 'string') {
    return String(status)
  }
  return typeof frame.error === 'string' ? frame.error : undefined
}

function currentModel(session: ClaudeSession): string | undefined {
  return (
    session.appliedInputOptions.get('model') ??
    session.options.get('model') ??
    session.reportedOptions.model ??
    session.launchIntent?.model
  )
}

/** Retries count toward the fallback audit; the switch cools the failed model and records it once. */
export function observeClaudeProviderRetry(
  session: ClaudeSession,
  frame: Record<string, unknown>
): void {
  if (!session.launchIntent?.fallbackModel) {
    return
  }
  if (frame.type === 'system' && frame.subtype === 'api_retry' && isRootClaudeFrame(frame)) {
    const attempt =
      typeof frame.attempt === 'number' ? frame.attempt : (session.providerRetry?.attempts ?? 0) + 1
    const maxRetries =
      typeof frame.max_retries === 'number' ? frame.max_retries : session.providerRetry?.maxRetries
    const error = providerRetryError(frame)
    session.providerRetry = {
      attempts: attempt,
      ...(maxRetries !== undefined ? { maxRetries } : {}),
      ...(error ? { error } : {})
    }
    const originalModel = currentModel(session)
    if (originalModel) {
      void recordWorkerModelRetryAudit({
        sessionId: session.providerSessionId,
        originalModel,
        attempt,
        ...(maxRetries !== undefined ? { maxRetries } : {}),
        ...(error ? { error } : {})
      })
    }
    return
  }
  if (frame.type === 'system' && frame.subtype === 'model_fallback') {
    const swap = readClaudeModelSwitchFrame(frame)
    if (!swap) {
      return
    }
    const retry = session.providerRetry
    void continueWorkerWithFallbackModel({
      sessionId: session.providerSessionId,
      originalModel: swap.from,
      switchedModel: swap.to,
      ...(retry ? { retryCount: retry.attempts } : {}),
      ...(retry?.maxRetries !== undefined ? { maxRetries: retry.maxRetries } : {}),
      ...(retry?.error ? { error: retry.error } : {}),
      ...(swap.trigger ? { trigger: swap.trigger } : {})
    })
    session.providerRetry = undefined
    // Cooldown: keep the next turn on the fallback model instead of retrying the failed model at once.
    const connection = session.connection
    if (connection && typeof connection.setModel === 'function') {
      session.appliedInputOptions.set('model', swap.to)
      session.reportedOptions.model = swap.to
      void connection.setModel(swap.to).catch(() => {})
    }
    return
  }
  if (frame.type === 'result') {
    const retry = session.providerRetry
    if (retry && frame.is_error === true) {
      const originalModel = currentModel(session)
      if (originalModel) {
        void recordWorkerModelFailureAudit({
          sessionId: session.providerSessionId,
          originalModel,
          retryCount: retry.attempts,
          ...(retry.maxRetries !== undefined ? { maxRetries: retry.maxRetries } : {}),
          ...(retry.error ? { error: retry.error } : {})
        })
      }
    }
    session.providerRetry = undefined
  }
}

/** Claude reports a compaction's start and end on root status frames; a turn's end ends it too. */
export function observeClaudeCompaction(
  session: Pick<ClaudeSession, 'compacting'>,
  frame: Record<string, unknown>
): void {
  if (frame.type === 'system' && frame.subtype === 'status' && isRootClaudeFrame(frame)) {
    session.compacting = frame.status === 'compacting'
  } else if (frame.type === 'result' || claudeSessionStateEndsTurn(frame)) {
    session.compacting = false
  }
}
