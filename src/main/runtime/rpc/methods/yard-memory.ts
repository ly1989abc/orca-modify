// yardMemory.*: the shared project memory's master copy on this host — the orchestrating host
// serves reads to paired executing hosts over RPC; writes come from the yard-memory CLI channel.
import { defineMethod } from '../core'
import {
  migrateYardMemoryKey,
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../../bots/bot-project-memory-io'
import {
  YardMemoryMigrateKeyParams,
  YardMemoryReadParams,
  YardMemoryWriteFactParams,
  YardMemoryWriteIndexParams
} from '../../../../shared/rpc-contract/yard-memory-params'

// TODO(role): write access should follow the caller's project memory role (lead/root write the
// index, workers write fact files), but no trustworthy source names that role yet. RpcContext's
// caller proves only the channel (local CLI / desktop / paired device), never which bot's session
// a call runs for, and YARD_BOT_ROLE reaches the CLI through the caller's own environment, which
// any process can set before calling. Enforcing it needs a transport-proven caller identity tied
// to a bot session (e.g. its spawn token), not a request param. Until then both writes stay open
// to a workspace-permission caller.
export const YARD_MEMORY_METHODS = [
  defineMethod({
    name: 'yardMemory.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: YardMemoryReadParams,
    handler: async (params) => ({ content: await readYardMemoryIndex(params.key) })
  }),
  defineMethod({
    name: 'yardMemory.writeFact',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: YardMemoryWriteFactParams,
    handler: async (params) => {
      await writeYardMemoryFact(params.key, params.file, params.content)
      return { written: true }
    }
  }),
  defineMethod({
    name: 'yardMemory.writeIndex',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: YardMemoryWriteIndexParams,
    handler: async (params) => {
      await writeYardMemoryIndex(params.key, params.content)
      return { written: true }
    }
  }),
  defineMethod({
    name: 'yardMemory.migrateKey',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: YardMemoryMigrateKeyParams,
    handler: async (params) => migrateYardMemoryKey(params.fromKey, params.toKey)
  })
] as const
