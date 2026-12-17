import { useState } from 'react'
import { Crown, FolderKanban, FolderOpen, KeyRound } from 'lucide-react'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { BotProjectMark } from '../BotProjectPicker'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

type BotProjectBindingGroupProps = {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}

const STANDALONE_VALUE = '__standalone__'

export function BotProjectBindingGroup({
  bot,
  update
}: BotProjectBindingGroupProps): React.JSX.Element {
  const t = useTranslate()
  const projects = useAppStore((state) => state.projects)
  const boundProject = projects.find((entry) => entry.id === bot.projectId) ?? null
  const declaredSecrets = boundProject?.config?.secretDeclarations ?? []
  const grantedSet = new Set(bot.projectSecretGrants ?? [])
  const [workspaceDraft, setWorkspaceDraft] = useState(bot.workspace ?? '')
  const [editingWorkspace, setEditingWorkspace] = useState(false)

  // Commit on blur or Enter; an empty value clears it, so chats run in the bot's home folder again.
  const commitWorkspace = (): void => {
    const next = workspaceDraft.trim()
    setEditingWorkspace(false)
    if (next === (bot.workspace ?? '')) {
      return
    }
    setWorkspaceDraft(next)
    void update({ workspace: next === '' ? null : next })
  }

  const startEditingWorkspace = (): void => {
    setWorkspaceDraft(bot.workspace ?? '')
    setEditingWorkspace(true)
  }

  const cancelWorkspaceEdit = (): void => {
    setWorkspaceDraft(bot.workspace ?? '')
    setEditingWorkspace(false)
  }

  const handleProjectChange = (value: string): void => {
    if (value === STANDALONE_VALUE) {
      void update({ projectId: null, projectSecretGrants: [] })
      return
    }
    // Reset secret grants when switching projects so secrets never carry over implicitly.
    void update({ projectId: value, projectSecretGrants: [] })
  }

  const handleToggleSecretGrant = (name: string): void => {
    const next = grantedSet.has(name)
      ? [...grantedSet].filter((entry) => entry !== name)
      : [...grantedSet, name]
    void update({ projectSecretGrants: next })
  }

  const hostProjectSet = new Set(bot.hostProjects ?? [])
  const hostsEveryProject = bot.memoryRole === 'root'
  const showsHostProjects = bot.memoryRole === 'lead' || hostsEveryProject

  // Unticking the last project sends [], which the host reads as leading none.
  const handleToggleHostProject = (projectId: string): void => {
    const next = hostProjectSet.has(projectId)
      ? (bot.hostProjects ?? []).filter((id) => id !== projectId)
      : [...(bot.hostProjects ?? []), projectId]
    void update({ hostProjects: next })
  }

  return (
    <SettingsInsetGroup title={t('bots.settingsView.project', 'Project')}>
      <SettingsInsetRow
        icon={boundProject ? <BotProjectMark project={boundProject} /> : <FolderKanban />}
        title={t('bots.settingsView.boundProject', 'Bound project')}
        detail={t(
          'bots.settingsView.boundProjectDetail',
          'Optional. Leave unset to keep this bot as a standalone folder bot.'
        )}
        wrapDetail
        wrapEnd="select"
        end={
          <Select
            value={boundProject ? boundProject.id : STANDALONE_VALUE}
            onValueChange={handleProjectChange}
          >
            <SelectTrigger size="xs" className="max-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={STANDALONE_VALUE}>
                {t('bots.settingsView.standaloneBot', 'None (standalone)')}
              </SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id} textValue={project.displayName}>
                  <span className="inline-flex items-center gap-2">
                    <BotProjectMark project={project} />
                    <span className="truncate">{project.displayName}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <SettingsInsetRow
        icon={<Crown />}
        title={t('bots.settingsView.memoryRoot', '全局主持人（Global host）')}
        detail={t(
          'bots.settingsView.memoryRootDetail',
          '唯一的全局 TL：维护所有项目的共享记忆索引与自己的 MEMORY.md。打开后其他全局主持人降为项目主持人。'
        )}
        wrapDetail
        end={
          <Switch
            size="compact"
            checked={bot.memoryRole === 'root'}
            aria-label={t('bots.settingsView.memoryRoot', '全局主持人（Global host）')}
            onCheckedChange={(checked) => void update({ memoryRole: checked ? 'root' : 'lead' })}
          />
        }
      />
      <SettingsInsetRow
        icon={<KeyRound />}
        title={t('bots.settingsView.memoryLead', '项目主持人（Project host）')}
        detail={t(
          'bots.settingsView.memoryLeadDetail',
          '主持人维护所负责项目的共享记忆索引；在下方勾选负责的项目。全局主持人天然负责所有项目。'
        )}
        wrapDetail
        end={
          <Switch
            size="compact"
            checked={bot.memoryRole === 'lead' || bot.memoryRole === 'root'}
            disabled={bot.memoryRole === 'root'}
            aria-label={t('bots.settingsView.memoryLead', '项目主持人（Project host）')}
            onCheckedChange={(checked) => void update({ memoryRole: checked ? 'lead' : 'worker' })}
          />
        }
      />
      {showsHostProjects
        ? projects.map((project) => (
            <SettingsInsetRow
              key={project.id}
              icon={<BotProjectMark project={project} />}
              title={project.displayName}
              end={
                <Checkbox
                  checked={hostProjectSet.has(project.id)}
                  disabled={hostsEveryProject}
                  aria-label={t('bots.settingsView.hostProjectToggle', '主持 {{name}}', {
                    name: project.displayName
                  })}
                  onCheckedChange={() => handleToggleHostProject(project.id)}
                />
              }
            />
          ))
        : null}
      {showsHostProjects && projects.length === 0 ? (
        <SettingsInsetRow
          icon={<FolderKanban />}
          muted
          title={t(
            'bots.settingsView.noHostProjects',
            '还没有项目；先在左侧添加一个项目再回来勾选'
          )}
        />
      ) : null}
      <SettingsInsetRow
        icon={<FolderOpen />}
        title={t('bots.settingsView.workspace', '工作区')}
        detail={
          !editingWorkspace && bot.workspace
            ? bot.workspace
            : t(
                'bots.settingsView.workspaceDetail',
                '留空跟随绑定项目的主仓库；未绑定项目的 bot 留空时在自己的主目录运行'
              )
        }
        wrapDetail
        wrapEnd="select"
        end={
          editingWorkspace ? (
            <Input
              className="max-w-64"
              value={workspaceDraft}
              placeholder="D:\\Works\\project"
              aria-label={t('bots.settingsView.workspace', '工作区')}
              autoFocus
              onChange={(event) => setWorkspaceDraft(event.currentTarget.value)}
              onBlur={commitWorkspace}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  commitWorkspace()
                } else if (event.key === 'Escape') {
                  cancelWorkspaceEdit()
                }
              }}
            />
          ) : (
            <Button
              variant="outline"
              size="xs"
              onClick={startEditingWorkspace}
              aria-label={t('bots.settingsView.changeWorkspace', '变更工作区')}
            >
              {t('bots.settingsView.changeWorkspace', '变更工作区')}
            </Button>
          )
        }
      />
      {boundProject && declaredSecrets.length > 0
        ? declaredSecrets.map((decl) => (
            <SettingsInsetRow
              key={decl.name}
              icon={<KeyRound />}
              title={decl.name}
              detail={
                decl.description ??
                t(
                  'bots.settingsView.secretGrantDetail',
                  'Allow this bot to use this project secret during owner-approved runs.'
                )
              }
              end={
                <Switch
                  size="compact"
                  checked={grantedSet.has(decl.name)}
                  aria-label={decl.name}
                  onCheckedChange={() => handleToggleSecretGrant(decl.name)}
                />
              }
            />
          ))
        : null}
    </SettingsInsetGroup>
  )
}
