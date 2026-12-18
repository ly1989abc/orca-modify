import { describe, expect, it } from 'vitest'
import { RuntimeRpcEnvelopeSchema } from './runtime-rpc-envelope'
import {
  isKeepaliveResponseFrame,
  parseRuntimeRpcResponseFrame
} from './runtime-rpc-response-frame'

const success = { id: 'a', ok: true, result: { value: 1 }, _meta: { runtimeId: 'r' } }
const failure = {
  id: 'a',
  ok: false,
  error: { code: 'c', message: 'm', data: { detail: 1 } },
  _meta: { runtimeId: null }
}

const frames: unknown[] = [
  success,
  { ...success, result: null },
  { ...success, result: { value: 1 }, _meta: { runtimeId: 'r', extra: 1 }, extra: 2 },
  { id: success.id, ok: true, _meta: success._meta },
  { ...success, result: undefined },
  { ...success, ok: 'true' },
  { ...success, id: 1 },
  { ...success, _meta: { runtimeId: 5 } },
  { ...success, _meta: {} },
  { ...success, _meta: null },
  { ...success, _meta: undefined },
  failure,
  { ...failure, error: { code: 'c', message: 'm' } },
  { ...failure, error: { code: 'c', message: 'm', extra: 1 }, _meta: { runtimeId: 'r' } },
  { ...failure, error: { code: 'c', message: 'm', data: null }, _meta: { runtimeId: 'r', x: 1 } },
  { ...failure, error: { code: 'c' } },
  { ...failure, error: { code: 'c', message: 'm' }, _meta: null },
  { ...failure, _meta: { runtimeId: 'r', z: 1 } },
  { _keepalive: true },
  { _keepalive: true, extra: 1 },
  { _keepalive: false },
  {},
  [],
  'frame',
  null,
  undefined
]

describe('runtime RPC response frame parser', () => {
  it('matches the Zod envelope schema across valid and malformed frames', () => {
    for (const frame of frames) {
      const parsed = parseRuntimeRpcResponseFrame(frame)
      const zodParsed = RuntimeRpcEnvelopeSchema.safeParse(frame)
      expect(parsed !== null, JSON.stringify(frame) ?? String(frame)).toBe(zodParsed.success)
      if (parsed !== null && zodParsed.success) {
        expect(parsed, JSON.stringify(frame)).toEqual(zodParsed.data)
      }
    }
  })

  it('requires a present result key on success frames', () => {
    expect(
      parseRuntimeRpcResponseFrame({ id: 'a', ok: true, _meta: { runtimeId: 'r' } })
    ).toBeNull()
  })

  it('strips unknown keys and keeps only known fields', () => {
    expect(
      parseRuntimeRpcResponseFrame({
        ...success,
        dropped: true,
        _meta: { runtimeId: 'r', dropped: true }
      })
    ).toEqual(success)
    expect(isKeepaliveResponseFrame({ _keepalive: true, dropped: true })).toBe(true)
  })
})
