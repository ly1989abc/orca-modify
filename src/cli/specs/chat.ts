import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const CHAT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['chat', 'rename'],
    summary: 'Rename a chat tab',
    rootHelp: { section: 'Chats' },
    usage: 'orca chat rename [--session <id>] --name <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'name'],
    notes: [
      '--session takes the chat session id `orca agent launch` prints, the `orca_session_id:` ID `orca agent list` prints, or a copied chat tab ID. Run inside a chat, it defaults to that chat; with --environment it is required.',
      'The name shows in the tab, the sidebar, Session History and on paired phones, the same as renaming the tab by hand.'
    ],
    examples: [
      'orca chat rename --name "Migrate auth to OAuth"',
      'orca chat rename --session <sessionId> --name "Release notes" --json'
    ]
  },
  {
    path: ['chat', 'compact'],
    summary: 'Compact a chat to shrink its context',
    rootHelp: { section: 'Chats' },
    usage: 'orca chat compact [--session <id>] [--idle] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'idle'],
    booleanFlags: ['idle'],
    notes: [
      '--session takes the chat session id `orca agent launch` prints, the `orca_session_id:` ID `orca agent list` prints, or a copied chat tab ID. Run inside a chat, it defaults to that chat; with --environment it is required.',
      'Compacts only when the chat is idle: its latest turn finished with no pending question, queued message or running background task. A busy chat is refused with a sentence saying what holds it.',
      'Repeating the command for the same turn does not compact twice; it reports that the chat was already compacted.',
      '--idle marks the compaction as an idle compaction, the same kind Orca runs on its own. It exits non-zero when the chat cannot be compacted or the result is unknown.'
    ],
    examples: [
      'orca chat compact --session <sessionId>',
      'orca chat compact --session <sessionId> --idle --json'
    ]
  }
]
