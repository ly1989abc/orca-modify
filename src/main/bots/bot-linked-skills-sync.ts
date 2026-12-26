import type { Bot } from '../../shared/bot-types'
import type { Repo } from '../../shared/repository/repo-types'
import {
  getBotProjectDisabledSkills,
  mergeBotEffectiveSkillRepoIds,
  type BotProjectRuntimeEnvStore
} from './workspaces/bot-project-runtime-env'
import { botLinkedSkillsFolder, linkedSkillProjects } from './skills/bot-skill-projects'

type SkillsSyncStore = BotProjectRuntimeEnvStore & { getRepos: () => readonly Repo[] }

/** Brings the bot's linked-skills folder up to date; rejects when it can't be. */
export async function syncBotLinkedSkills(bot: Bot, store: SkillsSyncStore) {
  const ids = mergeBotEffectiveSkillRepoIds(bot, store)
  const disabled = getBotProjectDisabledSkills(bot, store)
  return {
    linked: await linkedSkillProjects(
      { ...bot, skillProjects: ids },
      store.getRepos(),
      botLinkedSkillsFolder(bot.id),
      disabled
    ),
    ids,
    disabled
  }
}
