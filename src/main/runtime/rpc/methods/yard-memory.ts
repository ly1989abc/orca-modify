// yardMemory.*: the shared project memory's master copy on this host — the orchestrating host
// serves reads to paired executing hosts over RPC; writes come from the yard-memory CLI channel.
import { defineMethod } from '../core'
import {
  readYardMemoryIndex,
  writeYardMemoryFact,
  writeYardMemoryIndex
} from '../../../bots/bot-project-memory-io'
import {
  YardMemoryReadParams,
  YardMemoryWriteFactParams,
  YardMemoryWriteIndexParams
} from '../../../../shared/rpc-contract/yard-memory-params'

// TODO(role): write access should follow the caller's project memory role (lead/root write the
// index, workers write fact files), but an RPC caller's YARD_BOT_ROLE is not yet trustworthy from
// params — until it is, both writes stay open to a workspace-permission caller.
export const YARD_MEMORY_METHODS = [
  defineMethod({
    name: 'yardMemory.read',
    permission: 'workspace',
    share: 'not-shared',
    params: YardMemoryReadParams,
    handler: async (params) => ({ content: await readYardMemoryIndex(params.key) })
  }),
  defineMethod({
    name: 'yardMemory.writeFact',
    permission: 'workspace',
    share: 'not-shared',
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
    params: YardMemoryWriteIndexParams,
    handler: async (params) => {
      await writeYardMemoryIndex(params.key, params.content)
      return { written: true }
    }
  })
] as const
