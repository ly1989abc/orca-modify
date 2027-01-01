// Resolves an admitted Claude session JSONL strictly inside the conversation's own profile and project.

import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import { claudeProjectBuckets } from '../../ai-vault/scanners/claude/claude-project-dir-encoding'
import { errnoCodeOrUnknown } from '#shared/errors/errno-code'
import { isMissingTranscriptPathError } from '../../ai-vault/discovery/session-path-absence'
import type { AtRestHistoryResolveResult } from '../../native-chat/agent-session-wire/host/structured-agent-session-at-rest-history-source'

async function lstatEntry(
  path: string,
  kind: 'file' | 'directory',
  signal: AbortSignal,
  assertCurrent?: () => void
): Promise<'match' | 'missing' | 'unavailable'> {
  signal.throwIfAborted()
  assertCurrent?.()
  let info
  try {
    info = await waitForPromiseWithSignal(lstat(path), signal)
  } catch (error) {
    signal.throwIfAborted()
    return isMissingTranscriptPathError(error) || errnoCodeOrUnknown(error) === 'ENAMETOOLONG'
      ? 'missing'
      : 'unavailable'
  }
  signal.throwIfAborted()
  assertCurrent?.()
  return (kind === 'file' ? info.isFile() : info.isDirectory()) ? 'match' : 'unavailable'
}

export async function resolveAdmittedClaudeTranscriptPath(
  admittedHome: string,
  providerSessionId: string,
  cwd: string | readonly string[] | undefined,
  signal: AbortSignal,
  assertCurrent?: () => void
): Promise<AtRestHistoryResolveResult> {
  const cwds = (typeof cwd === 'string' ? [cwd] : (cwd ?? []))
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
  if (cwds.length === 0) {
    return { kind: 'unavailable' }
  }
  let unavailable = false
  for (const candidateCwd of new Set(cwds)) {
    const resolved = await resolveClaudeTranscriptInCwd(
      admittedHome,
      providerSessionId,
      candidateCwd,
      signal,
      assertCurrent
    )
    if (resolved.kind === 'found') {
      return resolved
    }
    if (resolved.kind === 'unavailable') {
      unavailable = true
    }
  }
  return unavailable ? { kind: 'unavailable' } : { kind: 'missing' }
}

async function resolveClaudeTranscriptInCwd(
  admittedHome: string,
  providerSessionId: string,
  cwd: string,
  signal: AbortSignal,
  assertCurrent?: () => void
): Promise<AtRestHistoryResolveResult> {
  const projectsDir = join(admittedHome, 'projects')
  const fileName = `${providerSessionId}.jsonl`
  let transcriptPath: string | undefined
  for (const bucket of claudeProjectBuckets(cwd)) {
    const dir = join(projectsDir, bucket)
    const directory = await lstatEntry(dir, 'directory', signal, assertCurrent)
    if (directory === 'missing') {
      continue
    }
    if (directory === 'unavailable') {
      return { kind: 'unavailable' }
    }
    const candidate = join(dir, fileName)
    const file = await lstatEntry(candidate, 'file', signal, assertCurrent)
    if (file === 'unavailable' || (file === 'match' && transcriptPath)) {
      return { kind: 'unavailable' }
    }
    if (file === 'match') {
      transcriptPath = candidate
    }
  }
  return transcriptPath ? { kind: 'found', transcriptPath } : { kind: 'missing' }
}
