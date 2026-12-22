import { describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  claudeProviderHandle,
  codexProviderHandle
} from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { claudeTranscriptSessionIdsFor } from './bot-chat-workspace-migration-plan'

function link(
  linkId: string,
  handle: AgentSessionProviderHandleLink['handle']
): AgentSessionProviderHandleLink {
  return { linkId, origin: 'created', mintedAtFence: 7, observedAt: 1_000, handle }
}

function recordWith(
  sessionId: string,
  providerHandleChain: AgentSessionProviderHandleLink[]
): Pick<AgentSessionRecord, 'sessionId' | 'providerHandleChain'> {
  return { sessionId, providerHandleChain }
}

describe('claudeTranscriptSessionIdsFor', () => {
  it('collects distinct Claude handle ids in chain order', () => {
    const outcome = claudeTranscriptSessionIdsFor(
      recordWith('orca-session-1', [
        link('link-1', claudeProviderHandle('claude-a', null)),
        link('link-2', claudeProviderHandle('claude-b', 'leaf')),
        link('link-3', claudeProviderHandle('claude-a', null))
      ])
    )

    expect(outcome).toEqual({
      sessionIds: ['claude-a', 'claude-b'],
      unsafeSessionIds: []
    })
  })

  it('ignores non-Claude handles and falls back to the Orca session id when none match', () => {
    const outcome = claudeTranscriptSessionIdsFor(
      recordWith('orca-session-2', [link('link-1', codexProviderHandle('codex-thread-1'))])
    )

    expect(outcome).toEqual({ sessionIds: ['orca-session-2'], unsafeSessionIds: [] })
  })

  it('falls back to the Orca session id when the chain is empty', () => {
    expect(claudeTranscriptSessionIdsFor(recordWith('orca-session-3', []))).toEqual({
      sessionIds: ['orca-session-3'],
      unsafeSessionIds: []
    })
  })

  it('partitions unsafe provider session ids instead of using or falling back past them', () => {
    const outcome = claudeTranscriptSessionIdsFor(
      recordWith('orca-session-4', [
        link('link-1', claudeProviderHandle('claude-safe', null)),
        link('link-2', claudeProviderHandle('../escape', null)),
        link('link-3', claudeProviderHandle('', null))
      ])
    )

    expect(outcome).toEqual({
      sessionIds: ['claude-safe'],
      unsafeSessionIds: ['../escape', '']
    })
  })

  it('reads persisted Claude handle fields when a caller passes stored links', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    const stored = {
      linkId: 'link-1',
      origin: 'created',
      mintedAtFence: 7,
      observedAt: 1_000,
      handle: { provider: 'claude', sessionId: 'claude-stored', leafUuid: null }
    } as unknown as AgentSessionProviderHandleLink

    expect(claudeTranscriptSessionIdsFor(recordWith('orca-session-5', [stored]))).toEqual({
      sessionIds: ['claude-stored'],
      unsafeSessionIds: []
    })
  })
})
