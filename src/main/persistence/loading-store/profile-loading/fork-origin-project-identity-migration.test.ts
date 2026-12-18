import { describe, expect, it } from 'vitest'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  applyForkOriginProjectIdentityMigration,
  planForkOriginProjectIdentityMigration
} from './fork-origin-project-identity-migration'

const OLD_PROJECT_ID = 'github:stablyai/orca'
const NEW_PROJECT_ID = 'github:ly1989abc/orca-modify'
const OLD_KEY = 'git:github.com/stablyai/orca'
const NEW_KEY = 'git:github.com/ly1989abc/orca-modify'

const OLD_IDENTITY = {
  canonicalKey: 'github.com/stablyai/orca',
  remoteName: 'upstream',
  remoteUrl: 'https://github.com/stablyai/orca.git'
} as const

const NEW_IDENTITY = {
  canonicalKey: 'github.com/ly1989abc/orca-modify',
  remoteName: 'origin',
  remoteUrl: 'https://github.com/ly1989abc/orca-modify.git'
} as const

function makeOldRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    id: 'r1',
    path: 'E:/works/orca-modify',
    displayName: 'Yard',
    badgeColor: '#111111',
    addedAt: 1,
    kind: 'git',
    upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' },
    gitRemoteIdentity: OLD_IDENTITY,
    ...overrides
  }
}

function makeOldProject(overrides: Partial<Project> = {}): Project {
  return {
    id: OLD_PROJECT_ID,
    displayName: 'Yard',
    badgeColor: '#111111',
    providerIdentity: { provider: 'github', owner: 'stablyai', repo: 'orca' },
    gitRemoteIdentity: OLD_IDENTITY,
    sourceRepoIds: ['r1'],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeState(overrides: Partial<PersistedState> = {}): PersistedState {
  const partial = {
    repos: [makeOldRepo()],
    projects: [makeOldProject()],
    projectHostSetups: [
      {
        id: 'r1',
        projectId: OLD_PROJECT_ID,
        hostId: 'local',
        repoId: 'r1',
        path: 'E:/works/orca-modify',
        displayName: 'Yard',
        kind: 'git',
        setupState: 'ready',
        setupMethod: 'legacy-repo',
        createdAt: 1,
        updatedAt: 1
      }
    ],
    folderWorkspaces: [{ id: 'fw1', projectGroupId: 'g1', projectId: OLD_PROJECT_ID }],
    worktreeMeta: { 'r1::w1': { projectId: OLD_PROJECT_ID, hostId: 'local', displayName: 'w1' } },
    automationRuns: [
      {
        id: 'run1',
        automationId: 'a1',
        runContext: {
          kind: 'workspace-run',
          projectId: OLD_PROJECT_ID,
          hostId: 'local',
          projectHostSetupId: 'r1',
          repoId: 'r1',
          path: 'E:/works/orca-modify'
        },
        sourceContext: {
          kind: 'task-source',
          provider: 'github',
          projectId: OLD_PROJECT_ID,
          hostId: 'local'
        }
      }
    ],
    bots: [
      {
        id: 'bot-yard',
        projectId: OLD_PROJECT_ID,
        hostProjects: [OLD_PROJECT_ID, 'github:ly1989abc/agentrouter'],
        memoryRole: 'lead'
      }
    ],
    ...overrides
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: migration only reads the listed profile fields in these unit cases.
  return partial as unknown as PersistedState
}

describe('planForkOriginProjectIdentityMigration', () => {
  it('maps the old upstream project to the fork project and plans its memory key', () => {
    const state = makeState()
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])

    expect(plan.projectRemaps).toEqual([
      { repoId: 'r1', fromProjectId: OLD_PROJECT_ID, toProjectId: NEW_PROJECT_ID }
    ])
    expect(plan.memoryKeyMigrations).toEqual([
      {
        fromKey: OLD_KEY,
        toKey: NEW_KEY,
        fromProjectId: OLD_PROJECT_ID,
        toProjectId: NEW_PROJECT_ID
      }
    ])
    // Planning leaves the state untouched.
    expect(state.repos[0]!.gitRemoteIdentity).toEqual(OLD_IDENTITY)
    expect(state.projects[0]!.id).toBe(OLD_PROJECT_ID)
  })

  it('keeps a manual memory key as-is while still re-keying the project', () => {
    const state = makeState({
      projects: [makeOldProject({ config: { memoryKey: 'yard' } })]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])

    expect(plan.projectRemaps).toHaveLength(1)
    expect(plan.memoryKeyMigrations).toEqual([])
  })
})

describe('applyForkOriginProjectIdentityMigration', () => {
  it('re-keys the project, setup, bot and persisted project references', () => {
    const state = makeState()
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)

    expect(outcome.changed).toBe(true)
    expect(outcome.affectedBotIds).toEqual(['bot-yard'])
    expect(state.repos[0]!.gitRemoteIdentity).toEqual(NEW_IDENTITY)

    expect(state.projects).toHaveLength(1)
    expect(state.projects[0]).toMatchObject({
      id: NEW_PROJECT_ID,
      displayName: 'Yard',
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' },
      gitRemoteIdentity: NEW_IDENTITY,
      sourceRepoIds: ['r1']
    })
    expect(state.projectHostSetups[0]!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.folderWorkspaces[0]!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.worktreeMeta['r1::w1']!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.automationRuns[0]!.runContext!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.automationRuns[0]!.sourceContext!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.bots![0]!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.bots![0]!.hostProjects).toEqual([NEW_PROJECT_ID, 'github:ly1989abc/agentrouter'])
    expect(state.bots![0]!.memoryRole).toBe('lead')
  })

  it('merges into an existing new-id project without losing user settings', () => {
    const state = makeState({
      projects: [
        makeOldProject({
          shortCode: 'YD',
          config: { envVars: { FROM: 'old' }, instructionsPath: 'AGENTS.md' }
        }),
        {
          id: NEW_PROJECT_ID,
          displayName: 'Yard Fork',
          badgeColor: '#222222',
          config: { envVars: { FROM: 'new' } },
          sourceRepoIds: ['r1'],
          createdAt: 1,
          updatedAt: 2
        }
      ]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    applyForkOriginProjectIdentityMigration(state, plan)

    expect(state.projects).toHaveLength(1)
    expect(state.projects[0]).toMatchObject({
      id: NEW_PROJECT_ID,
      displayName: 'Yard Fork',
      shortCode: 'YD',
      config: { envVars: { FROM: 'new' }, instructionsPath: 'AGENTS.md' },
      sourceRepoIds: ['r1'],
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' }
    })
  })

  it('creates the projected project when no old row exists', () => {
    const state = makeState({ projects: [] })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    applyForkOriginProjectIdentityMigration(state, plan)

    expect(state.projects.map((project) => project.id)).toEqual([NEW_PROJECT_ID])
    expect(state.projects[0]).toMatchObject({
      displayName: 'Yard',
      sourceRepoIds: ['r1'],
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' },
      gitRemoteIdentity: NEW_IDENTITY
    })
  })
})
