// Which structured worker a session runs for, and the Claude config-isolation profile it asked for.
import { BoundedMap } from '#shared/collections/bounded-map'
import { isOrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import { isClaudeProfileName, type ClaudeProfileName } from '#shared/bots/claude-profile'
import { isPlainRecord } from '#shared/validation/plain-record'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { SessionPartyReader } from '../../runtime/orchestration/addressing/session-party-reader'
import { resolveStructuredWorkerIdentityForRoot } from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import {
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { DEFAULT_WORKER_CLAUDE_PROFILE } from './claude-project-config-profiles'

export type ClaudeWorkerProfileDb = SessionPartyReader & {
  workerDispatches?: {
    getWorkerDispatch: (dispatchId: string) => { start_options?: string } | undefined
  }
}

export type StructuredWorkerClaudeTarget = {
  /** The worker's lineage root session id; its profile is remembered there across /clear. */
  sessionId: string
  worktreeId: string
  profileName: ClaudeProfileName
}

const profilesBySession = new BoundedMap<string, ClaudeProfileName>({ maxEntries: 2_000 })

/** Records the profile a worker was started with, for every later launch of its session. */
export function rememberWorkerClaudeProfile(sessionId: string, profile: string | undefined): void {
  if (isClaudeProfileName(profile)) {
    profilesBySession.set(sessionId, profile)
  }
}

/** The worker target and Claude profile for a session, or null when the session is not a worker. */
export function structuredWorkerClaudeTarget(
  sessionId: string,
  db: ClaudeWorkerProfileDb | null | undefined
): StructuredWorkerClaudeTarget | null {
  try {
    const identity = workerIdentityOfSession(sessionId, db)
    if (!identity) {
      return null
    }
    return {
      sessionId: identity.sessionId,
      worktreeId: identity.worktreeId,
      profileName:
        profilesBySession.get(identity.sessionId) ??
        recordedWorkerClaudeProfile(identity.sessionId, db) ??
        DEFAULT_WORKER_CLAUDE_PROFILE
    }
  } catch (error) {
    console.warn('[bots] worker Claude profile lookup failed', sessionId, error)
    return null
  }
}

function workerIdentityOfSession(sessionId: string, db: SessionPartyReader | null | undefined) {
  const exact = structuredWorkerIdentities.getBySessionId(sessionId)
  if (exact) {
    return exact
  }
  const root = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return resolveStructuredWorkerIdentityForRoot(root, db)
}

/** A worker started with --claude-profile keeps it after a restart: the creating Dispatch recorded it. */
function recordedWorkerClaudeProfile(
  rootSessionId: string,
  db: ClaudeWorkerProfileDb | null | undefined
): ClaudeProfileName | undefined {
  const row = db?.workerTerminals.getWorkerTerminalResourceByProcessIncarnation(
    structuredWorkerProcessIncarnation(rootSessionId)
  )
  const dispatchId = row?.origin_dispatch_id ?? row?.owner_dispatch_id
  const raw = dispatchId
    ? db?.workerDispatches?.getWorkerDispatch(dispatchId)?.start_options
    : undefined
  if (!raw) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    const profile = isPlainRecord(parsed) ? parsed.claudeProfile : undefined
    return isClaudeProfileName(profile) ? profile : undefined
  } catch {
    return undefined
  }
}
