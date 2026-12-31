// `orca bot create` and `bot set` specs: the fork's --direct entry and memory-role flags.
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_CREATE_SETUP_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'create'],
    summary:
      'Propose a new bot to your owner as a card (--offer), or create one directly with --direct when your owner allows it',
    usage:
      'orca bot create --offer --name <name> --purpose <one sentence> [--on <saved Orca server>] [--template <id>] [--agent <agent>] [--model <id>] [--effort <level>] [--watches <text>] [--does <text>] [--reports <text>] [--worktree <selector>]... [--json]\n       orca bot create --direct --name <name> --purpose <one sentence> [--template <id>] [--agent <agent>] [--model <id>] [--effort <level>] [--watches <text>] [--does <text>] [--reports <text>] [--project <projectId>] [--memory-role worker|lead] [--host-project <projectId>]... [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'name',
      'offer',
      'direct',
      'on',
      'purpose',
      'template',
      'agent',
      'model',
      'effort',
      'watches',
      'does',
      'reports',
      'worktree',
      'project',
      'memory-role',
      'host-project'
    ],
    booleanFlags: ['offer', 'direct'],
    repeatableFlags: ['worktree', 'host-project'],
    notes: [
      "Run it from a bot's chat when your owner asks for a new bot, or work fits no bot `orca bot list` shows. With --offer nothing is created until they press Create bot (or Edit it first).",
      '--offer proposes a card to your owner: --on names the saved Orca server where the bot would live (omit it for this chat’s computer). --purpose becomes the first line of its SOUL.md, written before its first turn; it starts by reading and reporting only. --template takes a built-in template id (pr-review, release, support…; a wrong id lists them all) and fills --name, --purpose, --watches, --does and --reports when you leave them out. --worktree takes id:<id> or name:<workspace name>, as `orca worktree ps` shows them; the new bot’s first turn takes each over. Repeat it for several. Prefer the id: a name found only on a paired server is refused if another one shares it or cannot be read.',
      '--direct creates the bot now, without a card. It works in a bot’s chat only for a root TL or a project TL (a lead), after your owner turns on Settings → Bots → “Allow TLs to create bots directly”; the owner’s own terminal may always use it. A new bot is a worker unless the owner or a root asks for --memory-role lead with --host-project (repeatable). A project TL must pass --project with one of its host projects and can create only workers. --direct takes no --on or --worktree, ignores share/import flags, and is refused over quota (ask your owner to raise the limit or turn on temporary over-quota). When it is refused, fall back to --offer.',
      '--agent: the agent the new bot runs on (claude, codex…; a wrong id lists them all). Your owner sees it on the card and can change it. Default: the agent you run on.',
      '--model and --effort propose a model id and reasoning effort for that agent; a new bot is audited with the TL that created it.'
    ]
  },
  {
    path: ['bot', 'set'],
    summary:
      'Set an existing bot’s default agent, model or reasoning effort, how it works, workspace, or memory role',
    usage:
      'orca bot set --bot <name> [--agent <agent>] [--model <id|default>] [--effort <level|default>] [--workspace <path|->] [--memory-role root|lead|worker|-] [--claude-profile <role|default>] [--host-project <projectId>]... [--host-project-clear] [--json]\n  orca bot set [--bot <name>] [--code-work self|workers|default] [--questions chat|needs-you|default] [--json]\n  orca bot set --all-bots [--code-work self|workers] [--questions chat|needs-you] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      'agent',
      'model',
      'effort',
      'workspace',
      'memory-role',
      'claude-profile',
      'host-project',
      'host-project-clear',
      'code-work',
      'questions',
      'all-bots'
    ],
    booleanFlags: ['all-bots', 'host-project-clear'],
    repeatableFlags: ['host-project'],
    notes: [
      '--code-work is "Use worker agents" in Orca: who does repo code work, the bot itself (self) or worker agents (workers). --questions is "Track tasks and questions": where it asks its owner, only in the chat (chat) or on items in Needs you too (needs-you). default follows --all-bots again. Without --bot, a bot changes itself. The owner and teammates it is shared with change them, a bot only while it answers a message of theirs; --all-bots is the owner’s.',
      'Pass --agent, --model, --effort, --workspace, --memory-role, --claude-profile, --host-project or a combination. A choice you leave out keeps its current value unless --agent switches to another agent (which clears the old agent’s model and options) or --model switches to a model that does not support the saved effort (which clears that effort).',
      'Pass --model default to reset the saved model and options back to defaults (applying any --effort passed in the same call), or --effort default to clear only the saved effort.',
      'The bot’s host validates the target agent, model, and effort before saving. Use `orca agent models --agent <agent>` to list valid model IDs.',
      'Changes the bot’s default agent, model, or reasoning effort for future chats and automations. On hosts that sync bot settings to open chats, chats using the bot’s defaults also switch on their next turn.',
      "`--workspace` pins the bot's new chats to a folder, so that folder's rules, skills, MCP servers and Claude Code memory load; `-` clears it and chats run in the bot's home folder again.",
      '--claude-profile picks the Claude config-isolation profile its isolated Claude sessions use: monitor, tl, worker or dev-worker (dev-worker enables the superpowers plugin); `default` clears it so the profile follows its shared-memory role. Its owner can change it; a bot run cannot.',
      "`--memory-role root` makes it the one global host: it keeps every project's shared-memory index (and demotes any other root to lead). `--memory-role lead` makes it a project host: it keeps the index of each project in --host-project, taking each from any other lead that hosts it. Workers only add their own fact files. `-` clears the role (reads as worker). `--host-project <projectId>` adds a hosted project (repeatable); `--host-project-clear` empties the list first, so both together replace it. A root hosts every project already.",
      'A bot run cannot change its memory role, host projects, project, workspace, skills or secret grants: the host refuses those fields when the call carries the bot run token. Ask your owner to change them in Orca.'
    ]
  }
]
