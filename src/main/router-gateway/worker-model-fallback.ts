// Worker model fallback (item 197): candidate chain from the router panel, a cooldown and
// continuation ledger, and an audit trail. Claude Code retries its primary model and then
// switches to the next `--fallback-model` entry in the same turn and process.

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isPlainObject, defaultReadState } from './router-failover-proxy-policy'

export const CLAUDE_MODEL_SWITCH_FRAME_KIND = 'message:system:model_fallback'
const WORKER_MODEL_FALLBACK_COOLDOWN_MS = 10 * 60_000
const WORKER_MODEL_FALLBACK_MAX_CANDIDATES = 5
const STATE_POLL_INTERVAL_MS = 15_000
const MODEL_FIELD_MAX = 160
const ERROR_FIELD_MAX = 96

export type ClaudeModelSwitch = {
  from: string
  to: string
  trigger?: string
}

function modelField(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const model = value.trim()
  return model && model.length <= MODEL_FIELD_MAX ? model : null
}

export function readClaudeModelSwitchFrame(payload: unknown): ClaudeModelSwitch | null {
  if (
    !isPlainObject(payload) ||
    payload.type !== 'system' ||
    payload.subtype !== 'model_fallback'
  ) {
    return null
  }
  const from = modelField(payload.original_model)
  const to = modelField(payload.fallback_model)
  if (!from || !to) {
    return null
  }
  const trigger = typeof payload.trigger === 'string' ? payload.trigger.trim().slice(0, 64) : ''
  return { from, to, ...(trigger ? { trigger } : {}) }
}

type CcsClaudeModel = { mark: string; model: string; suffix: string }

/** Splits `ccs-claude-<provider>--<model>[1m]` into the router's provider mark and model. */
export function parseCcsClaudeModel(model: string): CcsClaudeModel | null {
  const trimmed = model.trim()
  const match = /^ccs-claude-([A-Za-z0-9_]+)--(.+?)(\[[^\]]+\])?$/.exec(trimmed)
  if (!match) {
    return null
  }
  const [, mark, name, suffix] = match
  return { mark: mark!, model: name!, suffix: suffix ?? '' }
}

type RouterChainEntry = { mark: string; model: string }

function routerChainEntries(value: unknown): RouterChainEntry[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((entry) => {
    if (!isPlainObject(entry)) {
      return []
    }
    const mark = typeof entry.mark === 'string' ? entry.mark.trim() : ''
    const model = typeof entry.model === 'string' ? entry.model.trim() : ''
    return mark && model ? [{ mark, model }] : []
  })
}

function matchesModel(candidate: RouterChainEntry, parsed: CcsClaudeModel): boolean {
  return candidate.mark === parsed.mark && candidate.model === parsed.model
}

/**
 * Ordered fallback models for `currentModel` from the router panel's `/api/state`: the agent's
 * own candidate chain when it names the model, otherwise the quota fallback main chain.
 */
export function routerFallbackModelCandidates(
  routerState: unknown,
  currentModel: string,
  agentName?: string
): string[] {
  const parsed = parseCcsClaudeModel(currentModel)
  if (!parsed || !isPlainObject(routerState)) {
    return []
  }
  const config = isPlainObject(routerState.config) ? routerState.config : null
  const agents = Array.isArray(routerState.agents) ? routerState.agents : []
  const chainOf = (name: string): RouterChainEntry[] => {
    const agentEntry = config && isPlainObject(config.agents) ? config.agents[name] : undefined
    return Array.isArray(agentEntry)
      ? routerChainEntries(agentEntry)
      : isPlainObject(agentEntry)
        ? routerChainEntries(agentEntry.candidates ?? agentEntry)
        : []
  }
  const named = agentName
    ? agents.find(
        (entry): entry is { name: string } =>
          isPlainObject(entry) && typeof entry.name === 'string' && entry.name === agentName
      )
    : undefined
  let agentChain = named ? chainOf(named.name) : []
  if (agentChain.length === 0) {
    const agent = agents.find(
      (entry): entry is { name: string; desiredModel: string } =>
        isPlainObject(entry) &&
        typeof entry.name === 'string' &&
        typeof entry.desiredModel === 'string' &&
        entry.desiredModel.trim() === currentModel.trim()
    )
    agentChain = agent ? chainOf(agent.name) : []
  }
  const mainChain =
    config && isPlainObject(config.quotaFallback)
      ? routerChainEntries(config.quotaFallback.mainChain)
      : []
  const chain = agentChain.length > 0 ? agentChain : mainChain
  const seen = new Set<string>([currentModel.trim()])
  const candidates: string[] = []
  for (const entry of chain) {
    if (matchesModel(entry, parsed)) {
      continue
    }
    const full = `ccs-claude-${entry.mark}--${entry.model}${parsed.suffix}`
    if (seen.has(full)) {
      continue
    }
    seen.add(full)
    candidates.push(full)
  }
  return candidates
}

