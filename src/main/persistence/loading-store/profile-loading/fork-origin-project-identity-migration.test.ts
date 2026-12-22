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

function makeState(overrides: Partial<Record<keyof PersistedState, unknown>> = {}): PersistedState {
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

  it('still re-keys old references when the repo identity was already enriched to origin', () => {
    const state = makeState({
      repos: [makeOldRepo({ gitRemoteIdentity: NEW_IDENTITY })]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])

    expect(plan.projectRemaps).toEqual([
      { repoId: 'r1', fromProjectId: OLD_PROJECT_ID, toProjectId: NEW_PROJECT_ID }
    ])
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)

    expect(outcome.changed).toBe(true)
    expect(state.projects[0]!.id).toBe(NEW_PROJECT_ID)
    expect(state.bots![0]!.hostProjects).toEqual([NEW_PROJECT_ID, 'github:ly1989abc/agentrouter'])
    expect(state.projectHostSetups[0]!.projectId).toBe(NEW_PROJECT_ID)
  })

  it('applies a precomputed plan even after the repo identity changed to origin', () => {
    const state = makeState()
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    state.repos[0]!.gitRemoteIdentity = NEW_IDENTITY
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)

    expect(outcome.changed).toBe(true)
    expect(state.projects[0]!.id).toBe(NEW_PROJECT_ID)
    expect(state.bots![0]!.projectId).toBe(NEW_PROJECT_ID)
  })

  it('discovers the old project from a surviving row when upstream metadata is absent', () => {
    const state = makeState({
      repos: [makeOldRepo({ upstream: undefined, gitRemoteIdentity: NEW_IDENTITY })],
      projects: [
        makeOldProject({
          id: 'github:parent/repo',
          providerIdentity: { provider: 'github', owner: 'parent', repo: 'repo' },
          gitRemoteIdentity: {
            canonicalKey: 'github.com/parent/repo',
            remoteName: 'origin',
            remoteUrl: 'https://github.com/parent/repo.git'
          }
        })
      ],
      bots: [
        {
          id: 'bot-yard',
          projectId: 'github:parent/repo',
          hostProjects: ['github:parent/repo'],
          memoryRole: 'lead'
        }
      ]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])

    expect(plan.projectRemaps).toEqual(
      expect.arrayContaining([
        { repoId: 'r1', fromProjectId: 'github:parent/repo', toProjectId: NEW_PROJECT_ID }
      ])
    )
    applyForkOriginProjectIdentityMigration(state, plan)
    expect(state.projects.map((project) => project.id)).toEqual([NEW_PROJECT_ID])
    expect(state.bots![0]!.hostProjects).toEqual([NEW_PROJECT_ID])
  })

  it('discovers the upstream old id from stale bot refs even after the old project row is gone', () => {
    const state = makeState({
      repos: [makeOldRepo({ gitRemoteIdentity: NEW_IDENTITY })],
      projects: []
    })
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
    applyForkOriginProjectIdentityMigration(state, plan)
    expect(state.projects.map((project) => project.id)).toEqual([NEW_PROJECT_ID])
    expect(state.bots![0]!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.bots![0]!.hostProjects).toEqual([NEW_PROJECT_ID, 'github:ly1989abc/agentrouter'])
  })

  it('preserves the old project for a non-migrating sibling repo when only a fork is re-keyed', () => {
    const state = makeState({
      repos: [
        makeOldRepo({ upstream: { owner: 'stablyai', repo: 'orca', host: 'github.com' } }),
        makeOldRepo({
          id: 'r2',
          path: 'E:/works/sib',
          displayName: 'Sibling',
          gitRemoteIdentity: undefined,
          upstream: undefined
        })
      ],
      projects: [
        makeOldProject({
          displayName: 'Shared Yard',
          shortCode: 'SH',
          config: { envVars: { A: '1' } },
          sourceRepoIds: ['r1', 'r2']
        })
      ],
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
        },
        {
          id: 'r2',
          projectId: OLD_PROJECT_ID,
          hostId: 'local',
          repoId: 'r2',
          path: 'E:/works/sib',
          displayName: 'Sibling',
          kind: 'git',
          setupState: 'ready',
          setupMethod: 'legacy-repo',
          createdAt: 1,
          updatedAt: 1
        }
      ],
      bots: [
        {
          id: 'bot-r1',
          projectId: OLD_PROJECT_ID,
          hostProjects: [OLD_PROJECT_ID],
          workspace: 'E:\\works\\orca-modify',
          memoryRole: 'lead'
        },
        {
          id: 'bot-r2',
          projectId: OLD_PROJECT_ID,
          hostProjects: [OLD_PROJECT_ID],
          workspace: 'E:\\works\\sib',
          memoryRole: 'lead'
        },
        {
          id: 'bot-unbound',
          projectId: OLD_PROJECT_ID,
          hostProjects: [OLD_PROJECT_ID],
          workspace: 'E:\\works\\elsewhere',
          memoryRole: 'lead'
        }
      ],
      worktreeMeta: {
        'r2::w2': {
          projectId: OLD_PROJECT_ID,
          projectHostSetupId: 'r2',
          hostId: 'local',
          displayName: 'w2'
        }
      },
      folderWorkspaces: [{ id: 'fw1', projectGroupId: 'g1', projectId: OLD_PROJECT_ID }]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])

    expect(plan.preservedOldProjectIds).toContain(OLD_PROJECT_ID)
    expect(plan.memoryKeyMigrations).toEqual([])
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)
    expect(outcome.changed).toBe(true)

    const oldRow = state.projects.find((project) => project.id === OLD_PROJECT_ID)
    const forkRow = state.projects.find((project) => project.id === NEW_PROJECT_ID)
    expect(oldRow).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      config: { envVars: { A: '1' } },
      sourceRepoIds: ['r2']
    })
    expect(forkRow).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      config: { envVars: { A: '1' } },
      sourceRepoIds: ['r1']
    })
    expect(state.projectHostSetups!.find((setup) => setup.repoId === 'r1')!.projectId).toBe(
      NEW_PROJECT_ID
    )
    expect(state.projectHostSetups!.find((setup) => setup.repoId === 'r2')!.projectId).toBe(
      OLD_PROJECT_ID
    )
    const bot = (id: string) => state.bots!.find((entry) => entry.id === id)!
    expect(bot('bot-r1')).toMatchObject({
      projectId: NEW_PROJECT_ID,
      hostProjects: [NEW_PROJECT_ID]
    })
    expect(bot('bot-r2')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(bot('bot-unbound')).toMatchObject({
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID]
    })
    expect(state.worktreeMeta['r2::w2']!.projectId).toBe(OLD_PROJECT_ID)
    expect(state.folderWorkspaces![0]!.projectId).toBe(OLD_PROJECT_ID)
  })

  it('excludes unmaterialized bot offer drafts from mirror-affected bots', () => {
    const draftBot = {
      id: 'bot-draft',
      projectId: OLD_PROJECT_ID,
      hostProjects: [OLD_PROJECT_ID],
      memoryRole: 'lead'
    }
    const state = makeState({
      botOfferDrafts: { 'bot-draft': draftBot }
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)

    expect(outcome.affectedBotIds).toEqual(['bot-yard'])
    expect(state.botOfferDrafts!['bot-draft']).toMatchObject({
      projectId: NEW_PROJECT_ID,
      hostProjects: [NEW_PROJECT_ID]
    })
  })

  it('adds the mapped repo to an existing target project (sourceRepoIds) and stays idempotent', () => {
    const state = makeState({
      projects: [
        {
          id: NEW_PROJECT_ID,
          displayName: 'Yard',
          badgeColor: '#222222',
          sourceRepoIds: ['other-repo'],
          createdAt: 1,
          updatedAt: 2
        }
      ]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY }
    ])
    const first = applyForkOriginProjectIdentityMigration(state, plan)
    expect(first.changed).toBe(true)
    expect(state.projects[0]).toMatchObject({
      id: NEW_PROJECT_ID,
      sourceRepoIds: ['other-repo', 'r1'],
      providerIdentity: { provider: 'github', owner: 'ly1989abc', repo: 'orca-modify' },
      gitRemoteIdentity: NEW_IDENTITY
    })

    const second = applyForkOriginProjectIdentityMigration(state, plan)
    expect(second.changed).toBe(false)
  })

  it('keeps user-set name/color/icon when the successor only carries projection defaults', () => {
    const defaultIcon = {
      type: 'image' as const,
      src: 'https://github.com/default.png',
      source: 'github' as const,
      label: 'default/repo'
    }
    const customIcon = {
      type: 'image' as const,
      src: 'https://github.com/custom.png',
      source: 'github' as const,
      label: 'custom/repo'
    }
    const state = makeState({
      repos: [makeOldRepo({ displayName: 'Yard', badgeColor: '#111111', repoIcon: defaultIcon })],
      projects: [
        makeOldProject({
          displayName: '用户改的 Yard',
          badgeColor: '#333333',
          repoIcon: customIcon
        }),
        {
          id: NEW_PROJECT_ID,
          displayName: 'Yard',
          badgeColor: '#111111',
          repoIcon: defaultIcon,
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

    expect(state.projects[0]).toMatchObject({
      id: NEW_PROJECT_ID,
      displayName: '用户改的 Yard',
      badgeColor: '#333333',
      repoIcon: customIcon
    })
  })

  it('splits a shared old project into distinct forks without losing settings or misbinding refs', () => {
    const secondIdentity = {
      canonicalKey: 'github.com/ly1989abc/orca-second',
      remoteName: 'origin' as const,
      remoteUrl: 'https://github.com/ly1989abc/orca-second.git'
    }
    const secondProjectId = 'github:ly1989abc/orca-second'
    const sharedProject = makeOldProject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      config: { envVars: { A: '1' } },
      sourceRepoIds: ['r1', 'r2']
    })
    const state = makeState({
      repos: [
        makeOldRepo({ id: 'r1', path: 'E:/works/r1', displayName: 'One' }),
        makeOldRepo({
          id: 'r2',
          path: 'E:/works/r2',
          displayName: 'Two',
          gitRemoteIdentity: {
            canonicalKey: 'github.com/stablyai/orca',
            remoteName: 'upstream',
            remoteUrl: 'https://github.com/stablyai/orca.git'
          }
        })
      ],
      projects: [sharedProject],
      projectHostSetups: [
        {
          id: 'r1',
          projectId: OLD_PROJECT_ID,
          hostId: 'local',
          repoId: 'r1',
          path: 'E:/works/r1',
          displayName: 'One',
          kind: 'git',
          setupState: 'ready',
          setupMethod: 'legacy-repo',
          createdAt: 1,
          updatedAt: 1
        },
        {
          id: 'r2',
          projectId: OLD_PROJECT_ID,
          hostId: 'local',
          repoId: 'r2',
          path: 'E:/works/r2',
          displayName: 'Two',
          kind: 'git',
          setupState: 'ready',
          setupMethod: 'legacy-repo',
          createdAt: 1,
          updatedAt: 1
        }
      ],
      worktreeMeta: {
        'r1::w1': {
          projectId: OLD_PROJECT_ID,
          projectHostSetupId: 'r1',
          hostId: 'local',
          displayName: 'w1'
        },
        'r2::w2': {
          projectId: OLD_PROJECT_ID,
          projectHostSetupId: 'r2',
          hostId: 'local',
          displayName: 'w2'
        }
      },
      bots: [
        {
          id: 'bot-r1',
          projectId: OLD_PROJECT_ID,
          hostProjects: [OLD_PROJECT_ID],
          workspace: 'E:\\works\\r1',
          memoryRole: 'lead'
        },
        {
          id: 'bot-r2',
          projectId: OLD_PROJECT_ID,
          hostProjects: [OLD_PROJECT_ID],
          workspace: 'E:\\works\\r2',
          memoryRole: 'lead'
        },
        {
          id: 'bot-shared',
          hostProjects: [OLD_PROJECT_ID],
          memoryRole: 'lead'
        }
      ],
      folderWorkspaces: [{ id: 'fw1', projectGroupId: 'g1', projectId: OLD_PROJECT_ID }]
    })
    const plan = planForkOriginProjectIdentityMigration(state, [
      { repoId: 'r1', identity: NEW_IDENTITY },
      { repoId: 'r2', identity: secondIdentity }
    ])

    expect(plan.projectRemaps).toEqual(
      expect.arrayContaining([
        { repoId: 'r1', fromProjectId: OLD_PROJECT_ID, toProjectId: NEW_PROJECT_ID },
        { repoId: 'r2', fromProjectId: OLD_PROJECT_ID, toProjectId: secondProjectId }
      ])
    )
    const outcome = applyForkOriginProjectIdentityMigration(state, plan)

    expect(outcome.warnings.some((warning) => warning.includes('split into'))).toBe(true)
    const first = state.projects.find((project) => project.id === NEW_PROJECT_ID)!
    const second = state.projects.find((project) => project.id === secondProjectId)!
    expect(first).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      config: { envVars: { A: '1' } },
      sourceRepoIds: ['r1']
    })
    expect(second).toMatchObject({
      displayName: 'Shared Yard',
      shortCode: 'SH',
      config: { envVars: { A: '1' } },
      sourceRepoIds: ['r2']
    })
    expect(state.projectHostSetups.find((setup) => setup.repoId === 'r1')!.projectId).toBe(
      NEW_PROJECT_ID
    )
    expect(state.projectHostSetups.find((setup) => setup.repoId === 'r2')!.projectId).toBe(
      secondProjectId
    )
    expect(state.worktreeMeta['r1::w1']!.projectId).toBe(NEW_PROJECT_ID)
    expect(state.worktreeMeta['r2::w2']!.projectId).toBe(secondProjectId)
    const botR1 = state.bots!.find((bot) => bot.id === 'bot-r1')!
    const botR2 = state.bots!.find((bot) => bot.id === 'bot-r2')!
    const botShared = state.bots!.find((bot) => bot.id === 'bot-shared')!
    expect(botR1).toMatchObject({ projectId: NEW_PROJECT_ID, hostProjects: [NEW_PROJECT_ID] })
    expect(botR2).toMatchObject({ projectId: secondProjectId, hostProjects: [secondProjectId] })
    expect(botShared.hostProjects).toEqual([NEW_PROJECT_ID, secondProjectId])
    expect(state.folderWorkspaces![0]!.projectId).toBe(NEW_PROJECT_ID)
  })
})
