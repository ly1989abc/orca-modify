import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { claudeProviderHandle } from '#shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import {
  encodeClaudeProjectPath,
  encodeClaudeProjectPaths
} from '../../../ai-vault/scanners/claude/claude-project-dir-encoding'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { createClaudeStructuredLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition.test-support'
import { structuredSessionProjectDirectory } from '../../../runtime/agent-session/launch/structured-session-project-directory'
import { resolveAdmittedClaudeTranscriptPath } from '../../transcripts/claude-at-rest-history-resolve'
import { buildClaudeChildProcessEnv } from '../../child-process/claude-child-process-environment'
import { claudeSessionIdForOrcaSession } from '../lifecycle/claude-structured-session-id'
import { CLAUDE_PROJECT_DIR_NAME_ENV, claudeProjectDirectoryName } from './claude-project-directory'

const PROVIDER_SESSION = '5cb2acdc-b8f7-42d0-a39f-296b59100b52'
const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function tempRoot(): Promise<{
  root: string
  project: string
  worktree: string
  claudeDir: string
}> {
  const root = await mkdtemp(join(tmpdir(), 'claude-worktree-project-'))
  roots.push(root)
  const project = 'E:/works/orca-modify'
  const worktree = join(root, 'worktrees', 'lane')
  const claudeDir = join(root, 'claude-home')
  await mkdir(worktree, { recursive: true })
  await mkdir(claudeDir, { recursive: true })
  return { root, project, worktree, claudeDir }
}

function workerRecord(
  paths: { worktree: string; claudeDir: string },
  options: { workspaceId?: string } = {}
) {
  return agentSessionRecordFixture({
    sessionId: 'worker-session',
    location: {
      workspaceId: options.workspaceId ?? `repo-1::${paths.worktree}`,
      workspaceKind: 'git-worktree'
    },
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: paths.claudeDir },
    options: { model: 'model-a' }
  })
}

function resolverFor(input: {
  record: ReturnType<typeof workerRecord>
  worktree: string
  project: string
  isWorkerSession?: boolean
  inheritedEnv?: Record<string, string>
}) {
  const handle = claudeProviderHandle(PROVIDER_SESSION, null)
  const record = {
    ...input.record,
    providerHandleChain: [
      { linkId: 'link-1', origin: 'created' as const, mintedAtFence: 1, observedAt: 1, handle }
    ]
  }
  const resolve = createClaudeStructuredLaunchResolver({
    store: { getRecord: () => record, pinLaunchDirectory: async () => record },
    resolveWorkspacePath: async () => input.worktree,
    resolveProjectDirectory: async (candidate) =>
      structuredSessionProjectDirectory(candidate, {
        getRepo: () => ({ path: input.project, kind: 'git' }),
        isWorkerSession: input.isWorkerSession ?? true,
        reuseProjectChatCwd: false
      }),
    resolveInheritedEnv: async () => ({ PATH: '/usr/bin:/bin', ...input.inheritedEnv }),
    resolveToolServers: async () => SessionMcpTools.none,
    resolveLaunchArgs: () => [],
    resolveCommand: async () => ({ command: '/usr/bin/claude', prefixArgs: [] }),
    resolveAuthPolicy: () => ({ account: 'system' })
  })
  return () =>
    resolve({
      identity: {
        sessionId: record.sessionId,
        workspaceId: record.location.workspaceId,
        hostId: 'local',
        agent: 'claude',
        providerHandle: handle
      }
    })
}

it('runs a worktree worker in the worktree while filing its Claude transcript under the project checkout', async () => {
  const paths = await tempRoot()
  const bucketDir = join(paths.claudeDir, 'projects', encodeClaudeProjectPaths(paths.project)[0]!)
  await mkdir(bucketDir, { recursive: true })
  await writeFile(join(bucketDir, `${PROVIDER_SESSION}.jsonl`), '{}\n')
  const record = workerRecord(paths)

  const launch = await resolverFor({
    record,
    worktree: paths.worktree,
    project: paths.project
  })()

  expect(launch.cwd).toBe(paths.worktree)
  expect(launch.env?.[CLAUDE_PROJECT_DIR_NAME_ENV]).toBe(encodeClaudeProjectPath(paths.project))
  expect(launch.options.resume).toBe(PROVIDER_SESSION)
  expect(launch.options.sessionId).toBeUndefined()
  expect(
    existsSync(join(paths.claudeDir, 'projects', encodeClaudeProjectPath(paths.worktree)))
  ).toBe(false)
})

