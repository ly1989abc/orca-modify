import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type {
  AiVaultSearchHit,
  AiVaultSearchRequest,
  AiVaultSearchResponse
} from '../../shared/ai-vault/search/ai-vault-search-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { setSessionSearchService } from '../ai-vault-search/session-search-service-registry'
import { installSessionSearchPolicySource } from '../ai-vault-search/session-search-policy'
import {
  installChats,
  PROVIDER_SESSION
} from '../ai-vault/structured-sessions/structured-session-ownership.test-support'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { codexProviderHandle } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { indexedChatMatches } from './chats/bot-chat-search-host'

const HOME_ID = 'bot-home-1'
const HOME = '/bots/yard'
const WORKSPACE = '/work/project'

afterEach(() => {
  setStructuredAgentSessionHost(null)
  setSessionSearchService(null)
  installSessionSearchPolicySource(null)
})

function searchHit(overrides: Partial<AiVaultSearchHit> = {}) {
  return {
    agent: 'codex' as const,
    sessionId: PROVIDER_SESSION,
    title: 'Bot chat',
    cwd: WORKSPACE,
    branch: null,
    updatedAt: null,
    messageCount: 1,
    score: 1,
    source: { presence: 'present' as const, filePath: '/sessions/rollout.jsonl' },
    evidence: { snippet: 'needle', role: 'user' as const, timestamp: null },
    resumeCommand: `codex resume '${PROVIDER_SESSION}'`,
    ...overrides
  }
}

function installSearch(results: AiVaultSearchResponse) {
  const requests: AiVaultSearchRequest[] = []
  setSessionSearchService({
    search: async (request) => {
      requests.push(request)
      return results
    },
    status: async () => {
      throw new Error('unused')
    },
    reconcile: async () => undefined
  })
  installSessionSearchPolicySource(() => ({ aiVaultSearch: { enabled: true, historyDays: null } }))
  return requests
}

/** A live Codex chat whose chain held `threadIds` in order; the last is its head. */
function codexChatHolding(sessionId: string, threadIds: string[]): AgentSessionRecord {
  const lease = { ...agentSessionLeaseFixture(), sessionId }
  const fixture = agentSessionRecordFixture(lease)
  return {
    ...fixture,
    sessionId,
    provider: 'codex',
    providerHandleChain: threadIds.map((threadId, index) => ({
      ...fixture.providerHandleChain[0]!,
      linkId: `${sessionId}-${index}`,
      handle: codexProviderHandle(threadId)
    })),
    lease
  }
}

const workspaceChat = (
  sessionId: string,
  workspaceId: string,
  launchDirectory?: string
): AgentSessionRecord => ({
  ...codexChatHolding(sessionId, [PROVIDER_SESSION]),
  location: {
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    wslDistro: null,
    workspaceId,
    workspaceKind: 'folder' as const
  },
  ...(launchDirectory ? { launchDirectory } : {})
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const bot = { folderWorkspaceId: HOME_ID } as Bot
const runtime = {
  listFolderWorkspaces: () => [{ id: HOME_ID, folderPath: HOME }],
  parts: { chatHost: { ensureStructuredAgentSessionHost: async () => {} } }
}

describe('indexedChatMatches', () => {
  it('searches the bot home and the chat workspaces of this bot, and finds a chat recorded in a workspace', async () => {
    const chat = workspaceChat('bot-chat-1', folderWorkspaceKey(HOME_ID), WORKSPACE)
    const otherBotChat = workspaceChat('other-chat', 'folder:other-bot', '/work/other')
    installChats([chat, otherBotChat])
    const requests = installSearch({
      kind: 'results',
      hits: [searchHit()],
      page: { cursor: null, hasMore: false },
      generation: 1,
      truncated: { candidates: false, snippets: 0, query: false, freshness: false },
      durationMs: 0
    })

    await expect(indexedChatMatches(runtime, bot, 'needle')).resolves.toEqual(['bot-chat-1'])
    expect(requests).toHaveLength(1)
    expect([...new Set(requests[0]!.filters?.scopePaths)].sort()).toEqual([HOME, WORKSPACE].sort())
  })

  it('keeps the home scope for chats without a pinned workspace and ignores other bots', async () => {
    const oldChat = workspaceChat('old-chat', folderWorkspaceKey(HOME_ID))
    const otherBotChat = workspaceChat('other-chat', 'folder:other-bot', '/work/other')
    installChats([oldChat, otherBotChat])
    const requests = installSearch({
      kind: 'results',
      hits: [],
      page: { cursor: null, hasMore: false },
      generation: 1,
      truncated: { candidates: false, snippets: 0, query: false, freshness: false },
      durationMs: 0
    })

    await expect(indexedChatMatches(runtime, bot, 'needle')).resolves.toEqual([])
    expect(requests[0]!.filters?.scopePaths).toEqual([HOME])
  })
})