/** Candidate chain minus models still in cooldown, bounded to what one `--fallback-model` flag carries. */
export function selectWorkerFallbackModels(input: {
  currentModel: string
  routerState: unknown
  cooldowns: Readonly<Record<string, number>>
  now: number
  maxCandidates?: number
  agentName?: string
}): string[] {
  const max = input.maxCandidates ?? WORKER_MODEL_FALLBACK_MAX_CANDIDATES
  return routerFallbackModelCandidates(input.routerState, input.currentModel, input.agentName)
    .filter((candidate) => (input.cooldowns[candidate] ?? 0) <= input.now)
    .slice(0, max)
}

function workerModelFallbackRoot(root?: string): string {
  return (
    root ??
    process.env.YARD_WORKER_MODEL_FALLBACK_ROOT ??
    join(homedir(), '.yard', 'worker-model-fallback')
  )
}

export function workerModelFallbackAuditPath(root?: string): string {
  return join(workerModelFallbackRoot(root), 'audit.ndjson')
}

function workerModelFallbackStatePath(root?: string): string {
  return join(workerModelFallbackRoot(root), 'state.json')
}

type WorkerModelFallbackState = {
  cooldowns: Record<string, number>
  continuations: Record<string, { model: string; at: number }>
}

async function readState(root?: string): Promise<WorkerModelFallbackState> {
  try {
    const parsed = JSON.parse(await readFile(workerModelFallbackStatePath(root), 'utf8'))
    if (isPlainObject(parsed)) {
      const cooldowns = isPlainObject(parsed.cooldowns) ? parsed.cooldowns : {}
      const continuations = isPlainObject(parsed.continuations) ? parsed.continuations : {}
      return {
        cooldowns: Object.fromEntries(
          Object.entries(cooldowns).filter(
            (entry): entry is [string, number] => typeof entry[1] === 'number'
          )
        ),
        continuations: Object.fromEntries(
          Object.entries(continuations).filter(
            (entry): entry is [string, { model: string; at: number }] =>
              isPlainObject(entry[1]) &&
              typeof entry[1].model === 'string' &&
              typeof entry[1].at === 'number'
          )
        )
      }
    }
  } catch {
    // Missing or unreadable state starts empty; a fallback never fails on its ledger.
  }
  return { cooldowns: {}, continuations: {} }
}

async function writeState(state: WorkerModelFallbackState, root?: string): Promise<void> {
  try {
    const file = workerModelFallbackStatePath(root)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(state), 'utf8')
  } catch {
    // A ledger write failure must never fail or repeat a fallback.
  }
}

let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task)
  writeChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

/** Resolves when queued audit/ledger writes have settled (tests, shutdown). */
export function flushWorkerModelFallbackWrites(): Promise<void> {
  return writeChain.then(() => undefined)
}

export async function readWorkerModelFallbackCooldowns(
  root?: string,
  now = Date.now()
): Promise<Record<string, number>> {
  const state = await enqueueWrite(() => readState(root))
  return Object.fromEntries(Object.entries(state.cooldowns).filter(([, until]) => until > now))
}

