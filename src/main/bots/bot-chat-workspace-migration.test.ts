import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findClaudeSessionFile } from '../native-chat/transcript-discovery/session-file-resolver-claude-probe'
import { resolveAgentSessionLaunchDirectory } from '../runtime/agent-session/launch/agent-session-launch-directory'
import { projectOfLaunchDirectory } from './bot-workspace-directory'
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
  runMigration,
  writeFileSync,
  writeSessionFiles
} from './bot-chat-workspace-migration.test-fixture'
import type { BotChatTranscriptMove } from './bot-chat-workspace-migration'

afterEach(cleanupMigrationFixtures)

describe('migrateBotChatsToWorkspaces', () => {
  it('moves a home-pinned chat to an explicit workspace and moves its transcript and session folder', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'yard-tl', 'yard', { workspace: target })
    const record = makeRecord({
      sessionId: 'session-explicit-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    const targetBucket = bucketDir(fixture.projectsDir, target)
    expect(summary.migratedRecords).toBe(1)
    expect(summary.movedTranscripts).toBe(2)
    expect(summary.failures).toEqual([])
    expect(summary.conflicts).toEqual([])
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(
      readFileSync(join(targetBucket, record.sessionId, 'tool-results', 'result.txt'), 'utf8')
    ).toBe('tool output')
    expect(existsSync(join(targetBucket, record.sessionId, 'subagents', 'sub.jsonl'))).toBe(true)
    expect(existsSync(sourceBucket)).toBe(false)

    const updated = records.records.get(record.sessionId)!
    expect(updated.launchDirectory).toBe(target)
    expect(updated.location).toEqual(record.location)
    expect(updated.provider).toBe(record.provider)
    expect(updated.updatedAt).toBe(9_000)

    await expect(
      findClaudeSessionFile(fixture.projectsDir, record.sessionId, { cwd: target })
    ).resolves.toBe(join(targetBucket, `${record.sessionId}.jsonl`))
    await expect(
      resolveAgentSessionLaunchDirectory(
        {
          store: { pinLaunchDirectory: vi.fn(async () => updated) },
          resolveWorkspacePath: vi.fn(async () => home)
        },
        updated
      )
    ).resolves.toBe(target)

    const pairs = invalidateAiVault.mock.calls.flatMap(([moves]) => moves)
    expect(pairs).toEqual(
      expect.arrayContaining([
        {
          from: join(sourceBucket, `${record.sessionId}.jsonl`),
          to: join(targetBucket, `${record.sessionId}.jsonl`)
        },
        {
          from: join(sourceBucket, record.sessionId, 'subagents', 'sub.jsonl'),
          to: join(targetBucket, record.sessionId, 'subagents', 'sub.jsonl')
        }
      ])
    )
  })

  it('moves a workspace-less bot to its bound project primary local repo', async () => {
    const fixture = makeFixture()
    const repoPath = makeTarget(fixture.root, 'digital-employees')
    const { bot, home, workspace } = makeBotHome(fixture, 'mr-reviewer', 'mr', {
      projectId: 'project-digital'
    })
    const record = makeRecord({
      sessionId: 'session-project-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, home), record.sessionId)
    const projects = [{ id: 'project-digital', sourceRepoIds: ['repo-main'], members: [] }]
    const repos = [
      { id: 'repo-main', path: repoPath, connectionId: null, executionHostId: 'local' as const }
    ]
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({
        bots: [bot],
        workspaces: [workspace],
        projects,
        repos
      }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(repoPath)
    expect(
      existsSync(join(bucketDir(fixture.projectsDir, repoPath), `${record.sessionId}.jsonl`))
    ).toBe(true)
    expect(projectOfLaunchDirectory(projects, repos, repoPath, 'local')).toBe('project-digital')
    expect(record.location).toEqual({
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: `folder:${workspace.id}`,
      workspaceKind: 'folder'
    })
  })

  it('skips a bot with no workspace or project, and one whose workspace is invalid', async () => {
    const fixture = makeFixture()
    const steward = makeBotHome(fixture, 'steward', 'steward')
    const invalid = makeBotHome(fixture, 'invalid', 'invalid', {
      workspace: join(fixture.root, 'does-not-exist')
    })
    const stewardRecord = makeRecord({
      sessionId: 'session-steward-1',
      workspaceId: `folder:${steward.workspace.id}`,
      launchDirectory: steward.home
    })
    const invalidRecord = makeRecord({
      sessionId: 'session-invalid-1',
      workspaceId: `folder:${invalid.workspace.id}`,
      launchDirectory: invalid.home
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, steward.home), stewardRecord.sessionId)
    writeSessionFiles(bucketDir(fixture.projectsDir, invalid.home), invalidRecord.sessionId)
    const records = makeRecordStore([stewardRecord, invalidRecord])

    const summary = await runMigration({
      store: makeStore({
        bots: [steward.bot, invalid.bot],
        workspaces: [steward.workspace, invalid.workspace]
      }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.skipped['target-missing']).toBe(2)
    expect(records.repointCalls).toEqual([])
    expect(records.records.get(stewardRecord.sessionId)?.launchDirectory).toBe(steward.home)
    expect(
      existsSync(
        join(bucketDir(fixture.projectsDir, steward.home), `${stewardRecord.sessionId}.jsonl`)
      )
    ).toBe(true)
    expect(
      existsSync(
        join(bucketDir(fixture.projectsDir, invalid.home), `${invalidRecord.sessionId}.jsonl`)
      )
    ).toBe(true)
  })

  it('skips a target that equals the bot home and a custom pinned directory', async () => {
    const fixture = makeFixture()
    const sameTarget = makeBotHome(fixture, 'same', 'same')
    sameTarget.bot.workspace = sameTarget.home
    const customHolder = makeBotHome(fixture, 'custom', 'custom', {
      workspace: makeTarget(fixture.root, 'custom-target')
    })
    const customPath = makeTarget(fixture.root, 'user-chosen-cwd')
    const sameRecord = makeRecord({
      sessionId: 'session-same-1',
      workspaceId: `folder:${sameTarget.workspace.id}`,
      launchDirectory: sameTarget.home
    })
    const customRecord = makeRecord({
      sessionId: 'session-custom-1',
      workspaceId: `folder:${customHolder.workspace.id}`,
      launchDirectory: customPath
    })
    writeSessionFiles(bucketDir(fixture.projectsDir, sameTarget.home), sameRecord.sessionId)
    writeSessionFiles(bucketDir(fixture.projectsDir, customHolder.home), customRecord.sessionId)
    const records = makeRecordStore([sameRecord, customRecord])

    const summary = await runMigration({
      store: makeStore({
        bots: [sameTarget.bot, customHolder.bot],
        workspaces: [sameTarget.workspace, customHolder.workspace]
      }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.skipped['target-is-home']).toBe(1)
    expect(summary.skipped['not-home-pinned']).toBe(1)
    expect(records.repointCalls).toEqual([])
    expect(records.records.get(sameRecord.sessionId)?.launchDirectory).toBe(sameTarget.home)
    expect(records.records.get(customRecord.sessionId)?.launchDirectory).toBe(customPath)
  })

  it('updates the record of a chat with no transcript without creating a bucket', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'no-transcript', 'no-transcript', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-no-file-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(summary.migratedRecords).toBe(1)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
    expect(existsSync(bucketDir(fixture.projectsDir, target))).toBe(false)
    expect(invalidateAiVault).not.toHaveBeenCalled()
  })

  it('still updates the record when the source transcript is gone but the target already has it', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'already-moved', 'already-moved', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-target-only-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(targetBucket, record.sessionId, { subdir: false, body: 'already there\n' })
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(summary.migratedRecords).toBe(1)
    expect(summary.movedTranscripts).toBe(0)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
    expect(readFileSync(join(targetBucket, `${record.sessionId}.jsonl`), 'utf8')).toBe(
      'already there\n'
    )
    expect(invalidateAiVault).toHaveBeenCalledTimes(1)
  })

  it('never overwrites an existing target transcript or session folder and keeps the source', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'conflict', 'conflict', {
      workspace: target
    })
    const homeRecord = makeRecord({
      sessionId: 'session-conflict-file-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const dirRecord = makeRecord({
      sessionId: 'session-conflict-dir-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, homeRecord.sessionId, { subdir: false, body: 'source\n' })
    writeSessionFiles(targetBucket, homeRecord.sessionId, { subdir: false, body: 'target\n' })
    mkdirSync(join(sourceBucket, dirRecord.sessionId), { recursive: true })
    writeFileSync(join(sourceBucket, dirRecord.sessionId, 'source.txt'), 'source dir')
    mkdirSync(join(targetBucket, dirRecord.sessionId), { recursive: true })
    writeFileSync(join(targetBucket, dirRecord.sessionId, 'target.txt'), 'target dir')
    const records = makeRecordStore([homeRecord, dirRecord])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.skipped['conflict']).toBe(2)
    expect(summary.conflicts).toHaveLength(2)
    expect(records.repointCalls).toEqual([])
    expect(readFileSync(join(sourceBucket, `${homeRecord.sessionId}.jsonl`), 'utf8')).toBe(
      'source\n'
    )
    expect(readFileSync(join(targetBucket, `${homeRecord.sessionId}.jsonl`), 'utf8')).toBe(
      'target\n'
    )
    expect(readFileSync(join(sourceBucket, dirRecord.sessionId, 'source.txt'), 'utf8')).toBe(
      'source dir'
    )
    expect(readFileSync(join(targetBucket, dirRecord.sessionId, 'target.txt'), 'utf8')).toBe(
      'target dir'
    )
  })

  it('is idempotent and leaves unrelated target files and memory untouched', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'idempotent', 'idempotent', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'session-idem-1',
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, record.sessionId)
    mkdirSync(join(sourceBucket, 'memory'), { recursive: true })
    writeFileSync(join(sourceBucket, 'memory', 'notes.md'), 'source notes\n')
    writeFileSync(join(sourceBucket, 'memory', 'new.md'), 'new memory\n')
    mkdirSync(join(targetBucket, 'memory'), { recursive: true })
    writeFileSync(join(targetBucket, 'other.jsonl'), '{"sessionId":"other"}\n')
    writeFileSync(join(targetBucket, 'memory', 'notes.md'), 'target notes\n')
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

    expect(first.migratedRecords).toBe(1)
    expect(first.movedMemoryFiles).toBe(1)
    expect(first.conflicts).toHaveLength(1)
    expect(first.conflicts[0]?.sourcePath).toBe(join(sourceBucket, 'memory', 'notes.md'))
    expect(readFileSync(join(targetBucket, 'other.jsonl'), 'utf8')).toBe('{"sessionId":"other"}\n')
    expect(readFileSync(join(targetBucket, 'memory', 'notes.md'), 'utf8')).toBe('target notes\n')
    expect(readFileSync(join(sourceBucket, 'memory', 'notes.md'), 'utf8')).toBe('source notes\n')
    expect(readFileSync(join(targetBucket, 'memory', 'new.md'), 'utf8')).toBe('new memory\n')
    expect(existsSync(join(sourceBucket, 'memory', 'new.md'))).toBe(false)
    expect(existsSync(join(sourceBucket, record.sessionId))).toBe(false)
    expect(existsSync(join(sourceBucket, `${record.sessionId}.jsonl`))).toBe(false)

    const recordAfterFirst = records.records.get(record.sessionId)
    const invalidationsAfterFirst = invalidateAiVault.mock.calls.length
    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(second.migratedRecords).toBe(0)
    expect(second.repairedRecords).toBe(0)
    expect(second.movedTranscripts).toBe(0)
    expect(second.conflicts).toEqual([])
    expect(second.failures).toEqual([])
    expect(second.skipped['already-migrated']).toBe(1)
    expect(second.changed).toBe(false)
    expect(records.records.get(record.sessionId)).toBe(recordAfterFirst)
    expect(invalidateAiVault.mock.calls.length).toBe(invalidationsAfterFirst)
  })
})

describe('migrateBotChatsToWorkspaces Claude provider session transcripts', () => {
  it('moves transcript files named by the Claude handle id when it differs from the Orca session id', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'provider-id', 'provider-id', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-1',
      providerSessionIds: ['claude-provider-1'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, 'claude-provider-1')
    const records = makeRecordStore([record])
    const invalidateAiVault = vi.fn(async (_moves: readonly BotChatTranscriptMove[]) => undefined)

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(summary.migratedRecords).toBe(1)
    expect(summary.movedTranscripts).toBe(2)
    expect(summary.failures).toEqual([])
    expect(summary.conflicts).toEqual([])
    expect(existsSync(join(targetBucket, 'claude-provider-1.jsonl'))).toBe(true)
    expect(readFileSync(join(targetBucket, 'claude-provider-1.jsonl'), 'utf8')).toBe(
      '{"sessionId":"claude-provider-1"}\n'
    )
    expect(
      readFileSync(join(targetBucket, 'claude-provider-1', 'tool-results', 'result.txt'), 'utf8')
    ).toBe('tool output')
    expect(existsSync(join(targetBucket, 'claude-provider-1', 'subagents', 'sub.jsonl'))).toBe(true)
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(false)
    expect(existsSync(sourceBucket)).toBe(false)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
    expect(invalidateAiVault.mock.calls.flatMap(([moves]) => moves)).toEqual(
      expect.arrayContaining([
        {
          from: join(sourceBucket, 'claude-provider-1.jsonl'),
          to: join(targetBucket, 'claude-provider-1.jsonl')
        },
        {
          from: join(sourceBucket, 'claude-provider-1', 'subagents', 'sub.jsonl'),
          to: join(targetBucket, 'claude-provider-1', 'subagents', 'sub.jsonl')
        }
      ])
    )
  })

  it('falls back to the Orca session id when the record has no provider handles', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'no-handles', 'no-handles', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-no-handles',
      providerSessionIds: null,
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(summary.movedTranscripts).toBe(2)
    expect(existsSync(join(targetBucket, `${record.sessionId}.jsonl`))).toBe(true)
    expect(existsSync(sourceBucket)).toBe(false)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)
  })

  it('moves every distinct Claude provider session id in the handle chain', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'multi-provider', 'multi-provider', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-multi',
      providerSessionIds: ['claude-provider-a', 'claude-provider-a', 'claude-provider-b'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, 'claude-provider-a')
    writeSessionFiles(sourceBucket, 'claude-provider-b')
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(1)
    expect(summary.movedTranscripts).toBe(4)
    expect(summary.failures).toEqual([])
    for (const providerId of ['claude-provider-a', 'claude-provider-b']) {
      expect(existsSync(join(targetBucket, `${providerId}.jsonl`))).toBe(true)
      expect(existsSync(join(targetBucket, providerId, 'subagents', 'sub.jsonl'))).toBe(true)
    }
    expect(existsSync(sourceBucket)).toBe(false)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)

    const second = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(second.migratedRecords).toBe(0)
    expect(second.repairedRecords).toBe(0)
    expect(second.movedTranscripts).toBe(0)
    expect(second.skipped['already-migrated']).toBe(1)
  })

  it('leaves every provider session unmoved and the record unchanged when one conflicts', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'multi-conflict', 'multi-conflict', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-conflict',
      providerSessionIds: ['claude-provider-a', 'claude-provider-b'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, 'claude-provider-a')
    writeSessionFiles(sourceBucket, 'claude-provider-b')
    writeSessionFiles(targetBucket, 'claude-provider-b', { subdir: false, body: 'target b\n' })
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.movedTranscripts).toBe(0)
    expect(summary.skipped['conflict']).toBe(1)
    expect(summary.conflicts).toHaveLength(1)
    expect(summary.conflicts[0]?.sourcePath).toBe(join(sourceBucket, 'claude-provider-b.jsonl'))
    expect(records.repointCalls).toEqual([])
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(home)
    expect(existsSync(join(sourceBucket, 'claude-provider-a.jsonl'))).toBe(true)
    expect(existsSync(join(sourceBucket, 'claude-provider-a', 'subagents', 'sub.jsonl'))).toBe(true)
    expect(existsSync(join(targetBucket, 'claude-provider-a.jsonl'))).toBe(false)
    expect(readFileSync(join(targetBucket, 'claude-provider-b.jsonl'), 'utf8')).toBe('target b\n')
  })

  it('skips an unsafe Claude provider session id without touching files or the record', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'unsafe-provider', 'unsafe-provider', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-unsafe',
      providerSessionIds: ['../outside'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    writeSessionFiles(sourceBucket, record.sessionId)
    const records = makeRecordStore([record])

    const summary = await runMigration({
      store: makeStore({ bots: [bot], workspaces: [workspace] }),
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot
    })

    expect(summary.migratedRecords).toBe(0)
    expect(summary.skipped['unsafe-session-id']).toBe(1)
    expect(summary.failures).toEqual([
      expect.objectContaining({
        stage: 'transcript',
        error: 'unsafe provider session id for a transcript path'
      })
    ])
    expect(records.repointCalls).toEqual([])
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(home)
    expect(existsSync(join(sourceBucket, `${record.sessionId}.jsonl`))).toBe(true)
  })

  it('merges old bot home memory on the provider session path without overwriting conflicts', async () => {
    const fixture = makeFixture()
    const target = makeTarget(fixture.root)
    const { bot, home, workspace } = makeBotHome(fixture, 'provider-memory', 'provider-memory', {
      workspace: target
    })
    const record = makeRecord({
      sessionId: 'orca-session-memory',
      providerSessionIds: ['claude-provider-memory'],
      workspaceId: `folder:${workspace.id}`,
      launchDirectory: home
    })
    const sourceBucket = bucketDir(fixture.projectsDir, home)
    const targetBucket = bucketDir(fixture.projectsDir, target)
    writeSessionFiles(sourceBucket, 'claude-provider-memory')
    mkdirSync(join(sourceBucket, 'memory'), { recursive: true })
    writeFileSync(join(sourceBucket, 'memory', 'notes.md'), 'source notes\n')
    writeFileSync(join(sourceBucket, 'memory', 'auto.md'), 'auto memory\n')
    mkdirSync(join(targetBucket, 'memory'), { recursive: true })
    writeFileSync(join(targetBucket, 'memory', 'notes.md'), 'target notes\n')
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

    expect(first.migratedRecords).toBe(1)
    expect(first.movedTranscripts).toBe(2)
    expect(first.movedMemoryFiles).toBe(1)
    expect(first.conflicts).toEqual([
      expect.objectContaining({
        sourcePath: join(sourceBucket, 'memory', 'notes.md'),
        targetPath: join(targetBucket, 'memory', 'notes.md')
      })
    ])
    expect(existsSync(join(targetBucket, 'claude-provider-memory.jsonl'))).toBe(true)
    expect(readFileSync(join(targetBucket, 'memory', 'notes.md'), 'utf8')).toBe('target notes\n')
    expect(readFileSync(join(sourceBucket, 'memory', 'notes.md'), 'utf8')).toBe('source notes\n')
    expect(readFileSync(join(targetBucket, 'memory', 'auto.md'), 'utf8')).toBe('auto memory\n')
    expect(existsSync(join(sourceBucket, 'memory', 'auto.md'))).toBe(false)
    expect(records.records.get(record.sessionId)?.launchDirectory).toBe(target)

    const invalidationsAfterFirst = invalidateAiVault.mock.calls.length
    const second = await runMigration({
      store,
      records,
      projectsDir: fixture.projectsDir,
      botsRoot: fixture.botsRoot,
      invalidateAiVault
    })

    expect(second.migratedRecords).toBe(0)
    expect(second.repairedRecords).toBe(0)
    expect(second.movedMemoryFiles).toBe(0)
    expect(second.conflicts).toEqual([])
    expect(second.failures).toEqual([])
    expect(second.skipped['already-migrated']).toBe(1)
    expect(second.changed).toBe(false)
    expect(invalidateAiVault.mock.calls.length).toBe(invalidationsAfterFirst)
  })
})
