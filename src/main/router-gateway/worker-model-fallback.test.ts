import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ClaudeSession } from '../claude/structured/claude-structured-session-state'
import {
  CLAUDE_MODEL_SWITCH_FRAME_KIND,
  clearWorkerModelFallbackCache,
  continueWorkerWithFallbackModel,
  flushWorkerModelFallbackWrites,
  parseCcsClaudeModel,
  readClaudeModelSwitchFrame,
  readWorkerModelFallbackCooldowns,
  recordWorkerModelRetryAudit,
  routerFallbackModelCandidates,
  selectWorkerFallbackModels,
  workerFallbackLaunchForLaunch,
  workerModelFallbackAuditPath,
  type WorkerModelFallbackAuditEntry
} from './worker-model-fallback'
import {
  observeClaudeFrameModels,
  observeClaudeSessionFrameFacts
} from '../claude/structured/turns/claude-structured-execution-observations'
import { applyClaudeMessageOptions } from '../claude/structured/launch/claude-structured-message-options'
import { setClaudeStructuredOption } from '../claude/structured/launch/claude-structured-options'

const CURRENT = 'ccs-claude-p394340--deepseek-v4.1-flash[1m]'
const FALLBACK = 'ccs-claude-pdbfefa--deepseek-v4.1-flash[1m]'
const THIRD = 'ccs-claude-tx--deepseek-v4.1-flash-1214[1m]'

const ROUTER_STATE = {
  agents: [
    { name: 'daily-assistant', desiredModel: CURRENT },
    { name: 'other', desiredModel: 'ccs-claude-tx--glm-5.3-flash[1m]' }
  ],
  config: {
    agents: {
      'daily-assistant': [
        { mark: 'p394340', model: 'deepseek-v4.1-flash' },
        { mark: 'pdbfefa', model: 'deepseek-v4.1-flash' },
        { mark: 'tx', model: 'deepseek-v4.1-flash-1214' }
      ]
    },
    quotaFallback: {
      mainChain: [
        { mark: 'p394340', model: 'GLM-5.3' },
        { mark: 'pdbfefa', model: 'glm-5.3' }
      ]
    }
  }
}

const roots: string[] = []

afterEach(async () => {
  clearWorkerModelFallbackCache()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function rootDir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'worker-model-fallback-'))
  roots.push(root)
  return root
}

function workerSession(
  options: {
    sessionId?: string
    model?: string
    fallbackModel?: string
    worker?: true
    setModel?: (model: string) => Promise<void>
  } = {}
): {
  session: ClaudeSession
  modelSwitches: string[]
  translator: {
    modelMayHaveChanged: ReturnType<typeof vi.fn>
    modelWritten: ReturnType<typeof vi.fn>
  }
} {
  const modelSwitches: string[] = []
  const translator = { modelMayHaveChanged: vi.fn(), modelWritten: vi.fn() }
  const model = options.model ?? CURRENT
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplies only the session fields the observation and option writes read.
  const session = {
    providerSessionId: options.sessionId ?? 'claude-session-test',
    options: new Map([['model', model]]),
    appliedInputOptions: new Map<string, string>(),
    reportedOptions: {},
    reportedModelMutation: 0,
    optionMutationSequence: 0,
    confirmedOptions: new Set<string>(),
    appliedOptions: { model },
    launchIntent: {
      model,
      ...(options.fallbackModel ? { fallbackModel: options.fallbackModel } : {}),
      ...(options.worker ? { worker: true as const } : {})
    },
    connection: {
      closed: false,
      setModel: async (next: string) => {
        modelSwitches.push(next)
        if (options.setModel) {
          await options.setModel(next)
        }
      },
      getSettings: async () => ({})
    },
    translator
  } as unknown as ClaudeSession
  return { session, modelSwitches, translator }
}

async function settle(): Promise<void> {
  await flushWorkerModelFallbackWrites()
  await new Promise((resolve) => setImmediate(resolve))
  await flushWorkerModelFallbackWrites()
}

async function withAuditRoot<T>(root: string, run: () => Promise<T>): Promise<T> {
  const previousRoot = process.env.YARD_WORKER_MODEL_FALLBACK_ROOT
  process.env.YARD_WORKER_MODEL_FALLBACK_ROOT = root
  try {
    return await run()
  } finally {
    await flushWorkerModelFallbackWrites()
    if (previousRoot === undefined) {
      delete process.env.YARD_WORKER_MODEL_FALLBACK_ROOT
    } else {
      process.env.YARD_WORKER_MODEL_FALLBACK_ROOT = previousRoot
    }
  }
}

function auditEntries(root: string): WorkerModelFallbackAuditEntry[] {
  return readFileSync(workerModelFallbackAuditPath(root), 'utf8')
    .trim()
    .split('\n')
    .map((line): WorkerModelFallbackAuditEntry => JSON.parse(line))
}

