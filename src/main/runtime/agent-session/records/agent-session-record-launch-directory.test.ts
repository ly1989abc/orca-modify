import { describe, expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { applyAgentSessionRecordCommand } from './agent-session-record-command'

describe('launch-directory command', () => {
  it('keeps first-pin-wins without a from, and replaces only the exact old pin with from', () => {
    const base = agentSessionRecordFixture()
    const pinned = { ...base, launchDirectory: '/home/bot' }
    expect(
      applyAgentSessionRecordCommand(pinned, {
        kind: 'launch-directory',
        launchDirectory: '/workspace',
        now: 5_000
      }).record
    ).toBe(pinned)

    const repointed = applyAgentSessionRecordCommand(pinned, {
      kind: 'launch-directory',
      launchDirectory: '/workspace',
      from: '/home/bot',
      now: 5_000
    }).record

    expect(repointed.launchDirectory).toBe('/workspace')
    expect(repointed.updatedAt).toBe(5_000)
    expect(repointed.location).toBe(pinned.location)
    expect(repointed.provider).toBe(pinned.provider)
    expect(repointed.options).toBe(pinned.options)

    expect(
      applyAgentSessionRecordCommand(pinned, {
        kind: 'launch-directory',
        launchDirectory: '/workspace',
        from: '/somewhere-else',
        now: 5_000
      }).record
    ).toBe(pinned)

    const unpinned = applyAgentSessionRecordCommand(base, {
      kind: 'launch-directory',
      launchDirectory: '/workspace',
      from: null,
      now: 5_000
    }).record
    expect(unpinned.launchDirectory).toBe('/workspace')

    expect(
      applyAgentSessionRecordCommand(base, {
        kind: 'launch-directory',
        launchDirectory: '/workspace',
        from: '/home/bot',
        now: 5_000
      }).record
    ).toBe(base)

    const freshUnpinned = applyAgentSessionRecordCommand(base, {
      kind: 'launch-directory',
      launchDirectory: '/workspace',
      now: 5_000
    }).record
    expect(freshUnpinned.launchDirectory).toBe('/workspace')
  })
})
