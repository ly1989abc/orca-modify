import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { BOT_CREATE_SETUP_SPECS } from './bot-create-setup'
import { BOT_REPLY_COMMAND_SPEC } from './bot-reply'
import { BOT_CHATS_CLOSE_COMMAND_SPEC } from './bot-chats-close'

const BOT_NOTES = ['A bot lives on the computer that runs the command, in ~/.yard/bots/<folder>.']

export const BOT_COMMAND_SPECS: CommandSpec[] = [
  ...BOT_CREATE_SETUP_SPECS,
  {
    path: ['bot', 'list'],
    summary: 'List the bots you can reach, what each is for, and the address that reaches it',
    usage: 'orca bot list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      ...BOT_NOTES,
      "What each is for is the first paragraph of its SOUL.md. `orca orchestration send --to bot:<name>` mails that bot's Chat.",
      "It also lists paired servers' bots (`--on <server>`) and, on a paired server, its connected paired computers with the bots each lets this Orca ask (`--on-client <computer>`)."
    ]
  },
  {
    path: ['bot', 'chats'],
    summary:
      "List a bot's chats: each one's id, title, last activity, and what it was last asked and said",
    usage: 'orca bot chats [--bot <name>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'all'],
    notes: [
      ...BOT_NOTES,
      "Run from a bot's chat it lists that bot's own chats, this one marked; --bot lists another bot's. Each row starts with the chat's id, the only thing --chat takes; the title only helps match your owner's words.",
      'Closed chats, such as earlier Home Chats and chats Orca closed once finished or quiet, take no mail and are hidden; --all shows them too.',
      "From a group member chat (`bot-group-member-...`), `orca orchestration send --to bot:<name> --type question|handoff` to a bot on this computer goes to the other member's chat in that group. Omit --chat or give that chat's id. Orca refuses --chat new and other chats.",
      'Outside group member chats, the same command defaults to the Home Chat. Use --chat <id> for another chat or --chat new to start one titled from --subject. You can also mail your own other chats. You cannot send to the chat you are in. Answers come back to the chat you send from.',
      "A group room's chat (`bot-group-member-...`) is your seat in that room: mail to it from your own chats with your owner, not from another room's seat, shows in the room as your own request and you answer there, and from outside the room no other bot, worker or process can reach it. An automation with `--runs-in chat:<that id>` posts there on a schedule."
    ]
  },
  {
    path: ['bot', 'asks'],
    summary:
      'List your newest asks: pending, answered-delivered, answered, answered-not-delivered or cancelled:<cause>',
    usage: 'orca bot asks [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  BOT_CHATS_CLOSE_COMMAND_SPEC,
  {
    path: ['bot', 'chats', 'open'],
    summary: "Open one of a bot's chats in its tab bar, by the id `orca bot chats` prints",
    usage: 'orca bot chats open <chat-id> [--bot <name>] [--focus] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'chat', 'focus'],
    positionalArgs: ['chat'],
    notes: [
      ...BOT_NOTES,
      "Gives a chat its tab in the bot's home again, with its history. That works for a running chat that is not shown (an Orca restart can drop its tab) and for most closed chats, such as a task chat Orca closed once its task finished. --focus also makes it the active tab in the host's Orca window.",
      'The id may carry its chat: prefix. `orca bot chats --all` lists closed chats with their ids.'
    ],
    examples: ['orca bot chats open chat:orca_session_id:2f9e... --bot ranger --focus']
  },
  {
    path: ['bot', 'new-chat'],
    hidden: true,
    summary:
      'Start a new Home Chat: the bot forgets this conversation but keeps its soul and memory',
    usage: 'orca bot new-chat [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: [
      'The old chat stays in history. Run from a bot’s Home Chat it starts that bot’s, once its owner asks.'
    ]
  },
  {
    path: ['bot', 'memory', 'forget'],
    hidden: true,
    summary: 'Take a fact out of MEMORY.md',
    usage: 'orca bot memory forget --fact <text> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'fact', 'bot'],
    notes: [
      'Pass the fact’s words, or its whole line. Every line stating it goes.',
      'Use it to remove or replace a line: one taken out of MEMORY.md any other way is put back when the turn ends.'
    ]
  },
  {
    path: ['bot', 'suggest'],
    hidden: true,
    summary: 'From a look-around run: add one next step to the owner’s Suggestions',
    usage: 'orca bot suggest --title <text> --why <text> --ask <text> [--link <url>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'title', 'why', 'ask', 'link'],
    notes: [
      'Run it from a look-around run; at most 5 a run. --ask is the exact message Start puts in the bot’s message box.'
    ]
  },
  BOT_REPLY_COMMAND_SPEC,
  {
    path: ['bot', 'connectors'],
    summary:
      'Show, per service, which tool to use, who it acts as, whether it is signed in, and where this bot is',
    rootHelp: {
      section: 'Bots',
      summary: 'Show which tool each service uses and whether it is signed in'
    },
    usage:
      'orca bot connectors [--offer <slack|linear|github|google|webhook> [--workspace <org>]] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'offer', 'workspace'],
    notes: [
      "Run it from a bot's chat. GitHub and Linear act as the bot's owner (gh, orca linear); Slack is the bot itself (orca slack). A service that isn't signed in prints the one line to tell its owner.",
      "Lists each workspace the bot is in (and each Linear workspace's teams) as refs for automations.",
      '--offer shows the owner a Connect card in this chat; when the turn answers a Slack, Linear or GitHub thread, the answer says what to tell the owner there (on Slack, a line that gets an Open in Orca link). --workspace is for GitHub orgs only (ignored for Slack and Linear). Signed out of Orca: a connector the bot has, or webhook, shows a Sign in line instead.'
    ]
  },
  {
    path: ['bot', 'import', 'sources'],
    summary: 'List the bots OpenClaw, Hermes and OpenBot keep on this computer, and their folders',
    usage: 'orca bot import sources [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Reads folder names only; it opens no config, keys or databases.']
  },
  {
    path: ['bot', 'import', 'read'],
    summary:
      "Read another app's file for an import, with anything that looks like a secret left out",
    usage: 'orca bot import read <file|folder|->',
    allowedFlags: [...GLOBAL_FLAGS, 'path'],
    positionalArgs: ['path'],
    notes: [
      'A folder lists its files and marks the ones never read. - reads what another command pipes in.',
      'Refuses key, login and chat-history files (.env, auth.json, credentials/, sessions/ and the like), and replaces each line that looks like it holds a secret.'
    ]
  },
  {
    path: ['bot', 'import', 'plan'],
    summary:
      'Show your owner your plan for bringing a bot over from another app, as a card in your chat',
    usage: 'orca bot import plan --file <plan.json> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file'],
    notes: [
      'Run it from your chat. The file is JSON: {"app","name","again"?,"items":[{"group":"comes|changed|already|stays","what","to"?,"why"}]}.',
      'Your owner ticks what to bring and answers in this chat; write nothing before that answer.'
    ]
  },
  {
    path: ['bot', 'import', 'done'],
    summary: 'Show your owner what an import brought over, as a summary card in your chat',
    usage: 'orca bot import done --file <done.json> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file'],
    notes: [
      'Run it from your chat. The file is JSON: {"app","name","created":[{"kind":"soul|memory|abilities|automations|tools|other","what","detail"?}],"stayed":[...],"paused":<schedules created paused>}.'
    ]
  },
  {
    path: ['bot', 'tools'],
    summary:
      "List a bot's own tools (MCP servers) and the ones it gets from your Claude Code or Codex",
    usage: 'orca bot tools [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: [
      'Run from a bot’s chat it lists that bot’s tools; a tool that needs a sign-in or won’t start says so.'
    ]
  },
  {
    path: ['bot', 'tools', 'add'],
    summary: 'Give a bot a tool of its own: an MCP server by its URL or the command that starts it',
    usage: 'orca bot tools add <url|command> [--name <name>] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'source', 'name', 'bot'],
    positionalArgs: ['source'],
    notes: [
      'Quote a command: orca bot tools add "npx -y @notionhq/notion-mcp-server". Only this bot gets it; it keeps every tool from your own setup too.',
      'A server that signs in in a browser needs `orca bot tools connect <name>` once.'
    ]
  },
  {
    path: ['bot', 'tools', 'rm'],
    summary: "Remove one of a bot's own tools",
    usage: 'orca bot tools rm <name> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'bot'],
    positionalArgs: ['name']
  },
  {
    path: ['bot', 'tools', 'connect'],
    summary: "Sign one of a bot's own tools in, in the browser",
    usage: 'orca bot tools connect <name> [--finish <address>] [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'name', 'bot', 'finish'],
    positionalArgs: ['name'],
    notes: [
      'Prints the page to open; the sign-in finishes when it is done in the browser.',
      "Signed in on another computer? Its browser ends on a page that can't load: pass that address with --finish.",
      'For a paired server’s bot (--environment), an app Orca signs in to prints its page and waits: paste the address you landed on.'
    ]
  },
  {
    path: ['bot', 'work', 'list'],
    hidden: true,
    summary: 'List the work a bot started: each worker, its state, PR link, age and source',
    usage: 'orca bot work list [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: ['Run from a bot’s chat it lists that bot’s work.']
  },
  {
    path: ['bot', 'work', 'forget'],
    hidden: true,
    summary: "Forget this conversation's work, so its next request starts a new worker",
    usage: 'orca bot work forget [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Run it from the conversation, only when its owner says to forget the work or start fresh.'
    ]
  },
  {
    path: ['bot', 'look-around', 'set'],
    hidden: true,
    summary: 'Change what a bot looks for, how often, or turn Look around on or off',
    usage:
      'orca bot look-around set [--bot <name>] [--on|--off] [--every every-4h|every-2h|twice-daily|mornings] [--weekdays-only|--every-day] [--focus <text>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'on',
      'off',
      'every',
      'weekdays-only',
      'every-day',
      'focus'
    ],
    booleanFlags: ['on', 'off', 'weekdays-only', 'every-day'],
    // Global --focus is a boolean; here it takes text, so `--focus "a b"` and `--focus ""` work.
    valueFlags: ['focus'],
    notes: [
      'Run from a bot’s chat it changes that bot; the chat shows what changed.',
      '--focus "" clears it, so the bot looks for anything waiting on its owner.'
    ]
  }
]