it('parses ccs-claude model names and reads the switch frame', () => {
  expect(parseCcsClaudeModel(CURRENT)).toEqual({
    mark: 'p394340',
    model: 'deepseek-v4.1-flash',
    suffix: '[1m]'
  })
  expect(parseCcsClaudeModel('claude-sonnet')).toBeNull()
  expect(
    readClaudeModelSwitchFrame({
      type: 'system',
      subtype: 'model_fallback',
      original_model: CURRENT,
      fallback_model: FALLBACK,
      trigger: 'overloaded'
    })
  ).toEqual({ from: CURRENT, to: FALLBACK, trigger: 'overloaded' })
})

it('takes the matching agent chain, else the main chain, with the current suffix and model excluded', () => {
  expect(routerFallbackModelCandidates(ROUTER_STATE, CURRENT)).toEqual([
    FALLBACK,
    'ccs-claude-tx--deepseek-v4.1-flash-1214[1m]'
  ])
  expect(routerFallbackModelCandidates(ROUTER_STATE, 'ccs-claude-other--x[1m]')).toEqual([
    'ccs-claude-p394340--GLM-5.3[1m]',
    'ccs-claude-pdbfefa--glm-5.3[1m]'
  ])
  expect(routerFallbackModelCandidates(ROUTER_STATE, 'claude-sonnet')).toEqual([])
})

it('prefers the named worker agent chain when several agents share the current model', () => {
  const shared = {
    agents: [
      { name: 'daily-assistant', desiredModel: CURRENT },
      { name: 'code-verifier', desiredModel: CURRENT }
    ],
    config: {
      agents: {
        'code-verifier': [
          { mark: 'p394340', model: 'deepseek-v4.1-flash' },
          { mark: 'pdbfefa', model: 'glm-5.3-flash' }
        ],
        'daily-assistant': [
          { mark: 'p394340', model: 'deepseek-v4.1-flash' },
          { mark: 'tx', model: 'glm-5.3-flash' }
        ]
      }
    }
  }
  expect(routerFallbackModelCandidates(shared, CURRENT, 'code-verifier')).toEqual([
    'ccs-claude-pdbfefa--glm-5.3-flash[1m]'
  ])
  expect(routerFallbackModelCandidates(shared, CURRENT)).toEqual([
    'ccs-claude-tx--glm-5.3-flash[1m]'
  ])
})

it('audits finite retries and switches once, cooling the failed model', async () => {
  const root = await rootDir()
  const now = 1_000_000
  await recordWorkerModelRetryAudit({
    root,
    now,
    sessionId: 'claude-session-1',
    originalModel: CURRENT,
    attempt: 1,
    maxRetries: 10,
    error: '529'
  })
  await recordWorkerModelRetryAudit({
    root,
    now: now + 1,
    sessionId: 'claude-session-1',
    originalModel: CURRENT,
    attempt: 2,
    maxRetries: 10,
    error: '529'
  })
  const applied = await continueWorkerWithFallbackModel({
    root,
    now: now + 2,
    sessionId: 'claude-session-1',
    originalModel: CURRENT,
    switchedModel: FALLBACK,
    retryCount: 2,
    maxRetries: 10,
    error: '529',
    trigger: 'overloaded'
  })
  expect(applied).toEqual({ applied: true })
  const repeat = await continueWorkerWithFallbackModel({
    root,
    now: now + 3,
    sessionId: 'claude-session-1',
    originalModel: CURRENT,
    switchedModel: FALLBACK,
    retryCount: 2
  })
  expect(repeat).toEqual({ applied: false, reason: 'already-applied' })

  const entries = auditEntries(root)
  expect(entries.map((entry) => entry.event)).toEqual(['retry', 'retry', 'fallback'])
  expect(entries[2]).toMatchObject({
    event: 'fallback',
    originalModel: CURRENT,
    error: '529',
    retryCount: 2,
    maxRetries: 10,
    switchedModel: FALLBACK,
    trigger: 'overloaded'
  })
  expect(await readWorkerModelFallbackCooldowns(root, now + 3)).toEqual({
    [CURRENT]: now + 2 + 10 * 60_000
  })
  // The cooled model is skipped while it cools, then offered again after expiry.
  expect(
    selectWorkerFallbackModels({
      currentModel: CURRENT,
      routerState: ROUTER_STATE,
      cooldowns: { [FALLBACK]: now + 1000 },
      now: now + 3
    })
  ).toEqual(['ccs-claude-tx--deepseek-v4.1-flash-1214[1m]'])
  expect(
    selectWorkerFallbackModels({
      currentModel: CURRENT,
      routerState: ROUTER_STATE,
      cooldowns: { [FALLBACK]: now + 1000 },
      now: now + 2000
    })
  ).toEqual([FALLBACK, 'ccs-claude-tx--deepseek-v4.1-flash-1214[1m]'])
})