function auditField(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined
  }
  const text = String(value).replace(/\s+/g, ' ').trim()
  if (!text) {
    return undefined
  }
  return Array.from(text, (ch) =>
    /[A-Za-z0-9_.: -]/.test(ch) || ch === '[' || ch === ']' ? ch : '?'
  )
    .join('')
    .slice(0, max)
}

export type WorkerModelFallbackAuditEntry = {
  ts: string
  event: 'retry' | 'fallback' | 'failed'
  sessionId?: string
  originalModel: string
  error?: string
  retryCount?: number
  maxRetries?: number
  switchedModel?: string
  trigger?: string
}

async function appendAudit(entry: WorkerModelFallbackAuditEntry, root?: string): Promise<void> {
  try {
    const file = workerModelFallbackAuditPath(root)
    await mkdir(dirname(file), { recursive: true })
    await appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch {
    // Audit is best effort and never carries credentials; a failed write must not fail the turn.
  }
}

export function recordWorkerModelRetryAudit(input: {
  root?: string
  now?: number
  sessionId?: string
  originalModel: string
  attempt: number
  maxRetries?: number
  error?: string
}): Promise<void> {
  const originalModel = auditField(input.originalModel, MODEL_FIELD_MAX)
  if (!originalModel) {
    return Promise.resolve()
  }
  return enqueueWrite(() =>
    appendAudit(
      {
        ts: new Date(input.now ?? Date.now()).toISOString(),
        event: 'retry',
        ...(input.sessionId ? { sessionId: auditField(input.sessionId, MODEL_FIELD_MAX) } : {}),
        originalModel,
        ...(auditField(input.error, ERROR_FIELD_MAX)
          ? { error: auditField(input.error, ERROR_FIELD_MAX) }
          : {}),
        retryCount: input.attempt,
        ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {})
      },
      input.root
    )
  )
}

type WorkerModelContinuationInput = {
  root?: string
  now?: number
  sessionId: string
  originalModel: string
  switchedModel: string
  retryCount?: number
  maxRetries?: number
  error?: string
  trigger?: string
  cooldownMs?: number
}

type WorkerModelContinuationResult = {
  applied: boolean
  reason?: 'already-applied' | 'invalid'
}

/**
 * Records a switch to `switchedModel` (auto after retries or a manual continuation), cools the
 * failed model down and audits it. Repeating the same session+model continuation is a no-op.
 */
export async function continueWorkerWithFallbackModel(
  input: WorkerModelContinuationInput
): Promise<WorkerModelContinuationResult> {
  const originalModel = auditField(input.originalModel, MODEL_FIELD_MAX)
  const switchedModel = auditField(input.switchedModel, MODEL_FIELD_MAX)
  const sessionId = auditField(input.sessionId, MODEL_FIELD_MAX)
  if (!originalModel || !switchedModel || !sessionId || originalModel === switchedModel) {
    return { applied: false, reason: 'invalid' }
  }
  return enqueueWrite(async () => {
    const key = `${sessionId}:${switchedModel}`
    const state = await readState(input.root)
    if (state.continuations[key]) {
      return { applied: false, reason: 'already-applied' as const }
    }
    const now = input.now ?? Date.now()
    state.continuations[key] = { model: switchedModel, at: now }
    state.cooldowns[originalModel] = now + (input.cooldownMs ?? WORKER_MODEL_FALLBACK_COOLDOWN_MS)
    await writeState(state, input.root)
    await appendAudit(
      {
        ts: new Date(now).toISOString(),
        event: 'fallback',
        sessionId,
        originalModel,
        ...(auditField(input.error, ERROR_FIELD_MAX)
          ? { error: auditField(input.error, ERROR_FIELD_MAX) }
          : {}),
        ...(input.retryCount !== undefined ? { retryCount: input.retryCount } : {}),
        ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
        switchedModel,
        ...(input.trigger ? { trigger: auditField(input.trigger, 64) } : {})
      },
      input.root
    )
    return { applied: true as const }
  })
}

