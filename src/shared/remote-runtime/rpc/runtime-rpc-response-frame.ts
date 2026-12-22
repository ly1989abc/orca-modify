import type { RuntimeRpcFailure, RuntimeRpcSuccess } from './runtime-rpc-envelope'

export type RuntimeRpcKeepaliveFrameShape = { _keepalive: true }

export type ParsedRuntimeRpcEnvelope = RuntimeRpcResponseShape | RuntimeRpcKeepaliveFrameShape

type RuntimeRpcResponseShape = RuntimeRpcSuccess<unknown> | RuntimeRpcFailure

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseSuccess(raw: Record<string, unknown>): RuntimeRpcSuccess<unknown> | null {
  if (
    raw.ok !== true ||
    typeof raw.id !== 'string' ||
    !Object.hasOwn(raw, 'result') ||
    !isRecord(raw._meta) ||
    typeof raw._meta.runtimeId !== 'string'
  ) {
    return null
  }
  return {
    id: raw.id,
    ok: true,
    result: raw.result,
    _meta: { runtimeId: raw._meta.runtimeId }
  }
}

function parseFailure(raw: Record<string, unknown>): RuntimeRpcFailure | null {
  if (
    raw.ok !== false ||
    typeof raw.id !== 'string' ||
    !isRecord(raw.error) ||
    typeof raw.error.code !== 'string' ||
    typeof raw.error.message !== 'string'
  ) {
    return null
  }
  let meta: RuntimeRpcFailure['_meta']
  if (raw._meta !== undefined) {
    if (
      !isRecord(raw._meta) ||
      (typeof raw._meta.runtimeId !== 'string' && raw._meta.runtimeId !== null)
    ) {
      return null
    }
    meta = { runtimeId: raw._meta.runtimeId }
  }
  const error: RuntimeRpcFailure['error'] = {
    code: raw.error.code,
    message: raw.error.message
  }
  if (raw.error.data !== undefined) {
    error.data = raw.error.data
  }
  return { id: raw.id, ok: false, error, ...(meta ? { _meta: meta } : {}) }
}

export function isKeepaliveResponseFrame(frame: unknown): frame is RuntimeRpcKeepaliveFrameShape {
  return isRecord(frame) && frame._keepalive === true
}

/**
 * Shape-only twin of RuntimeRpcEnvelopeSchema so the CLI transport validates frames without
 * loading Zod. Union order mirrors the schema: success, failure, keepalive.
 */
export function parseRuntimeRpcResponseFrame(raw: unknown): ParsedRuntimeRpcEnvelope | null {
  if (!isRecord(raw)) {
    return null
  }
  return (
    parseSuccess(raw) ??
    parseFailure(raw) ??
    (raw._keepalive === true ? { _keepalive: true } : null)
  )
}
