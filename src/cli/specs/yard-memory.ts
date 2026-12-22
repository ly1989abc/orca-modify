import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// yard-memory: an executing environment's write channel into a project's shared memory — the
// local memory root by default, or the orchestrating server named with --environment.
export const YARD_MEMORY_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['yard-memory', 'add'],
    summary: 'Write one fact file of a project’s shared memory',
    usage:
      'orca yard-memory add --key <memoryKey> --file <bot>-<topic>.md --text <content> [--environment <server>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'key', 'file', 'text'],
    valueFlags: ['key', 'file', 'text'],
    notes: [
      'The memory key is the project’s identity: git:<host>/<path> for a repository’s project, manual:<name> for a manual override, local:<projectId> when the project has no remote. Orca names it in each project memory section.',
      '--text is the fact file’s full content, replacing any earlier content of that file. Keep one topic per file; the project’s lead folds facts into the index (MEMORY.md).',
      'Without --environment this writes this machine’s memory root (~/.yard/memory). With --environment <server> it writes the named paired Orca server’s master copy over RPC — the copy every host’s chats read.'
    ],
    examples: [
      'orca yard-memory add --key git:github.com/Org/Repo --file Reviewer-build.md --text "构建用 pnpm，不要 npm install"',
      'orca yard-memory add --key local:p-123 --file Reviewer-build.md --text "构建用 pnpm" --environment build-server'
    ]
  },
  {
    path: ['yard-memory', 'index'],
    summary: 'Replace a project’s shared-memory index (MEMORY.md) from a file',
    usage:
      'orca yard-memory index --key <memoryKey> --text-file <file> [--environment <server>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'key', 'text-file'],
    valueFlags: ['key', 'text-file'],
    notes: [
      'Writes the whole index: --text-file names a local file whose full content becomes MEMORY.md for that key. Line-edit it first; this is the single-writer channel the index’s lead uses.',
      'Without --environment this writes this machine’s memory root (~/.yard/memory). With --environment <server> it writes the named paired Orca server’s master copy over RPC.'
    ],
    examples: [
      'orca yard-memory index --key git:github.com/Org/Repo --text-file ./MEMORY.draft.md',
      'orca yard-memory index --key local:p-123 --text-file ./MEMORY.draft.md --environment build-server'
    ]
  }
]
