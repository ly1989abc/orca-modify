import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import type { ProfileStatePaths } from './core/profile-state-root'
import { migrateYardBotsRootAtLoad } from './yard-bots-root-migration'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function makeProjectGroup(parentPath: string): ProjectGroup {
  return {
    id: 'grp-bots',
    name: 'Bots',
    parentPath,
    parentGroupId: null,
    createdFrom: 'manual',
    tabOrder: 0,
    isCollapsed: false,
    color: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeFolderWorkspace(folderPath: string): FolderWorkspace {
  return {
    id: 'fw-tl',
    projectGroupId: 'grp-bots',
    name: 'tl',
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

function makeYardMigrationFixture(): {
  paths: ProfileStatePaths
  state: { projectGroups: ProjectGroup[]; folderWorkspaces: FolderWorkspace[] }
  oldRoot: string
  newRoot: string
} {
  const home = makeTempDir('orca-yard-migration-home-')
  const appData = join(home, 'AppData', 'Roaming')
  const userData = join(appData, 'yard')
  const oldRoot = join(userData, 'bots')
  mkdirSync(join(oldRoot, 'tl'), { recursive: true })
  writeFileSync(join(oldRoot, 'tl', 'SOUL.md'), 'soul of tl\n')
  return {
    paths: { userData, appData, home },
    state: {
      projectGroups: [makeProjectGroup(oldRoot)],
      folderWorkspaces: [makeFolderWorkspace(join(oldRoot, 'tl'))]
    },
    oldRoot,
    newRoot: join(home, '.yard', 'bots')
  }
}

describe('migrateYardBotsRootAtLoad', () => {
  it('moves bot homes into ~/.yard/bots and repoints the persisted records', () => {
    const { paths, state, oldRoot, newRoot } = makeYardMigrationFixture()

    expect(migrateYardBotsRootAtLoad(state, paths)).toBe(true)

    expect(existsSync(join(newRoot, 'tl', 'SOUL.md'))).toBe(true)
    expect(existsSync(join(oldRoot, 'tl'))).toBe(false)
    expect(state.projectGroups[0].parentPath).toBe(newRoot)
    expect(state.folderWorkspaces[0].folderPath).toBe(join(newRoot, 'tl'))
  })

  it('is idempotent: a second run changes nothing', () => {
    const { paths, state, newRoot } = makeYardMigrationFixture()

    expect(migrateYardBotsRootAtLoad(state, paths)).toBe(true)
    const groupAfterFirst = state.projectGroups[0].parentPath
    const workspaceAfterFirst = state.folderWorkspaces[0].folderPath

    expect(migrateYardBotsRootAtLoad(state, paths)).toBe(false)
    expect(state.projectGroups[0].parentPath).toBe(groupAfterFirst)
    expect(state.folderWorkspaces[0].folderPath).toBe(workspaceAfterFirst)
    expect(existsSync(join(newRoot, 'tl', 'SOUL.md'))).toBe(true)
  })

  it('never overwrites a target that already exists', () => {
    const { paths, state, newRoot } = makeYardMigrationFixture()

    mkdirSync(join(newRoot, 'tl'), { recursive: true })
    writeFileSync(join(newRoot, 'tl', 'SOUL.md'), 'preexisting soul\n')

    expect(migrateYardBotsRootAtLoad(state, paths)).toBe(true)

    // The preexisting target keeps its contents and its source stays put.
    expect(existsSync(join(newRoot, 'tl', 'SOUL.md'))).toBe(true)
    expect(existsSync(join(paths.userData, 'bots', 'tl', 'SOUL.md'))).toBe(true)
    // Records now point at the target that exists in ~/.yard/bots.
    expect(state.folderWorkspaces[0].folderPath).toBe(join(newRoot, 'tl'))
    expect(state.projectGroups[0].parentPath).toBe(newRoot)
  })

  it('keeps records pointing at the old root when the move failed and no target exists', () => {
    const { paths, state, oldRoot } = makeYardMigrationFixture()

    // Simulate a failed move: the legacy folder stays, nothing was moved to ~/.yard.
    mkdirSync(join(paths.home, '.yard'), { recursive: true })
    writeFileSync(join(paths.home, '.yard', 'bots'), 'a file blocking the folder move')

    expect(migrateYardBotsRootAtLoad(state, paths)).toBe(true)

    expect(existsSync(join(oldRoot, 'tl', 'SOUL.md'))).toBe(true)
    expect(state.projectGroups[0].parentPath).toBe(join(paths.home, '.yard', 'bots'))
    // The workspace record keeps the old absolute path, which still exists on disk.
    expect(state.folderWorkspaces[0].folderPath).toBe(join(oldRoot, 'tl'))
  })
})
