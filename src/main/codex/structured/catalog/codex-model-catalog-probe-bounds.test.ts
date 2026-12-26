import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_MODEL_CATALOG_PROBE_TIMEOUT_MS } from '../../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { createCodexModelCatalogProbe } from './codex-model-catalog-probe'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createTempCodexHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-codex-probe-'))
  tempDirs.push(dir)
  return dir
}

function modelRow(id: string, isDefault = false) {
  return {
    model: id,
    displayName: id,
    isDefault,
    defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Balanced' }]
  }
}

describe('codex-model-catalog-probe bounds and bundled fallback', () => {
  it('bounds the session and RPC waits instead of requesting no timeout', async () => {
    const home = await createTempCodexHome()
    const invocations: { timeoutMs?: number | null }[] = []
    const requestTimeouts: Record<string, number | null | undefined> = {}
    const probe = createCodexModelCatalogProbe({
      resolveCommand: () => ({ command: 'codex', prefixArgs: [] }),
      resolveEnvironment: async () => ({}),
      runSession: async (invocation, body) => {
        invocations.push(invocation)
        return body({
          request: async (method, _params, options) => {
            requestTimeouts[method] = options?.timeoutMs
            if (method === 'account/read') {
              return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
            }
            if (method === 'config/read') {
              return { config: {} }
            }
            if (method === 'model/list') {
              return { data: [modelRow('gpt-6-astra', true)], nextCursor: null }
            }
            return {}
          },
          notify: () => {}
        })
      }
    })

    const resolved = await probe.resolve!({ variable: 'CODEX_HOME', path: home }, home, 'recover')
    const success = await resolved.run()

    expect(success.models.map((model) => model.id)).toEqual(['gpt-6-astra'])
    expect(invocations).toHaveLength(1)
    expect(invocations[0]?.timeoutMs).toBeTypeOf('number')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    expect(invocations[0]?.timeoutMs as number).toBeLessThanOrEqual(
      AGENT_MODEL_CATALOG_PROBE_TIMEOUT_MS
    )
    expect(requestTimeouts['account/read']).toBeTypeOf('number')
    expect(requestTimeouts['model/list']).toBeTypeOf('number')
  })

  // Spawning the alternate probe plus the temporary home setup can exceed Vitest's default timeout on CI.
  it('serves bundled models from an isolated home when the authenticated session stalls', async () => {
    const home = await createTempCodexHome()
    await writeFile(join(home, 'config.toml'), 'model = "gpt-6-astra"\n')
    const seenHomes: string[] = []
    let primaryAborted = false
    const probe = createCodexModelCatalogProbe({
      bundledFallbackAfterMs: 10,
      resolveCommand: () => ({ command: 'codex', prefixArgs: [] }),
      resolveEnvironment: async () => ({}),
      runSession: async (invocation, body) => {
        const codexHome = invocation.env?.CODEX_HOME ?? ''
        seenHomes.push(codexHome)
        if (codexHome === home) {
          return new Promise((_resolve, reject) => {
            const stop = (): void => {
              primaryAborted = true
              reject(new Error('stopped'))
            }
            if (invocation.signal?.aborted) {
              stop()
            } else {
              invocation.signal?.addEventListener('abort', stop, { once: true })
            }
          })
        }
        return body({
          request: async (method) => {
            if (method === 'config/read') {
              return { config: { model: 'gpt-6-astra' } }
            }
            if (method === 'model/list') {
              return {
                data: [modelRow('gpt-bundled', true), modelRow('gpt-6-astra')],
                nextCursor: null
              }
            }
            return {}
          },
          notify: () => {}
        })
      }
    })

    // ast-grep-ignore: test-no-wall-clock -- the test proves the stalled session falls back within the real time budget
    const started = Date.now()
    const result = await probe({ variable: 'CODEX_HOME', path: home }, { cwd: home })

    // ast-grep-ignore: test-no-wall-clock -- the test asserts the measured fallback wall-clock duration
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(result.models.map((model) => model.id)).toEqual(['gpt-bundled', 'gpt-6-astra'])
    expect(result.offlineFallback).toBe(true)
    expect(result.accountKnown).toBe(false)
    expect(primaryAborted).toBe(true)
    expect(seenHomes).toHaveLength(2)
    expect(seenHomes[1]).not.toBe(home)
  }, 5_000)
})
