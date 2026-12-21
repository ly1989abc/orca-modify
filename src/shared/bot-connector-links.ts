import type {
  Bot,
  BotDiscordLink,
  BotLarkLink,
  BotLinearLink,
  BotSlackLink,
  BotTelegramLink
} from './bots/bot-record-schemas'
import { normalizeTelegramUsername } from './connector-bot-telegram-contract'

// Split from bot-types so CLI roster commands read linked places without loading the Zod record schemas.

/** Every Slack workspace the bot is in, first one first. */
export function botSlackApps(bot: Pick<Bot, 'slack' | 'slackApps'>): BotSlackLink[] {
  return bot.slackApps ?? (bot.slack ? [bot.slack] : [])
}

/** Every Linear workspace the bot takes requests in, first one first. */
export function botLinearWorkspaces(
  bot: Pick<Bot, 'linear' | 'linearWorkspaces'>
): BotLinearLink[] {
  return bot.linearWorkspaces ?? (bot.linear ? [bot.linear] : [])
}

/** Connected Discord servers, in saved order. */
export function botDiscordServers(bot: Pick<Bot, 'discordServers'>): BotDiscordLink[] {
  return bot.discordServers ?? []
}

/** Connected local Telegram bots, in saved order. */
export function botTelegramBots(bot: Pick<Bot, 'telegramBots'>): BotTelegramLink[] {
  return bot.telegramBots ?? []
}

/** Connected local Feishu/Lark apps, in saved order. */
export function botLarkApps(bot: Pick<Bot, 'larkApps'>): BotLarkLink[] {
  return bot.larkApps ?? []
}

/** "@name" for a linked Telegram bot. */
export function botTelegramHandle(tg: Pick<BotTelegramLink, 'botUsername'>): string {
  return `@${normalizeTelegramUsername(tg.botUsername)}`
}

/** The service a Feishu/Lark app belongs to, by its region. */
export function botLarkServiceName(app: Pick<BotLarkLink, 'region'>): 'Feishu' | 'Lark' {
  return app.region === 'feishu' ? 'Feishu' : 'Lark'
}

/** Whether any cloud connector is attached: Slack, Linear, GitHub, or Discord. */
export function botHasConnector(
  bot: Pick<
    Bot,
    'slack' | 'slackApps' | 'linear' | 'linearWorkspaces' | 'github' | 'discordServers'
  >
): boolean {
  return (
    botSlackApps(bot).length > 0 ||
    botLinearWorkspaces(bot).length > 0 ||
    bot.github !== null ||
    botDiscordServers(bot).length > 0
  )
}
