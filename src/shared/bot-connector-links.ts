import type {
  Bot,
  BotDiscordLink,
  BotLarkLink,
  BotLinearLink,
  BotSlackLink,
  BotTeamsLink,
  BotTelegramLink
} from './bots/core/bot-record-schemas'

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

/** Microsoft companies the bot's Teams app is in or being set up in, in saved order. */
export function botTeamsCompanies(bot: Pick<Bot, 'teamsCompanies'>): BotTeamsLink[] {
  return bot.teamsCompanies ?? []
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
  return `@${tg.botUsername.trim().replace(/^@+/, '')}`
}

/** The service a Feishu/Lark app belongs to, by its region. */
export function botLarkServiceName(app: Pick<BotLarkLink, 'region'>): 'Feishu' | 'Lark' {
  return app.region === 'feishu' ? 'Feishu' : 'Lark'
}

/** Whether any cloud connector is attached: Slack, Linear, GitHub, Discord, or Teams. */
export function botHasConnector(
  bot: Pick<
    Bot,
    | 'slack'
    | 'slackApps'
    | 'linear'
    | 'linearWorkspaces'
    | 'github'
    | 'discordServers'
    | 'teamsCompanies'
  >
): boolean {
  return (
    botSlackApps(bot).length > 0 ||
    botLinearWorkspaces(bot).length > 0 ||
    bot.github !== null ||
    botDiscordServers(bot).length > 0 ||
    botTeamsCompanies(bot).length > 0
  )
}
