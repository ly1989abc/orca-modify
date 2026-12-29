import type { Bot } from '../../shared/bot-types'
import type { Repo } from '../../shared/repository/repo-types'
import {
  botWorkChoices,
  type BotWorkChoiceDefaults
} from '../../shared/bots/settings/bot-work-choices'
import {
  getBotProjectDisabledSkills,
  mergeBotEffectiveSkillRepoIds,
  type BotProjectRuntimeEnvStore
} from './workspaces/bot-project-runtime-env'
import { botLinkedSkillsFolder, linkedSkillProjects } from './skills/bot-skill-projects'

type SkillsSyncStore = BotProjectRuntimeEnvStore & {
  getRepos: () => readonly Repo[]
  getSettings?: () => BotWorkChoiceDefaults
}

/** Brings the bot's linked-skills folder up to date; rejects when it can't be. */
export async function syncBotLinkedSkills(bot: Bot, store: SkillsSyncStore) {
  const ids = mergeBotEffectiveSkillRepoIds(bot, store)
  const disabled = getBotProjectDisabledSkills(bot, store)
  const { linked, unread, offline } = await linkedSkillProjects(
    { ...bot, skillProjects: ids },
    store.getRepos(),
    botLinkedSkillsFolder(bot.id),
    disabled
  )
  // An unread project counts as not scanned, so a turn lists it once its distro runs.
  return {
    linked: { ...linked, codeWork: botWorkChoices(bot, store.getSettings?.()).codeWork },
    ids: ids.filter((id) => !unread.includes(id)),
    disabled,
    offline
  }
}
