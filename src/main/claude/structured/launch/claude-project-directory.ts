import { encodeClaudeProjectPath } from '../../../ai-vault/scanners/claude/claude-project-dir-encoding'

/** Claude Code names a session's project bucket from its launch cwd unless this env names it. */
export const CLAUDE_PROJECT_DIR_NAME_ENV = 'CLAUDE_CODE_PROJECT_DIR_NAME'

/** Claude Code ignores a project directory name longer than this or outside its safe alphabet. */
const CLAUDE_PROJECT_DIR_NAME_MAX_LENGTH = 64

const CLAUDE_PROJECT_DIR_NAME_PATTERN = /^[A-Za-z0-9_-]+$/

/** The project bucket name Claude Code would use for `projectDirectory`, or undefined when it cannot carry one. */
export function claudeProjectDirectoryName(
  projectDirectory: string | null | undefined
): string | undefined {
  const trimmed = projectDirectory?.trim()
  if (!trimmed) {
    return undefined
  }
  const name = encodeClaudeProjectPath(trimmed)
  return name.length <= CLAUDE_PROJECT_DIR_NAME_MAX_LENGTH &&
    CLAUDE_PROJECT_DIR_NAME_PATTERN.test(name)
    ? name
    : undefined
}

/** Env patch that files a worktree session and its auto memory under its project checkout. */
export function claudeProjectDirectoryEnvPatch(
  projectDirectory: string | null | undefined
): Record<string, string> {
  const name = claudeProjectDirectoryName(projectDirectory)
  return name ? { [CLAUDE_PROJECT_DIR_NAME_ENV]: name } : {}
}
