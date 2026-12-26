import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { makeTestBot } from './core/bot.test-fixture'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  agentSessionProviderHandleKey,
  claudeProviderHandle
} from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { applyAgentSessionRecordCommand } from '../runtime/agent-session/records/agent-session-record-command'
import {
  migrateBotChatsToWorkspaces,
  type BotChatMigrationProject,
  type BotChatMigrationRecordStore,
  type BotChatMigrationRepo,
  type BotChatMigrationStore,
  type BotChatTranscriptMove
} from './bot-chat-workspace-migration'

export { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, makeTestBot }

const tempDirs: string[] = []

export function cleanupMigrationFixtures(): void {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export type MigrationFixture = {
  root: string
  botsRoot: string
  projectsDir: string
}

export function makeFixture(): MigrationFixture {
  const root = mkdtempSync(join(tmpdir(), 'orca-bot-chat-migration-'))
  tempDirs.push(root)
  const botsRoot = join(root, 'yard-bots')
  const projectsDir = join(root, '.claude', 'projects')
  mkdirSync(botsRoot, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  return { root, botsRoot, projectsDir }
}

function makeWorkspace(id: string, folderPath: string): FolderWorkspace {
  return {
    id,
    projectGroupId: 'grp-bots',
    name: id,
    folderPath,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 1,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1
  }
}

export function makeBotHome(
  fixture: MigrationFixture,
  id: string,
  folder: string,
  overrides: Parameters<typeof makeTestBot>[0] = {}
): { bot: ReturnType<typeof makeTestBot>; home: string; workspace: FolderWorkspace } {
  const home = join(fixture.botsRoot, folder)
  mkdirSync(home, { recursive: true })
  const workspaceId = `fw-${id}`
  const workspace = makeWorkspace(workspaceId, home)
  const bot = makeTestBot({ id, folder, folderWorkspaceId: workspaceId, ...overrides })
  return { bot, home, workspace }
}

export function makeStore(args: {
  bots: ReturnType<typeof makeTestBot>[]
  workspaces: FolderWorkspace[]
  projects?: BotChatMigrationProject[]
  repos?: BotChatMigrationRepo[]
}): BotChatMigrationStore {
  const projects = args.projects ?? []
  const repos = args.repos ?? []
  return {
    getBots: () => args.bots,
    getFolderWorkspace: (id) => args.workspaces.find((entry) => entry.id === id),
    getFolderWorkspaces: () => args.workspaces,
    getProjects: () => projects,
    getRepos: () => repos
  }
}

export function makeTarget(root: string, name = 'workspace'): string {
  const target = join(root, name)
  mkdirSync(target, { recursive: true })
  return target
}

type MakeRecordOptions = {
  sessionId: string
  workspaceId: string
  launchDirectory?: string
  workspaceKind?: AgentSessionRecord['location']['workspaceKind']
  executionHostId?: AgentSessionRecord['location']['executionHostId']
  activePid?: number
  /** Claude provider session ids; defaults to `[sessionId]`, null leaves the chain empty. */
  providerSessionIds?: readonly string[] | null
}

function providerHandleChainFor(
  sessionId: string,
  providerSessionIds: readonly string[] | null | undefined
): AgentSessionProviderHandleLink[] {
  if (providerSessionIds === null) {
    return []
  }
  const ids = providerSessionIds ?? [sessionId]
  const links: AgentSessionProviderHandleLink[] = []
  for (const [index, providerSessionId] of ids.entries()) {
    const handle = claudeProviderHandle(providerSessionId, null)
    const mintedAtFence = 7 + index
    if (index === 0) {
      links.push({
        linkId: 'link-1',
        origin: 'created',
        mintedAtFence,
        observedAt: 1_000,
        handle
      })
      continue
    }
    const head = links.at(-1)!
    const resumed = head.handle.nativeId === providerSessionId
    links.push({
      linkId: `link-${index + 1}`,
      origin: resumed ? 'resumed' : 'forked',
      mintedAtFence,
      observedAt: 1_000 + index,
      handle,
      ...(resumed ? {} : { forkedFromKey: agentSessionProviderHandleKey(head.handle) })
    })
  }
  return links
}

export function makeRecord(options: MakeRecordOptions): AgentSessionRecord {
  const base = agentSessionRecordFixture(
    agentSessionLeaseFixture({
      sessionId: options.sessionId,
      ownerProcess: options.activePid
        ? { hostId: 'local', pid: options.activePid, processStartTimeMs: 1, spawnToken: 'tok' }
        : null,
      reservedSpawnToken: null,
      claimStatus: 'released',
      unreconciled: false
    })
  )
  return {
    ...base,
    providerHandleChain: providerHandleChainFor(options.sessionId, options.providerSessionIds),
    location: {
      executionHostId: options.executionHostId ?? 'local',
      wslDistro: null,
      workspaceId: options.workspaceId,
      workspaceKind: options.workspaceKind ?? 'folder'
    },
    ...(options.launchDirectory === undefined ? {} : { launchDirectory: options.launchDirectory })
  }
}

export type FakeRecordStore = BotChatMigrationRecordStore & {
  records: Map<string, AgentSessionRecord>
  repointCalls: { sessionId: string; from: string | null; to: string }[]
}

export function makeRecordStore(
  records: readonly AgentSessionRecord[],
  options: { failFirstUpdate?: boolean; readOnly?: boolean } = {}
): FakeRecordStore {
  const byId = new Map(records.map((record) => [record.sessionId, record]))
  const repointCalls: FakeRecordStore['repointCalls'] = []
  let remainingFailures = options.failFirstUpdate ? 1 : 0
  return {
    records: byId,
    repointCalls,
    readOnly: options.readOnly ?? false,
    listRecords: () => [...byId.values()],
    repointLaunchDirectory: async (sessionId, from, launchDirectory) => {
      repointCalls.push({ sessionId, from, to: launchDirectory })
      if (remainingFailures > 0) {
        remainingFailures -= 1
        throw new Error('simulated record update failure')
      }
      const current = byId.get(sessionId)
      if (!current) {
        throw new Error(`missing record ${sessionId}`)
      }
      const { record: next } = applyAgentSessionRecordCommand(current, {
        kind: 'launch-directory',
        launchDirectory,
        from,
        now: 9_000
      })
      byId.set(sessionId, next)
      return next
    }
  }
}

export function bucketDir(projectsDir: string, cwd: string): string {
  return join(projectsDir, encodeClaudeProjectPath(cwd))
}

export function writeSessionFiles(
  bucket: string,
  sessionId: string,
  options: { jsonl?: boolean; subdir?: boolean; body?: string } = {}
): void {
  mkdirSync(bucket, { recursive: true })
  if (options.jsonl !== false) {
    writeFileSync(
      join(bucket, `${sessionId}.jsonl`),
      options.body ?? `{"sessionId":"${sessionId}"}\n`
    )
  }
  if (options.subdir !== false) {
    mkdirSync(join(bucket, sessionId, 'tool-results'), { recursive: true })
    writeFileSync(join(bucket, sessionId, 'tool-results', 'result.txt'), 'tool output')
    mkdirSync(join(bucket, sessionId, 'subagents'), { recursive: true })
    writeFileSync(join(bucket, sessionId, 'subagents', 'sub.jsonl'), '{"type":"subagent"}\n')
  }
}

export function runMigration(args: {
  store: BotChatMigrationStore
  records: BotChatMigrationRecordStore
  projectsDir: string
  botsRoot: string
  legacyBotsRoot?: string | null
  isProcessAlive?: (pid: number) => boolean
  invalidateAiVault?: (moves: readonly BotChatTranscriptMove[]) => Promise<void>
}) {
  return migrateBotChatsToWorkspaces({
    store: args.store,
    records: args.records,
    claudeProjectsDirs: [args.projectsDir],
    botsRoot: args.botsRoot,
    legacyBotsRoot: args.legacyBotsRoot ?? null,
    isProcessAlive: args.isProcessAlive ?? (() => false),
    ...(args.invalidateAiVault ? { invalidateAiVault: args.invalidateAiVault } : {})
  })
}

export function makeInvalidator() {
  return vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)
}

export { vi }