it('builds launch candidates from the cached router state and skips cooled models', async () => {
  const root = await rootDir()
  const now = 5_000_000
  const launch = await workerFallbackLaunchForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now,
    readState: async () => ROUTER_STATE
  })
  expect(launch).toEqual({ fallbackModels: [FALLBACK, THIRD] })

  await continueWorkerWithFallbackModel({
    root,
    now,
    sessionId: 'claude-session-2',
    originalModel: THIRD,
    switchedModel: 'ccs-claude-pdbfefa--glm-5.3[1m]'
  })
  const cooled = await workerFallbackLaunchForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now + 1,
    readState: async () => ROUTER_STATE
  })
  expect(cooled).toEqual({ fallbackModels: [FALLBACK] })
})

it('starts a restarted worker on the next candidate while its saved primary is cooling', async () => {
  const root = await rootDir()
  const now = 6_000_000
  await continueWorkerWithFallbackModel({
    root,
    now,
    sessionId: 'claude-session-3',
    originalModel: CURRENT,
    switchedModel: FALLBACK
  })
  const restarted = await workerFallbackLaunchForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now + 1,
    readState: async () => ROUTER_STATE
  })
  expect(restarted).toEqual({ primaryModel: FALLBACK, fallbackModels: [THIRD] })
  const expired = await workerFallbackLaunchForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now + 10 * 60_000 + 1,
    readState: async () => ROUTER_STATE
  })
  expect(expired).toEqual({ fallbackModels: [FALLBACK, THIRD] })
})

it('observes retries then a fallback on the live Claude session and records one fallback entry', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const { session, modelSwitches, translator } = workerSession({
      sessionId: 'claude-session-4',
      fallbackModel: FALLBACK,
      worker: true
    })
    observeClaudeSessionFrameFacts(session, {
      type: 'system',
      subtype: 'api_retry',
      attempt: 1,
      max_retries: 10,
      error_status: 529,
      error: 'overloaded'
    })
    observeClaudeSessionFrameFacts(session, {
      type: 'system',
      subtype: 'api_retry',
      attempt: 2,
      max_retries: 10,
      error_status: 529,
      error: 'overloaded'
    })
    const frame = {
      type: 'system',
      subtype: 'model_fallback',
      original_model: CURRENT,
      fallback_model: FALLBACK,
      trigger: 'overloaded'
    }
    observeClaudeFrameModels(session, frame, undefined)
    observeClaudeSessionFrameFacts(session, frame)
    await settle()
    expect(session.providerRetry).toBeUndefined()
    expect(modelSwitches).toEqual([FALLBACK])
    expect(session.appliedInputOptions.get('model')).toBe(FALLBACK)
    expect(session.modelFallback).toEqual({ model: FALLBACK, replaced: CURRENT })
    expect(session.optionMutationSequence).toBe(1)
    expect(translator.modelMayHaveChanged).toHaveBeenCalledTimes(1)
    expect(translator.modelWritten).toHaveBeenCalledWith(FALLBACK)
    const entries = auditEntries(root)
    expect(entries.map((entry) => entry.event)).toEqual(['retry', 'retry', 'fallback'])
    expect(entries[2]).toMatchObject({
      sessionId: 'claude-session-4',
      originalModel: CURRENT,
      switchedModel: FALLBACK,
      retryCount: 2,
      error: '529'
    })
    expect(CLAUDE_MODEL_SWITCH_FRAME_KIND).toBe('message:system:model_fallback')
  })
})

it('keeps the first failed model as the fallback guard across chained switches A→B→C', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const { session, modelSwitches } = workerSession({
      sessionId: 'claude-session-5',
      fallbackModel: `${FALLBACK},${THIRD}`,
      worker: true
    })
    const switchTo = async (from: string, to: string) => {
      const frame = {
        type: 'system',
        subtype: 'model_fallback',
        original_model: from,
        fallback_model: to,
        trigger: 'overloaded'
      }
      observeClaudeFrameModels(session, frame, undefined)
      observeClaudeSessionFrameFacts(session, frame)
      await settle()
    }
    observeClaudeSessionFrameFacts(session, {
      type: 'system',
      subtype: 'api_retry',
      attempt: 1,
      max_retries: 10,
      error_status: 529
    })
    await switchTo(CURRENT, FALLBACK)
    expect(session.modelFallback).toEqual({ model: FALLBACK, replaced: CURRENT })
    await switchTo(FALLBACK, THIRD)
    expect(modelSwitches).toEqual([FALLBACK, THIRD])
    expect(session.modelFallback).toEqual({ model: THIRD, replaced: CURRENT })
    expect(session.appliedInputOptions.get('model')).toBe(THIRD)

    await applyClaudeMessageOptions(session, { model: CURRENT }, undefined)
    expect(modelSwitches).toEqual([FALLBACK, THIRD])
    expect(session.modelFallback).toEqual({ model: THIRD, replaced: CURRENT })
  })
})

