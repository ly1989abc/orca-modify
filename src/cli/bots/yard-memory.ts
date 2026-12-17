// yard-memory add / index: an executing environment's write channel into a project's shared
// memory — this machine's memory root by default, the orchestrating server over RPC with
// --environment.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { isSafeMemoryFileName, isSafeMemoryKey } from '../../shared/project/project-memory-key'
import { projectMemoryFolder } from '../../main/bots/bot-project-memory'
import { writeYardMemoryFact, writeYardMemoryIndex } from '../../main/bots/bot-project-memory-io'

const MEMORY_CONTENT_MAX = 1_000_000

type YardMemoryWriteResult = {
  key: string
  file: string
  /** The local cache path the write landed in; null when the write went to a remote server. */
  path: string | null
  remote: boolean
}

function requiredStringFlag(flags: ReadonlyMap<string, string | boolean>, name: string): string {
  const value = flags.get(name)
  if (typeof value !== 'string' || value.length === 0) {
    throw new RuntimeClientError('invalid_argument', `Missing value for --${name}`)
  }
  return value
}

function memoryKeyFlag(flags: ReadonlyMap<string, string | boolean>): string {
  const key = requiredStringFlag(flags, 'key')
  if (!isSafeMemoryKey(key)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --key ${key}: expected git:<host>/<path>, manual:<name> or local:<projectId>.`
    )
  }
  return key
}

function memoryFileFlag(flags: ReadonlyMap<string, string | boolean>): string {
  const file = requiredStringFlag(flags, 'file')
  if (!isSafeMemoryFileName(file)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --file ${file}: one [A-Za-z0-9._-] segment, no path separators.`
    )
  }
  return file
}

function boundedContent(content: string): string {
  if (content.length > MEMORY_CONTENT_MAX) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Content is too long: ${content.length} characters, at most ${MEMORY_CONTENT_MAX}.`
    )
  }
  return content
}

function localSuccess<TResult>(result: TResult): RuntimeRpcSuccess<TResult> {
  return { id: 'local', ok: true, result, _meta: { runtimeId: 'local' } }
}

function formatWrite(result: YardMemoryWriteResult): string {
  return result.remote
    ? `Wrote ${result.key}/${result.file} on the selected server.`
    : `Wrote ${result.path}.`
}

export const YARD_MEMORY_HANDLERS: Record<string, CommandHandler> = {
  'yard-memory add': async ({ flags, client, json }) => {
    const key = memoryKeyFlag(flags)
    const file = memoryFileFlag(flags)
    const content = boundedContent(requiredStringFlag(flags, 'text'))
    let path: string | null = null
    if (client.isRemote) {
      await client.call('yardMemory.writeFact', { key, file, content })
    } else {
      await writeYardMemoryFact(key, file, content)
      path = join(projectMemoryFolder(key), file)
    }
    printResult(localSuccess({ key, file, path, remote: client.isRemote }), json, formatWrite)
  },
  'yard-memory index': async ({ flags, client, json }) => {
    const key = memoryKeyFlag(flags)
    const textFile = requiredStringFlag(flags, 'text-file')
    const content = boundedContent(await readFile(textFile, 'utf8'))
    let path: string | null = null
    if (client.isRemote) {
      await client.call('yardMemory.writeIndex', { key, content })
    } else {
      await writeYardMemoryIndex(key, content)
      path = join(projectMemoryFolder(key), 'MEMORY.md')
    }
    printResult(
      localSuccess({ key, file: 'MEMORY.md', path, remote: client.isRemote }),
      json,
      formatWrite
    )
  }
}
