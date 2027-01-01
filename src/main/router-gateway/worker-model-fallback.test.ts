import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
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
  workerFallbackModelsForLaunch,
  workerModelFallbackAuditPath,
  type WorkerModelFallbackAuditEntry
} from './worker-model-fallback'
import { observeClaudeSessionFrameFacts } from '../claude/structured/turns/claude-structured-execution-observations'

const CURRENT = 'ccs-claude-p394340--deepseek-v4.1-flash[1m]'
const FALLBACK = 'ccs-claude-pdbfefa--deepseek-v4.1-flash[1m]'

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
  const launch = await workerFallbackModelsForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now,
    readState: async () => ROUTER_STATE
  })
  expect(launch).toEqual([FALLBACK, 'ccs-claude-tx--deepseek-v4.1-flash-1214[1m]'])

  await continueWorkerWithFallbackModel({
    root,
    now,
    sessionId: 'claude-session-2',
    originalModel: 'ccs-claude-tx--deepseek-v4.1-flash-1214[1m]',
    switchedModel: 'ccs-claude-pdbfefa--glm-5.3[1m]'
  })
  const cooled = await workerFallbackModelsForLaunch({
    stateUrl: 'http://127.0.0.1:19973/api/state',
    model: CURRENT,
    root,
    now: () => now + 1,
    readState: async () => ROUTER_STATE
  })
  expect(cooled).toEqual([FALLBACK])
})

it('observes retries then a fallback on the live Claude session and records one fallback entry', async () => {
  const root = await rootDir()
  const previousRoot = process.env.YARD_WORKER_MODEL_FALLBACK_ROOT
  process.env.YARD_WORKER_MODEL_FALLBACK_ROOT = root
  try {
    const modelSwitches: string[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplies only the session fields the observation reads.
    const session = {
      providerSessionId: 'claude-session-4',
      options: new Map([['model', CURRENT]]),
      appliedInputOptions: new Map<string, string>(),
      reportedOptions: {},
      launchIntent: { model: CURRENT, fallbackModel: FALLBACK },
      connection: {
        setModel: async (model: string) => {
          modelSwitches.push(model)
        }
      }
    } as unknown as ClaudeSession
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
    observeClaudeSessionFrameFacts(session, {
      type: 'system',
      subtype: 'model_fallback',
      original_model: CURRENT,
      fallback_model: FALLBACK,
      trigger: 'overloaded'
    })
    await flushWorkerModelFallbackWrites()
    expect(session.providerRetry).toBeUndefined()
    expect(modelSwitches).toEqual([FALLBACK])
    expect(session.appliedInputOptions.get('model')).toBe(FALLBACK)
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
  } finally {
    if (previousRoot === undefined) {
      delete process.env.YARD_WORKER_MODEL_FALLBACK_ROOT
    } else {
      process.env.YARD_WORKER_MODEL_FALLBACK_ROOT = previousRoot
    }
  }
})
