import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { projectMemoryFolder } from '../../../shared/yard-memory/memory-fs'
import {
  createStore,
  makeProject,
  makeProjectHostSetup,
  makeRepo,
  writeDataFile
} from '../../persistence/persistence-test-harness'

export const OLD_PROJECT_ID = 'github:stablyai/orca'
export const NEW_PROJECT_ID = 'github:ly1989abc/orca-modify'
export const OLD_KEY = 'git:github.com/stablyai/orca'
export const NEW_KEY = 'git:github.com/ly1989abc/orca-modify'
export const OLD_HEADER =
  '> 项目身份：`git:github.com/stablyai/orca`（项目 `github:stablyai/orca`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'
export const NEW_HEADER =
  '> 项目身份：`git:github.com/ly1989abc/orca-modify`（项目 `github:ly1989abc/orca-modify`；仓库 `E:\\works\\orca-modify`，Orca fork）。\n'

export const FORK_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-modify',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
} as const

export function makeYardBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-yard',
    name: 'Yard项目TL',
    hostId: 'local',
    folder: 'yard-tl',
    folderWorkspaceId: 'fw-bot-yard',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    memoryRole: 'lead',
    hostProjects: [OLD_PROJECT_ID],
    projectId: OLD_PROJECT_ID,
    workspace: 'E:\\works\\orca-modify',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

export const FORK_A_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-a',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-a.git'
}
export const FORK_B_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-b',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-b.git'
}
export const FORK_A_PROJECT_ID = 'github:ly1989abc/orca-a'
export const FORK_B_PROJECT_ID = 'github:ly1989abc/orca-b'

export async function seedSharedForksFixture(input: {
  stateDir: string
  memoryRoot: string
}): Promise<ReturnType<typeof createStore>> {
  const { stateDir, memoryRoot } = input
  const oldIdentity = {
    canonicalKey: 'github.com/stablyai/orca',
    remoteName: 'upstream',
    remoteUrl: 'https://github.com/stablyai/orca.git'
  }
  const repos = [
    makeRepo({
      id: 'repo-a',
      path: 'E:/works/a',
      displayName: 'Shared Yard',
      badgeColor: '#333333',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: oldIdentity
    }),
    makeRepo({
      id: 'repo-b',
      path: 'E:/works/b',
      displayName: 'Shared Yard',
      badgeColor: '#333333',
      kind: 'git',
      upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
      gitRemoteIdentity: oldIdentity
    })
  ]
  const oldProject = makeProject({
    id: OLD_PROJECT_ID,
    displayName: 'Shared Yard',
    badgeColor: '#333333',
    providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
    gitRemoteIdentity: oldIdentity,
    shortCode: 'SH',
    config: { envVars: { X: '1' } },
    sourceRepoIds: ['repo-a', 'repo-b']
  })
  const setups = [
    makeProjectHostSetup({
      id: 'setup-a',
      projectId: OLD_PROJECT_ID,
      repoId: 'repo-a',
      hostId: 'local',
      path: repos[0]!.path,
      displayName: 'Fork A'
    }),
    makeProjectHostSetup({
      id: 'setup-b',
      projectId: OLD_PROJECT_ID,
      repoId: 'repo-b',
      hostId: 'local',
      path: repos[1]!.path,
      displayName: 'Fork B'
    })
  ]
  const bots = [
    makeYardBot({
      id: 'bot-a',
      name: 'Bot A',
      folder: 'bot-a',
      folderWorkspaceId: 'fw-a',
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID],
      workspace: 'E:\\works\\a'
    }),
    makeYardBot({
      id: 'bot-b',
      name: 'Bot B',
      folder: 'bot-b',
      folderWorkspaceId: 'fw-b',
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID],
      workspace: 'E:\\works\\b'
    }),
    makeYardBot({
      id: 'bot-unbound',
      name: 'Bot Unbound',
      folder: 'bot-unbound',
      folderWorkspaceId: 'fw-unbound',
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID],
      workspace: 'E:\\works\\elsewhere'
    })
  ]
  const base = getDefaultPersistedState(stateDir)
  writeDataFile({
    ...base,
    settings: {
      ...base.settings,
      memoryHost: null,
      forkOriginProjectIdentityMigrated: false
    },
    repos,
    projects: [oldProject],
    projectHostSetups: setups,
    bots
  })
  await mkdir(projectMemoryFolder(OLD_KEY, memoryRoot), { recursive: true })
  await writeFile(
    join(projectMemoryFolder(OLD_KEY, memoryRoot), 'MEMORY.md'),
    `${OLD_HEADER}- 共享事实\n`,
    'utf8'
  )
  return createStore()
}
