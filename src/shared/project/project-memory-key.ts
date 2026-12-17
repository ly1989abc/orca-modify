// The key a project's shared memory lives under: its git remote identity, so the same repository
// shares one memory across machines; a manual override; or its local id when there is no remote.
import { isLocalFilesystemRemote, normalizeGitRemoteUrl } from '../git/remotes/git-remote-identity'
import type { GitRemoteIdentity } from '../git/remotes/git-remote-identity'
import type { Project } from './project-types'
import type { Repo } from '../repository/repo-types'

/** Legal characters of every key segment (host, path, file name): no separators, no blanks. */
const KEY_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/

/** A memory file name: one segment — `[A-Za-z0-9._-]`, never `.`/`..` (path traversal). */
export function isSafeMemoryFileName(name: string): boolean {
  return name !== '.' && name !== '..' && KEY_SEGMENT_PATTERN.test(name)
}

/** A memory key: `git:<host>/<path>`, `manual:<value>` or `local:<projectId>`, traversal-free. */
export function isSafeMemoryKey(key: string): boolean {
  for (const prefix of ['git:', 'manual:', 'local:'] as const) {
    if (!key.startsWith(prefix)) {
      continue
    }
    const rest = key.slice(prefix.length)
    if (prefix === 'git:') {
      return rest.length > 0 && rest.split('/').every((segment) => isSafeMemoryFileName(segment))
    }
    return isSafeMemoryFileName(rest)
  }
  return false
}

/**
 * The memory key of a project: a manual `config.memoryKey` wins (one name a team agrees on), then
 * the project's git remote identity, then the repos it gathers — both normalized to `host/path` —
 * and `local:<projectId>` when nothing names a remote.
 */
export function memoryKeyOfProject(
  project: Pick<Project, 'id' | 'config' | 'gitRemoteIdentity' | 'sourceRepoIds' | 'members'>,
  repos?: readonly Pick<Repo, 'id' | 'gitRemoteIdentity'>[]
): string {
  const manual = project.config?.memoryKey?.trim() ?? ''
  if (isSafeMemoryFileName(manual)) {
    return `manual:${manual}`
  }
  const projectRepos = (repos ?? []).filter((repo) => projectRepoIds(project).includes(repo.id))
  const identities = [
    project.gitRemoteIdentity,
    ...projectRepos.map((repo) => repo.gitRemoteIdentity)
  ]
  for (const identity of identities) {
    const key = gitMemoryKey(identity)
    if (key) {
      return key
    }
  }
  return `local:${project.id}`
}

function projectRepoIds(project: Pick<Project, 'sourceRepoIds' | 'members'>): readonly string[] {
  return [
    ...(project.sourceRepoIds ?? []),
    ...(project.members ?? [])
      .map((member) => member?.repoId)
      .filter((repoId): repoId is string => typeof repoId === 'string')
  ]
}

function gitMemoryKey(identity: GitRemoteIdentity | null | undefined): string | null {
  if (!identity) {
    return null
  }
  // Both paths already lowercase the host: the URL normalizer and canonicalKeyNormalized.
  const canonical =
    normalizeGitRemoteUrl(identity.remoteUrl) ?? canonicalKeyNormalized(identity.canonicalKey)
  return canonical ? `git:${canonical}` : null
}

/** A saved `canonicalKey` (`host/path`) read back through the same normalization as a URL. */
function canonicalKeyNormalized(key: string | null | undefined): string | null {
  const trimmed = key?.trim() ?? ''
  if (!trimmed || isLocalFilesystemRemote(trimmed)) {
    return null
  }
  const stripped = trimmed.replace(/\/+$/, '').replace(/\.git$/, '')
  const separator = stripped.indexOf('/')
  if (separator <= 0 || separator === stripped.length - 1) {
    return null
  }
  const host = stripped.slice(0, separator).replace(/:\d+$/, '').toLowerCase()
  const path = stripped.slice(separator + 1)
  return host && path ? `${host}/${path}` : null
}