it('ignores subagent and local-scope model fallback frames', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const { session, modelSwitches } = workerSession({
      sessionId: 'claude-session-6',
      fallbackModel: FALLBACK,
      worker: true
    })
    for (const frame of [
      {
        type: 'system',
        subtype: 'model_fallback',
        original_model: CURRENT,
        fallback_model: FALLBACK,
        parent_tool_use_id: 'toolu_subagent'
      },
      {
        type: 'system',
        subtype: 'model_fallback',
        original_model: CURRENT,
        fallback_model: FALLBACK,
        scope: 'local'
      }
    ]) {
      observeClaudeFrameModels(session, frame, undefined)
      observeClaudeSessionFrameFacts(session, frame)
    }
    await settle()
    expect(modelSwitches).toEqual([])
    expect(session.modelFallback).toBeUndefined()
    expect(session.appliedInputOptions.get('model')).toBeUndefined()
    expect(existsSync(workerModelFallbackAuditPath(root))).toBe(false)
  })
})

it('audits retries and failures for a worker even when no fallback chain exists', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const { session, modelSwitches } = workerSession({
      sessionId: 'claude-session-7',
      worker: true
    })
    observeClaudeSessionFrameFacts(session, {
      type: 'system',
      subtype: 'api_retry',
      attempt: 1,
      max_retries: 10,
      error_status: 529,
      error: 'overloaded'
    })
    observeClaudeSessionFrameFacts(session, {
      type: 'result',
      is_error: true
    })
    await settle()
    expect(modelSwitches).toEqual([])
    const entries = auditEntries(root)
    expect(entries.map((entry) => entry.event)).toEqual(['retry', 'failed'])
    expect(entries[1]).toMatchObject({
      sessionId: 'claude-session-7',
      originalModel: CURRENT,
      retryCount: 1,
      maxRetries: 10,
      error: '529'
    })
  })
})

it('records a manual worker model change in the same idempotent continuation ledger', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const { session } = workerSession({ sessionId: 'claude-session-8', worker: true })
    await applyClaudeMessageOptions(session, { model: FALLBACK }, undefined)
    await settle()
    expect(session.appliedInputOptions.get('model')).toBe(FALLBACK)
    let entries = auditEntries(root)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      event: 'fallback',
      sessionId: 'claude-session-8',
      originalModel: CURRENT,
      switchedModel: FALLBACK,
      trigger: 'manual'
    })
    expect(await readWorkerModelFallbackCooldowns(root, 1)).toHaveProperty(CURRENT)

    await setClaudeStructuredOption(session, { key: 'model', value: FALLBACK }, undefined)
    await settle()
    entries = auditEntries(root)
    expect(entries).toHaveLength(1)
  })
})

it('rolls back option state and reports an error when the automatic fallback write fails', async () => {
  const root = await rootDir()
  await withAuditRoot(root, async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { session, modelSwitches } = workerSession({
        sessionId: 'claude-session-9',
        fallbackModel: FALLBACK,
        worker: true,
        setModel: async () => {
          throw new Error('control rejected')
        }
      })
      session.appliedInputOptions.set('model', CURRENT)
      session.confirmedOptions.add('effort')
      const frame = {
        type: 'system',
        subtype: 'model_fallback',
        original_model: CURRENT,
        fallback_model: FALLBACK,
        trigger: 'overloaded'
      }
      observeClaudeFrameModels(session, frame, undefined)
      observeClaudeSessionFrameFacts(session, frame)
      await settle()
      expect(modelSwitches).toEqual([FALLBACK])
      expect(warn).toHaveBeenCalled()
      expect(session.appliedInputOptions.get('model')).toBe(CURRENT)
      expect(session.confirmedOptions.has('effort')).toBe(true)
      expect(session.appliedOptions).toEqual({ model: CURRENT })
      expect(session.options.get('model')).toBe(CURRENT)
      expect(session.modelFallback).toEqual({ model: FALLBACK, replaced: CURRENT })
    } finally {
      warn.mockRestore()
    }
  })
})

it('serializes cooldown reads behind pending ledger writes', async () => {
  const root = await rootDir()
  const now = 7_000_000
  const write = continueWorkerWithFallbackModel({
    root,
    now,
    sessionId: 'claude-session-10',
    originalModel: CURRENT,
    switchedModel: FALLBACK
  })
  const cooldowns = await readWorkerModelFallbackCooldowns(root, now + 1)
  await write
  expect(cooldowns).toEqual({ [CURRENT]: now + 10 * 60_000 })
})
