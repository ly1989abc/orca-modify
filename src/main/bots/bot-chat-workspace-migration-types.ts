import type { Bot } from '../../shared/bot-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'

export type BotChatTranscriptMove = { from: string; to: string }

export type ClaudeBucketRef = {
  projectsDir: string
  bucketName: string
  bucketDir: string
}

export type ClaudeSessionMoveResult = {
  movedAny: boolean
  movedTranscripts: number
  moves: BotChatTranscriptMove[]
  presentAtTargetMoves: BotChatTranscriptMove[]
  conflicts: { sourcePath: string; targetPath: string }[]
  failures: { stage: string; path?: string; error: string }[]
}

export type BotChatMigrationBot = Pick<
  Bot,
  'id' | 'hostId' | 'folder' | 'folderWorkspaceId' | 'workspace' | 'projectId'
>
export type BotChatMigrationWorkspace = Pick<
  FolderWorkspace,
  'id' | 'folderPath' | 'connectionId' | 'executionHostId'
>
export type BotChatMigrationProject = Pick<Project, 'id' | 'sourceRepoIds' | 'members'>
export type BotChatMigrationRepo = Pick<Repo, 'id' | 'path' | 'connectionId' | 'executionHostId'>

export type BotChatMigrationStore = {
  getBots?: () => readonly BotChatMigrationBot[]
  getBotsIncludingPending?: () => readonly BotChatMigrationBot[]
  getFolderWorkspace?: (id: string) => BotChatMigrationWorkspace | undefined
  getFolderWorkspaces?: () => readonly BotChatMigrationWorkspace[]
  getProjects?: () => readonly BotChatMigrationProject[]
  getRepos?: () => readonly BotChatMigrationRepo[]
}

export type BotChatMigrationRecordStore = {
  listRecords: () => readonly AgentSessionRecord[]
  repointLaunchDirectory: (
    sessionId: string,
    from: string | null,
    launchDirectory: string
  ) => Promise<AgentSessionRecord>
  readonly readOnly?: boolean
}

export type BotChatMigrationConflict = {
  sessionIdTail?: string
  sourcePath: string
  targetPath: string
}

export type BotChatMigrationFailure = {
  stage: 'scan' | 'transcript' | 'move' | 'inspect' | 'record-update' | 'memory' | 'invalidate'
  sessionIdTail?: string
  path?: string
  error: string
}

export type BotChatWorkspaceMigrationSummary = {
  botsScanned: number
  recordsScanned: number
  migratedRecords: number
  repairedRecords: number
  movedTranscripts: number
  movedMemoryFiles: number
  invalidationPairs: number
  changed: boolean
  skipped: Record<string, number>
  conflicts: BotChatMigrationConflict[]
  failures: BotChatMigrationFailure[]
}

export type BotChatWorkspaceMigrationDeps = {
  store: BotChatMigrationStore
  records: BotChatMigrationRecordStore
  /** Claude Code projects directories (`<config>/projects`) to move transcripts in. */
  claudeProjectsDirs: readonly string[]
  /** Current bot homes root; defaults to the profile's bots root. */
  botsRoot?: string
  /** Older bots root whose homes were repointed (e.g. `<userData>/bots`). */
  legacyBotsRoot?: string | null
  /** Whether a recorded owner PID is alive; defaults to a signal-0 probe. */
  isProcessAlive?: (pid: number) => boolean
  /** Called once with every transcript file that moved (old/new paths). */
  invalidateAiVault?: (moves: readonly BotChatTranscriptMove[]) => Promise<void>
}

export type BotChatMigrationHomePlan = {
  bot: BotChatMigrationBot
  home: string
  homeCandidates: string[]
  target?: string
  skipReason?: 'target-missing' | 'target-is-home'
}

export type BotChatMigrationBucketPair = {
  sourceHomes: string[]
  target: string
}

export type BotChatPinnedPlan =
  | { state: 'home' | 'target'; sourceHome: string }
  | { state: 'other' }
