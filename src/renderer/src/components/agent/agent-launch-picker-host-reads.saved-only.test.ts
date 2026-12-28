import { describe, expect, it, vi } from 'vitest'

const { callStructuredAgentSession } = vi.hoisted(() => ({
  callStructuredAgentSession: vi.fn()
}))

vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession
}))

import { agentPickerModelCatalogReads } from './agent-picker-model-catalog-reads'
import { readAgentPickerLaunchSupport } from './agent-launch-picker-host-reads'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { AGENT_SESSION_MODEL_CATALOG_SAVED_ONLY_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'

const TARGET = { kind: 'environment', environmentId: 'env-1' } as const

describe('readAgentPickerLaunchSupport', () => {
  it('returns an empty settled structured choice when createSupport succeeds without seedOptions', async () => {
    callStructuredAgentSession.mockResolvedValueOnce({ supported: true })

    await expect(readAgentPickerLaunchSupport(TARGET, 'id:wt-1', 'pi')).resolves.toEqual({
      options: {}
    })
  })

  it('returns undefined when createSupport reports unsupported', async () => {
    callStructuredAgentSession.mockResolvedValueOnce({ supported: false, reason: 'agent' })

    await expect(readAgentPickerLaunchSupport(TARGET, 'id:wt-1', 'pi')).resolves.toBeUndefined()
  })

  it('preserves valid seedOptions returned by createSupport', async () => {
    callStructuredAgentSession.mockResolvedValueOnce({
      supported: true,
      seedOptions: { model: 'anthropic/claude-sonnet-4-5', effort: 'high' }
    })

    await expect(readAgentPickerLaunchSupport(TARGET, 'id:wt-1', 'pi')).resolves.toEqual({
      model: 'anthropic/claude-sonnet-4-5',
      options: { effort: 'high' }
    })
  })
})

describe('agentPickerModelCatalogReads saved-only reads', () => {
  const entry: AgentPickerEntry = {
    agent: 'antigravity',
    label: 'Antigravity',
    rows: [],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: { options: {} },
    structured: { options: {} },
    catalog: { origin: 'unknown' }
  }

  it('sends savedOnly for non-selected rows only when the host advertises saved-only reads', async () => {
    callStructuredAgentSession.mockResolvedValue({ origin: 'unknown' })
    const signal = new AbortController().signal
    const reads = agentPickerModelCatalogReads({
      target: TARGET,
      worktree: 'id:wt-1',
      hostCapabilities: [AGENT_SESSION_MODEL_CATALOG_SAVED_ONLY_RUNTIME_CAPABILITY]
    })

    await reads.catalog(entry, false, signal, false, undefined, true)
    expect(callStructuredAgentSession).toHaveBeenLastCalledWith(
      TARGET,
      'agentSession.modelCatalog',
      { agent: 'antigravity', worktree: 'id:wt-1', savedOnly: true }
    )

    await reads.catalog(entry, false, signal, false, undefined, false)
    expect(callStructuredAgentSession).toHaveBeenLastCalledWith(
      TARGET,
      'agentSession.modelCatalog',
      { agent: 'antigravity', worktree: 'id:wt-1' }
    )

    const unsupported = agentPickerModelCatalogReads({
      target: TARGET,
      worktree: 'id:wt-1',
      hostCapabilities: []
    })
    await unsupported.catalog(entry, false, signal, false, undefined, true)
    expect(callStructuredAgentSession).toHaveBeenLastCalledWith(
      TARGET,
      'agentSession.modelCatalog',
      { agent: 'antigravity', worktree: 'id:wt-1' }
    )
  })

  it('sends savedOnly for non-selected rows of other agents through the shared menu read', async () => {
    callStructuredAgentSession.mockResolvedValue({ origin: 'unknown' })
    const signal = new AbortController().signal
    const reads = agentPickerModelCatalogReads({
      target: TARGET,
      worktree: 'id:wt-1',
      hostCapabilities: [AGENT_SESSION_MODEL_CATALOG_SAVED_ONLY_RUNTIME_CAPABILITY]
    })

    await reads.catalog(
      { ...entry, agent: 'claude', label: 'Claude' },
      false,
      signal,
      false,
      undefined,
      true
    )
    expect(callStructuredAgentSession).toHaveBeenLastCalledWith(
      TARGET,
      'agentSession.modelCatalog',
      { agent: 'claude', worktree: 'id:wt-1', savedOnly: true },
      { beforeSend: expect.any(Function) }
    )
  })
})
