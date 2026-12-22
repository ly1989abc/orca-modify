import { describe, expect, it } from 'vitest'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { createNativeChatComposerWorkspaceSelector } from './native-chat-composer-workspace'
import type { AppState } from '@/store/types'

const HOME_PATH = 'C:\\bots\\tl-home'
const HOME_WORKTREE_ID = `repo-home::${HOME_PATH}`
const PROJECT_PATH = 'D:\\Works\\proj'
const PROJECT_WORKTREE_ID = `repo-proj::${PROJECT_PATH}`

function composerState(launchDirectory: string | null): AppState {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  return {
    unifiedTabsByWorktree: {
      [HOME_WORKTREE_ID]: [
        {
          id: 'chat-tab-1',
          entityId: 'session-1',
          contentType: 'agent-session',
          agentSessionAgent: 'claude'
        }
      ]
    },
    structuredSessionLaunchDirectoryByTabId: launchDirectory
      ? { 'chat-tab-1': { sessionId: 'session-1', launchDirectory } }
      : {},
    repos: [],
    worktreesByRepo: {
      'repo-home': [
        makeWorktree({
          id: HOME_WORKTREE_ID,
          repoId: 'repo-home',
          path: HOME_PATH,
          displayName: '数字员工平台TL'
        })
      ],
      'repo-proj': [
        makeWorktree({
          id: PROJECT_WORKTREE_ID,
          repoId: 'repo-proj',
          path: PROJECT_PATH,
          displayName: 'proj',
          branch: 'refs/heads/main',
          isMainWorktree: true
        })
      ]
    },
    folderWorkspaces: [],
    detectedWorktreesByRepo: {},
    floatingWorkspacePath: null,
    projectGroups: [],
    runtimeEnvironments: []
  } as unknown as AppState
}

describe('composer footer workspace chip', () => {
  it('shows the launch directory catalog row when a chat runs outside its home workspace', () => {
    const select = createNativeChatComposerWorkspaceSelector('chat-tab-1')
    expect(select(composerState(PROJECT_PATH))).toMatchObject({
      checkout: 'proj',
      kind: 'main',
      path: PROJECT_PATH,
      worktreeId: PROJECT_WORKTREE_ID,
      branch: 'refs/heads/main'
    })
  })

  it('falls back to the launch directory folder name when no catalog row owns it', () => {
    const select = createNativeChatComposerWorkspaceSelector('chat-tab-1')
    expect(select(composerState('D:\\Works\\other'))).toMatchObject({
      checkout: 'other',
      kind: 'folder',
      path: 'D:\\Works\\other'
    })
  })

  it('keeps the workspace row when the launch directory stays inside the workspace', () => {
    const select = createNativeChatComposerWorkspaceSelector('chat-tab-1')
    expect(select(composerState(`${HOME_PATH}\\subfolder`))).toMatchObject({
      checkout: '数字员工平台TL',
      path: HOME_PATH,
      worktreeId: HOME_WORKTREE_ID
    })
  })
})