export function recordWorkerModelFailureAudit(input: {
  root?: string
  now?: number
  sessionId?: string
  originalModel: string
  retryCount?: number
  maxRetries?: number
  error?: string
}): Promise<void> {
  const originalModel = auditField(input.originalModel, MODEL_FIELD_MAX)
  if (!originalModel) {
    return Promise.resolve()
  }
  return enqueueWrite(() =>
    appendAudit(
      {
        ts: new Date(input.now ?? Date.now()).toISOString(),
        event: 'failed',
        ...(input.sessionId ? { sessionId: auditField(input.sessionId, MODEL_FIELD_MAX) } : {}),
        originalModel,
        ...(auditField(input.error, ERROR_FIELD_MAX)
          ? { error: auditField(input.error, ERROR_FIELD_MAX) }
          : {}),
        ...(input.retryCount !== undefined ? { retryCount: input.retryCount } : {}),
        ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {})
      },
      input.root
    )
  )
}

type CachedRouterState = { at: number; state: unknown }

const routerStateCache = new Map<string, CachedRouterState>()
const routerStateReads = new Map<string, Promise<unknown>>()

export function clearWorkerModelFallbackCache(): void {
  routerStateCache.clear()
  routerStateReads.clear()
}

async function readCachedRouterState(
  stateUrl: string,
  readState: (url: string) => Promise<unknown>,
  now: () => number,
  intervalMs: number
): Promise<unknown> {
  const cached = routerStateCache.get(stateUrl)
  if (cached && now() - cached.at < intervalMs) {
    return cached.state
  }
  let read = routerStateReads.get(stateUrl)
  if (!read) {
    read = readState(stateUrl)
      .then((state) => {
        routerStateCache.set(stateUrl, { at: now(), state })
        return state
      })
      .finally(() => routerStateReads.delete(stateUrl))
    routerStateReads.set(stateUrl, read)
  }
  try {
    return await read
  } catch {
    if (!routerStateCache.has(stateUrl)) {
      routerStateCache.set(stateUrl, { at: now(), state: null })
    }
    return cached?.state ?? null
  }
}

export type WorkerFallbackLaunch = {
  /** Set when the saved primary model is cooling down, so the launch starts on the next candidate. */
  primaryModel?: string
  fallbackModels: string[]
}

/**
 * The primary model and ordered fallback models for a worker launch. A persisted cooldown carries
 * across processes: a cooled saved primary is replaced rather than retried first on restart.
 */
export async function workerFallbackLaunchForLaunch(input: {
  stateUrl: string | null
  model: string
  agentName?: string
  root?: string
  now?: () => number
  readState?: (url: string) => Promise<unknown>
  intervalMs?: number
}): Promise<WorkerFallbackLaunch> {
  if (!input.stateUrl || !input.model.trim() || !parseCcsClaudeModel(input.model)) {
    return { fallbackModels: [] }
  }
  const now = input.now ?? Date.now
  const state = await readCachedRouterState(
    input.stateUrl,
    input.readState ?? defaultReadState,
    now,
    input.intervalMs ?? STATE_POLL_INTERVAL_MS
  )
  if (!state) {
    return { fallbackModels: [] }
  }
  const nowMs = now()
  const cooldowns = await readWorkerModelFallbackCooldowns(input.root, nowMs)
  const candidates = routerFallbackModelCandidates(state, input.model, input.agentName).filter(
    (candidate) => (cooldowns[candidate] ?? 0) <= nowMs
  )
  const current = input.model.trim()
  if ((cooldowns[current] ?? 0) <= nowMs) {
    return { fallbackModels: candidates.slice(0, WORKER_MODEL_FALLBACK_MAX_CANDIDATES) }
  }
  const [primaryModel, ...rest] = candidates
  return primaryModel
    ? {
        primaryModel,
        fallbackModels: rest.slice(0, WORKER_MODEL_FALLBACK_MAX_CANDIDATES)
      }
    : { fallbackModels: [] }
}
