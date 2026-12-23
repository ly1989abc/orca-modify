import type { CommandHandler } from '../dispatch/dispatch'
import { getPresentNonBlankStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { normalizeAgentReference } from '../tab-reference/copied-tab-reference'
import { parseOrcaSessionAddress } from '../../shared/agent-session/identity/orca-session-address'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { AgentSessionCompactionResult } from '../../shared/agent-session/conversation-context/agent-session-compaction-result'

type ChatRenameResult = { name: string | null; applied: boolean }

function chatSessionId(
  flags: Map<string, string | boolean>,
  client: { isRemote: boolean }
): string {
  // An empty --session must not fall back to this chat; the injected id is local-only.
  const rawSessionId =
    getPresentNonBlankStringFlag(flags, 'session') ??
    (client.isRemote ? undefined : readInjectedAgentSessionId())
  if (!rawSessionId) {
    throw new RuntimeClientError(
      'invalid_argument',
      client.isRemote
        ? 'Missing required --session: on a paired host, name the chat by its session id.'
        : 'Missing required --session: this is not running inside a chat, so name the chat by its session id.'
    )
  }
  // Accept copied chat tab IDs and the `orca_session_id:` address `orca agent list` prints.
  const reference = normalizeAgentReference(rawSessionId)
  return parseOrcaSessionAddress(reference) ?? reference
}

export const CHAT_HANDLERS: Record<string, CommandHandler> = {
  'chat rename': async ({ flags, client, json }) => {
    const name = getRequiredStringFlag(flags, 'name')
    const sessionId = chatSessionId(flags, client)
    const result = await client
      .call<ChatRenameResult>('agentSession.rename', { sessionId, name })
      .catch((error: unknown) => {
        throw throwRenameRefusal(error, sessionId)
      })
    if (!result.result.applied) {
      throw new RuntimeClientError('invalid_argument', 'Not renamed: the name has no visible text.')
    }
    printResult(result, json, (value) => `Renamed chat to "${value.name}".`)
  },
  'chat compact': async ({ flags, client, json }) => {
    const sessionId = chatSessionId(flags, client)
    const params = {
      sessionId,
      ...(flags.get('idle') === true ? { idle: true } : {})
    }
    const response = await client
      .call<AgentSessionCompactionResult>('agentSession.compact', params)
      .catch((error: unknown) => {
        throw throwCompactRefusal(error, sessionId, client)
      })
    const result = response.result
    if (result.state === 'skipped' && result.alreadyCompacted === true) {
      printResult(
        response,
        json,
        (value) => value.message ?? `Chat ${sessionId} was already compacted for its latest turn.`
      )
      return
    }
    if (result.state === 'skipped') {
      throw new RuntimeClientError(
        'invalid_argument',
        result.message ??
          result.error ??
          `Not compacted: ${result.reason ?? 'the chat is not idle'}.`
      )
    }
    if (result.state === 'unknown' || result.error) {
      throw new RuntimeClientError(
        'operation_unknown',
        result.error ?? `The compaction for chat ${sessionId} may not have run.`
      )
    }
    printResult(response, json, () => `Compaction started for chat ${sessionId}.`)
  }
}

// The host answers with bare wire codes; say what they mean for this command.
function throwRenameRefusal(error: unknown, sessionId: string): unknown {
  if (!(error instanceof RuntimeClientError)) {
    return error
  }
  if (error.message === 'agent_session_identity_required') {
    return new RuntimeClientError(
      'agent_session_identity_required',
      `No chat with session id ${sessionId} on this host.`
    )
  }
  if (
    error.message === 'structured_agent_session_unsupported' ||
    error.code === 'method_not_found'
  ) {
    return new RuntimeClientError(
      'incompatible_runtime',
      'This Orca host cannot rename chats from the CLI. Update Orca on that host, or check that it has chats turned on.'
    )
  }
  return error
}

function throwCompactRefusal(
  error: unknown,
  sessionId: string,
  client: { environmentSelector?: string | null }
): unknown {
  if (!(error instanceof RuntimeClientError)) {
    return error
  }
  if (error.message === 'agent_session_identity_required') {
    return new RuntimeClientError(
      'agent_session_identity_required',
      `No chat with session id ${sessionId} on this host.`
    )
  }
  if (
    error.message === 'structured_agent_session_unsupported' ||
    error.code === 'method_not_found'
  ) {
    const host = client.environmentSelector ?? 'this computer'
    return new RuntimeClientError(
      'incompatible_runtime',
      `This Orca host doesn't have \`orca chat compact\` yet. Update Orca on ${host}.`
    )
  }
  return error
}