it('strips an inherited project bucket name from a launch that files under its own folder', async () => {
  const paths = await tempRoot()
  const record = workerRecord(paths)
  const launch = await resolverFor({
    record,
    worktree: paths.worktree,
    project: paths.project,
    isWorkerSession: false,
    inheritedEnv: { [CLAUDE_PROJECT_DIR_NAME_ENV]: 'stale-host-bucket' }
  })()

  expect(launch.envToDelete).toContain(CLAUDE_PROJECT_DIR_NAME_ENV)
  const childEnv = buildClaudeChildProcessEnv(launch.env, {
    envToDelete: launch.envToDelete
  })
  expect(childEnv[CLAUDE_PROJECT_DIR_NAME_ENV]).toBeUndefined()
})

it('leaves a non-worker worktree chat on its own bucket unless reuseProjectChatCwd is on', async () => {
  const paths = await tempRoot()
  const record = workerRecord(paths)
  const launch = await resolverFor({
    record,
    worktree: paths.worktree,
    project: paths.project,
    isWorkerSession: false
  })()

  expect(launch.env?.[CLAUDE_PROJECT_DIR_NAME_ENV]).toBeUndefined()
})

it('checks a fresh worker session id against the project bucket before launching', async () => {
  const paths = await tempRoot()
  const providerSessionId = claudeSessionIdForOrcaSession('worker-session')
  const bucketDir = join(paths.claudeDir, 'projects', encodeClaudeProjectPath(paths.project))
  await mkdir(bucketDir, { recursive: true })
  await writeFile(join(bucketDir, `${providerSessionId}.jsonl`), '{}\n')
  const record = workerRecord(paths)
  const resolve = createClaudeStructuredLaunchResolver({
    store: { getRecord: () => record, pinLaunchDirectory: async () => record },
    resolveWorkspacePath: async () => paths.worktree,
    resolveProjectDirectory: async (candidate) =>
      structuredSessionProjectDirectory(candidate, {
        getRepo: () => ({ path: paths.project, kind: 'git' }),
        isWorkerSession: true,
        reuseProjectChatCwd: false
      }),
    resolveInheritedEnv: async () => ({ PATH: '/usr/bin:/bin' }),
    resolveToolServers: async () => SessionMcpTools.none,
    resolveLaunchArgs: () => [],
    resolveCommand: async () => ({ command: '/usr/bin/claude', prefixArgs: [] }),
    resolveAuthPolicy: () => ({ account: 'system' })
  })
  const launch = await resolve({
    identity: {
      sessionId: record.sessionId,
      workspaceId: record.location.workspaceId,
      hostId: 'local',
      agent: 'claude',
      providerHandle: null
    }
  })

  expect(launch.options.resume).toBe(providerSessionId)
  expect(launch.options.sessionId).toBeUndefined()
})

it('keeps the transcript and project memory visible after the worktree is removed, and a new worktree reuses them', async () => {
  const paths = await tempRoot()
  const bucketDir = join(paths.claudeDir, 'projects', encodeClaudeProjectDir(paths.project))
  await mkdir(join(bucketDir, 'memory'), { recursive: true })
  await writeFile(join(bucketDir, `${PROVIDER_SESSION}.jsonl`), '{}\n')
  await writeFile(join(bucketDir, 'memory', 'note.md'), '# project note\n')
  const record = workerRecord(paths)
  const deps = {
    getRepo: () => ({ path: paths.project, kind: 'git' as const }),
    isWorkerSession: true,
    reuseProjectChatCwd: false
  }

  await rm(paths.worktree, { recursive: true, force: true })

  const projectDirectory = structuredSessionProjectDirectory(record, deps)
  expect(projectDirectory).toBe(paths.project)
  const resolved = await resolveAdmittedClaudeTranscriptPath(
    paths.claudeDir,
    PROVIDER_SESSION,
    projectDirectory ?? undefined,
    new AbortController().signal
  )
  expect(resolved.kind).toBe('found')
  expect(resolved.kind === 'found' && resolved.transcriptPath).toContain(
    encodeClaudeProjectDir(paths.project)
  )
  expect(existsSync(join(bucketDir, 'memory', 'note.md'))).toBe(true)

  const nextWorktree = workerRecord(
    { ...paths, worktree: join(paths.root, 'worktrees', 'next-lane') },
    { workspaceId: `repo-1::${join(paths.root, 'worktrees', 'next-lane')}` }
  )
  const nextProjectDirectory = structuredSessionProjectDirectory(nextWorktree, deps)
  expect(claudeProjectDirectoryName(nextProjectDirectory ?? undefined)).toBe(
    claudeProjectDirectoryName(paths.project)
  )
})

function encodeClaudeProjectDir(path: string): string {
  return encodeClaudeProjectPath(path)
}
