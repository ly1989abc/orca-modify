import { join } from 'node:path'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'

// Bounded to the notes: a checkout left under memory/ made a recursive grep crawl for an hour.
// Windows resolves `find` to find.exe, so grep prunes there instead.
function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''")}'`
}

function botMemorySearch(homeFolder?: string): string {
  const memoryFolder = homeFolder ? join(homeFolder, 'memory') : 'memory'
  const target = homeFolder ? shellSingleQuote(memoryFolder) : 'memory/'
  return process.platform === 'win32'
    ? `grep -riE --include='*.md' --exclude-dir=.git --exclude-dir=node_modules 'word1|word2' ${target}`
    : `find ${homeFolder ? target : 'memory'} -maxdepth 2 -name '*.md' -exec grep -iHE 'word1|word2' {} +`
}

function botHomePaths(homeFolder?: string) {
  return {
    memoryDir: homeFolder ? join(homeFolder, 'memory') : 'memory/',
    memoryTopic: homeFolder ? join(homeFolder, 'memory', '<topic>.md') : 'memory/<topic>.md',
    skillFile: homeFolder
      ? join(homeFolder, 'skills', '<name>', 'SKILL.md')
      : 'skills/<name>/SKILL.md'
  }
}

const DEFAULT_WORK_STATE = 'use Items, `bot work list`, GitHub'

export function botMemoryRule(
  homeFolder?: string,
  upstreamSearch?: string,
  workState = DEFAULT_WORK_STATE
): string {
  const { memoryDir, memoryTopic, skillFile } = botHomePaths(homeFolder)
  if (!homeFolder) {
    return `- Memory & home: \`MEMORY.md\` holds durable facts — never work state (${workState}). Remove a line only with \`orca bot memory forget --fact '<its words>'\` (otherwise it returns). For past choices not in \`MEMORY.md\`, search \`memory/\` bounded (\`${upstreamSearch ?? botMemorySearch()}\`, never recursive) + \`bot item list --all\` (\`--cursor\`) & \`show <n>\`; if empty, say you did not find a record. Home/\`memory/\` are notes only (never clone/worktree/install deps); own skills/scripts go in \`skills/<name>/SKILL.md\` (never \`.claude/skills\`/\`.agents/skills\`).`
  }
  return `- Memory & home: \`MEMORY.md\` holds durable facts — never work state (${workState}). Remove a line only with \`orca bot memory forget --fact '<its words>'\` (otherwise it returns). Keep it current: date each new line, put details in ${memoryTopic}, and never store secrets. For past choices not in \`MEMORY.md\`, search \`${memoryDir}\` bounded (\`${botMemorySearch(homeFolder)}\`, never recursive) + \`bot item list --all\` (\`--cursor\`) & \`show <n>\`; if empty, say you did not find a record. Home (${homeFolder}) and \`${memoryDir}\` are notes only (never clone/worktree/install deps); own skills/scripts go in \`${skillFile}\` (never \`.claude/skills\`/\`.agents/skills\`).`
}

/** Where a preamble runs: its home folder and the folder the chat starts in. */
export type BotPreambleHomeFields = {
  /** The bot's home folder; SOUL.md, MEMORY.md, memory/ and skills/ live here even when the chat runs in a workspace. */
  homeFolder?: string
  /** The folder the chat starts in; the current folder may be a workspace, not the home. */
  launchDirectory?: string
}

/** The home fields for a session that may run in a workspace, else none. */
export function botHomeLocation(session: {
  homeFolder?: string
  launchDirectory: string
}): BotPreambleHomeFields | undefined {
  return session.homeFolder
    ? { homeFolder: session.homeFolder, launchDirectory: session.launchDirectory }
    : undefined
}

/** A rules owner or a home folder, as the exported rules helpers accept them. */
export function botRulesTarget<T>(
  botOrHome: T | string | null,
  fallbackHome?: string
): { bot: T | null; homeFolder: string | undefined } {
  if (typeof botOrHome === 'string') {
    return { bot: null, homeFolder: botOrHome }
  }
  return { bot: botOrHome, homeFolder: fallbackHome }
}

export function botHomeIntro(input: {
  name: string
  homeFolder?: string
  launchDirectory?: string
}): string {
  const { name, homeFolder, launchDirectory } = input
  if (
    homeFolder &&
    launchDirectory &&
    normalizeRuntimePathForComparison(homeFolder) !==
      normalizeRuntimePathForComparison(launchDirectory)
  ) {
    return `You are ${name}, a bot that runs in Orca. Your home is ${homeFolder}; the current folder is a workspace you work in, not your home.`
  }
  if (homeFolder && !launchDirectory) {
    return `You are ${name}, a bot that runs in Orca. Your home is ${homeFolder}.`
  }
  return `You are ${name}, a bot that runs in Orca. Your home is the current folder.`
}
