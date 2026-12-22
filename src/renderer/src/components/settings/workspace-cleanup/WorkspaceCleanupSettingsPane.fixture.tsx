import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { getDefaultWorkspaceCleanupRules } from '../../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { WorkspaceCleanupReport } from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { SettingsSection } from '../section-layout/SettingsSection'
import { WorkspaceCleanupActivitySection } from './workspace-cleanup-activity-section'
import { WorkspaceCleanupProtectionSection } from './workspace-cleanup-protection-section'
import { WorkspaceCleanupSettingsPane } from './WorkspaceCleanupSettingsPane'

const settings = {
  ...getDefaultSettings('/Users/test'),
  workspaceCleanupPolicy: { ...getDefaultWorkspaceCleanupRules(), merged: { enabled: true } }
}

const startedAt = Date.parse('2026-11-16T09:00:00.000Z')

const report: WorkspaceCleanupReport = {
  running: false,
  nextRunAt: startedAt + 60 * 60 * 1000,
  runs: [
    {
      id: 'run-1',
      trigger: 'hourly',
      startedAt,
      finishedAt: startedAt + 4_000,
      counts: { removed: 1, archived: 0, kept: 0, failed: 0 },
      freedBytes: 412_000_000,
      chatHistory: { deleted: 38, failed: 0, freedBytes: 214_000_000 },
      rows: [
        {
          worktreeId: 'app::/Users/test/orca/workspaces/app/login-form',
          repoId: 'app',
          repoName: 'app',
          displayName: 'login-form',
          branch: 'login-form',
          path: '/Users/test/orca/workspaces/app/login-form',
          outcome: 'removed',
          reason: 'merged',
          prNumber: 412,
          sizeBytes: 412_000_000
        }
      ]
    }
  ]
}

const botReasonReport: WorkspaceCleanupReport = {
  ...report,
  runs: [
    {
      ...report.runs[0],
      rows: [
        {
          worktreeId: 'app::/Users/test/orca/workspaces/app/bot-task',
          repoId: 'app',
          repoName: 'app',
          displayName: 'bot-task',
          branch: 'bot-task',
          path: '/Users/test/orca/workspaces/app/bot-task',
          outcome: 'removed',
          reason: 'bot-workspace',
          sizeBytes: 120_000_000
        }
      ]
    }
  ]
}

function setup(): void {
  Object.assign(window.api, {
    runtime: {
      ...window.api.runtime,
      call: async ({ method }: { method: string }) => ({
        id: 'fixture',
        ok: true,
        result: method === 'workspaceCleanup.report' ? report : { evaluatedAt: 0, rows: [] }
      })
    }
  })
}

function Pane({
  botRuleOnly = false,
  children
}: {
  botRuleOnly?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  const current = useAppStoreKey('settings')
  return (
    <div className="settings-view-shell px-4">
      <SettingsSection
        id="workspace-cleanup"
        title="Workspace Cleanup"
        description="Remove workspaces you're done with. Before removing anything, Orca checks again for unsaved work."
        forceVisible
      >
        <WorkspaceCleanupSettingsPane
          hostScope={{ target: { kind: 'local' }, available: true }}
          settings={current}
          updateSettings={(updates) =>
            useAppStore.setState((state) => ({ settings: { ...state.settings!, ...updates } }))
          }
          botRuleOnly={botRuleOnly}
        />
        {children}
      </SettingsSection>
    </div>
  )
}

export const withActivity = defineFixture({
  width: 760,
  store: { settings },
  setup,
  render: () => <Pane />
})

// Copy review for the bot worktree rename: the bot rule row, protection wording, and a bot reason.
export const botWorktreeCopy = defineFixture({
  width: 760,
  store: { settings },
  setup,
  render: () => (
    <Pane botRuleOnly>
      <WorkspaceCleanupProtectionSection
        keepIgnoredFiles={false}
        disabled={false}
        onToggleKeepIgnoredFiles={() => {}}
      />
      <WorkspaceCleanupActivitySection
        hostReport={{ state: 'ready', report: botReasonReport, readAt: startedAt }}
      />
    </Pane>
  )
})
