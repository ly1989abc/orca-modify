import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { migrateBotChatsOnStartup } from './bot-chat-workspace-startup'
import {
  bucketDir,
  cleanupMigrationFixtures,
  existsSync,
  makeBotHome,
  makeFixture,
  makeRecord,
  makeRecordStore,
  makeStore,
  makeTarget,
  mkdirSync,
  readFileSync,
  readdirSync,
  runMigration,
  writeFileSync,
  writeSessionFiles
} from './bot-chat-workspace-migration.test-fixture'
import type { BotChatTranscriptMove } from './bot-chat-workspace-migration'

afterEach(cleanupMigrationFixtures)

describe('migrateBotChatsToWorkspaces recovery and multi-bot', () => {
  it('moves only matching chats: old bot homes, user folders, non-folder locations and remote chats stay', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'current', 'current', {
      workspace: target
    })
    const oldHome = join(fixture.botsRoot, 'deleted-bot')
    mkdirSync(oldHome, { recursive: true })
    const oldRecord = makeRecord({
      sessionId: 'session-old-bot-1',
      workspaceId: 'folder:fw-deleted-bot',
      launchDirectory: oldHome
    })
    const userRecord = makeRecord({
      sessionId: 'session-user-folder-1',
      workspaceId: 'folder:fw-user-folder',
      launchDirectory: join(fixture.root, 'user-folder')
    })
    const worktreeRecord = makeRecord({
      sessionId: 'session-worktree-1',
      workspaceId: `folder:${workspace.id}`,
      workspaceKind: 'git-worktree',
      launchDirectory: home
    })
    const remoteRecord = makeRecord({
      sessionId: 'session-remote-1',
      workspaceId: `folder:${workspace.id}`,
      executionHostId: 'ssh:box',
      launchDirectory: home
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, oldHome), oldRecord.sessionId)
    const records = makeRecordStore([oldRecord, userRecord, worktreeRecord, remoteRecord])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(records.repointCalls).toEqual([])
    expect(
      existsSync(join(bucketDir(fixture.projectsDir, oldHome), `${oldRecord.sessionId}.jsonl`))
    ).toBe(true)
    expect(records.records.get(oldRecord.sessionId)).toBe(oldRecord)
    expect(records.records.get(userRecord.sessionId)).toBe(userRecord)
    expect(records.records.get(worktreeRecord.sessionId)).toBe(worktreeRecord)
    expect(records.records.get(remoteRecord.sessionId)).toBe(remoteRecord)
  })

  it('migrates a chat still pinned to the legacy bot home path', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const legacyBotsRoot = join(fixture.root, 'legacy-bots')
    const { bot, home, workspace } = makeBotHome(fixture, 'legacy', 'legacy', {
      workspace: target
    })
    const legacyHome = join(legacyBotsRoot, bot.folder)
    const record = makeRecord({
      sessionId: 'session-legacy-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: legacyHome
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, legacyHome), record.sessionId)
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      legacyBotsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
    expect(
      existsSync(join(bucketDir(fixture.projectsDir, target), `${record.sessionId}.jsonl`))
    ).toBe(true)
    expect(existsSync(bucketDir(fixture.projectsDir, legacyHome))).toBe(false)
    expect(home).not.toBe(legacyHome)
  })

  it('skips a chat whose recorded owner process is still alive, then migrates it next startup', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'active', 'active', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-active-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home,
      activePid: 777
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record])
    const store = makeStore({ bots: [bot], workspaces: [workspace] })

    const first = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      isProcessAlive: (pid) => pid === 777
    })

    expect(first.migratedRecords).toBe(0)
    expect(first.skipped['active-session']).toBe(1)
    expect(existsSync(join(sourceBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(home)

    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      isProcessAlive: () => false
    })

    expect(second.migratedRecords).toBe(1)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
  })

  it('moves sessions from several bots sharing one target bucket', async () => {
    const fixture = makeFixture()
    const repoPath = makeTarget(fixture.root, 'shared-project')
    const project = { id: 'project-shared', sourceRepoIds: ['repo-shared'], members: [] }
    const repos = [
      { id: 'repo-shared', path: repoPath, connectionId: null, executionHostId: 'local' as const }
    ]
    const first = makeBotHome(fixture, 'mr', 'mr', { projectId: 'project-shared' })
    const second = makeBotHome(fixture, 'deploy', 'deploy', { projectId: 'project-shared' })
    const third = makeBotHome(fixture, 'release', 'release', { projectId: 'project-shared' })
    const recordsList = [
      makeRecord({
        sessionId: 'session-shared-1',
        workspaceId: `folder:${first.workspace.id}`,
        launchDirectory: first.home
      }),
      makeRecord({
        sessionId: 'session-shared-2',
        workspaceId: `folder:${first.workspace.id}`,
        launchDirectory: first.home
      }),
      makeRecord({
        sessionId: 'session-shared-3',
        workspaceId: `folder:${second.workspace.id}`,
        launchDirectory: second.home
      }),
      makeRecord({
        sessionId: 'session-shared-4',
        workspaceId: `folder:${third.workspace.id}`,
        launchDirectory: third.home
      })
    ]
    for (const [index, record] of recordsList.entries()) {
      const owner = index < 2 ? first : index === 2 ? second : third
      writeSessionFiles(bucketDir(fixture.projectsDir, owner.home), record.sessionId)
    }
    const records = makeRecordStore(recordsList)

    const summary = await runMigration({
      store: makeStore({
        bots: [first.bot, second.bot, third.bot],
        workspaces: [first.workspace, second.workspace, third.workspace],
        projects: [project],
        repos
      }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(4)
    expect(summary.movedTranscripts).toBe(8)
    const targetBucket = bucketDir(fixture.projectsDir, repoPath)
    for (const record of recordsList) {
      expect(records.records.get(record.sessionId)?.launchDirectory).toBe(repoPath)
      expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
      expect(existsSync(join(targetBucket, record.sessionId, 'tool-results', 'result.txt'))).toBe(
        true
      )
    }
  })

  it('keeps files moved when the record update fails, and finishes the record on the next run', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'crash-update', 'crash-update', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-crash-update-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record], { failFirstUpdate: true })
    const store = makeStore({ bots: [bot], workspaces: [workspace] })

    const first = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(first.migratedRecords).toBe(0)
    expect(first.skipped['record-update-failed']).toBe(1)
    expect(first.failures).toHaveLength(1)
    expect(first.failures[0]?.stage).toBe('record-update')
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(existsSync(sourceBucket)).toBe(false)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(home)

    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(second.migratedRecords).toBe(1)
    expect(second.failures).toEqual([])
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
  })

  it('moves leftover transcripts when the record was already pointed at the target', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'crash-record', 'crash-record', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-crash-record-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: target
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)
    const store = makeStore({ bots: [bot], workspaces: [workspace] })

    const first = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(first.repairedRecords).toBe(1)
    expect(first.migratedRecords).toBe(0)
    expect(records.repointCalls).toEqual([])
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(existsSync(join(targetBucket, record.sessionId, 'subagents', 'sub.jsonl'))).toBe(true)
    expect(existsSync(sourceBucket)).toBe(false)
    expect(invalidateAiVault).toHaveBeenCalledTimes(1)

    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(second.repairedRecords).toBe(0)
    expect(second.skipped['already-migrated']).toBe(1)
    expect(invalidateAiVault).toHaveBeenCalledTimes(1)
  })

  it('completes a partially moved session folder on rerun', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'partial', 'partial', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-partial-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    mkdirSync(targetBucket, { recursive: true })
    writeFileSync(join(targetBucket, `${record.sessionId}.jsonl`), '{"moved":true}\n')
    mkdirSync(join(sourceBucket, record.sessionId, 'tool-results'), { recursive: true })
    writeFileSync(join(sourceBucket, record.sessionId, 'tool-results', 'result.txt'), 'tool output')
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
    expect(existsSync(join(targetBucket, record.sessionId, 'tool-results', 'result.txt'))).toBe(
      true
    )
    expect(existsSync(sourceBucket)).toBe(false)
  })

  it('does not update records when the store is read-only', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'readonly', 'readonly', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-readonly-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, home), record.sessionId)
    const records = makeRecordStore([record], { readOnly: true })

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.skipped['read-only']).toBe(1)
    expect(records.repointCalls).toEqual([])
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(home)
  })

  it('finds an existing target bucket spelled with different letter case on Windows', async () => {
    if (process.platform !== 'win32') {
      return
    }
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'case-variant', 'case-variant', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-case-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const targetBucketName = encodeClaudeProjectPath(target).toUpperCase()
    const targetBucket = join(fixture.projectsDir, targetBucketName)
    mkdirSync(targetBucket, { recursive: true })
    writeFileSync(join(targetBucket, 'keep.txt'), 'keep')
    writeSessionFiles(bucketDir(fixture.projectsDir, home), record.sessionId, { subdir: false })
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(readFileSync(join(targetBucket, 'keep.txt'), 'utf8')).toBe('keep')
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(readdirSync(fixture.projectsDir)).toHaveLength(1)
  })

  it('repairs leftover provider transcripts and memory for a record already pinned to the target', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'pinned-repair', 'pinned-repair', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-pinned',
      providerSessionIds: ['claude-provider-pinned'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: target
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, 'claude-provider-pinned')
    mkdirSync(join(sourceBucket, 'memory'), { recursive: true })
    writeFileSync(join(sourceBucket, 'memory', 'auto.md'), 'auto memory\n')
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)
    const store = makeStore({ bots: [bot], workspaces: [workspace] })

    const first = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(first.migratedRecords).toBe(0)
    expect(first.repairedRecords).toBe(1)
    expect(first.movedTranscripts).toBe(2)
    expect(first.movedMemoryFiles).toBe(1)
    expect(first.failures).toEqual([])
    expect(first.conflicts).toEqual([])
    expect(records.repointCalls).toEqual([])
    expect(existsSync(join(targetBucket, 'claude-provider-pinned.jsonl'))).toBe(true)
    expect(existsSync(join(targetBucket, 'claude-provider-pinned', 'subagents', 'sub.jsonl'))).toBe(
      true
    )
    expect(readFileSync(join(targetBucket, 'memory', 'auto.md'), 'utf8')).toBe('auto memory\n')
    expect(existsSync(sourceBucket)).toBe(false)
    expect(records.records.get(record.sessionId)).toBe(record)
    expect(invalidateAiVault).toHaveBeenCalledTimes(1)

    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(second.repairedRecords).toBe(0)
    expect(second.migratedRecords).toBe(0)
    expect(second.skipped['already-migrated']).toBe(1)
    expect(second.failures).toEqual([])
    expect(second.conflicts).toEqual([])
    expect(invalidateAiVault).toHaveBeenCalledTimes(1)
  })

  it('logs a summary and forwards conflicts to the structured logger at startup', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'logged', 'logged', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-logged-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, home), record.sessionId, { subdir: false })
    writeSessionFiles(bucketDir(fixture.projectsDir, target), record.sessionId, {
      subdir: false,
      body: 'target\n'
    })
    const records = makeRecordStore([record])
    const logger = { warn: vi.fn(), error: vi.fn() }
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)

    try {
      const summary = await migrateBotChatsOnStartup({
        store: makeStore({ bots: [bot], workspaces: [workspace] }),
        records,
        logger,
        botsRoot: fixture.botsRoot,
        legacyBotsRoot: null,
        claudeProjectsDirs: [fixture.projectsDir],
        invalidateAiVault: async () => undefined
      })

      expect(summary.conflicts).toHaveLength(1)
      expect(logger.warn).toHaveBeenCalledWith(
        'bot chat workspace migration finished with conflicts or failures',
        expect.objectContaining({
          scope: 'botChatWorkspaceMigration',
          conflicts: 1,
          failures: 0
        })
      )
      expect(info).toHaveBeenCalledWith(
        '[bots] bot chat workspace migration',
        expect.objectContaining({
          migratedRecords: 0,
          conflicts: 1,
          skipped: expect.objectContaining({ conflict: 1 })
        })
      )
    } finally {
      info.mockRestore()
    }
  })
})
