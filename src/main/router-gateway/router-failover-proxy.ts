// Loopback failover proxy for the model-router gateway (item 107 Phase A).
// It only ever forwards to the two configured upstreams: the router gateway
// (when healthy) and the direct upstream (Phase C reader). Sessions point their
// ANTHROPIC_BASE_URL here only when the failover flag is on, so one long-lived
// session survives a gateway restart without changing its spawn-time env.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { DIRECT_ANTHROPIC_BASE_URL, effectiveRouterGatewayUrl } from './router-health'
import { sameRouterEndpoint } from './router-endpoint-matching'
import {
  attemptUpstream,
  endpointForUrl,
  errorSummary,
  isAddressInUse,
  readRequestBody,
  sendJson,
  type RouterFailoverProxyAttemptOutcome,
  type TargetEndpoint
} from './router-failover-proxy-http'
import {
  DEFAULT_ROUTER_FAILOVER_PROXY_PORT,
  ROUTER_FAILOVER_CONNECT_TIMEOUT_MS,
  ROUTER_FAILOVER_MAX_BODY_BYTES,
  ROUTER_FAILOVER_MAX_CONCURRENT_REQUESTS,
  ROUTER_FAILOVER_PROXY_HOST,
  ROUTER_FAILOVER_STATE_POLL_INTERVAL_MS,
  ROUTER_FAILOVER_UPSTREAM_HEADERS_TIMEOUT_MS,
  ROUTER_OFFLINE_ERROR_TYPE,
  createDiagnosticsRecorder,
  defaultReadState,
  isPlainObject,
  parseRouterAgentModels,
  rewriteRouterModel,
  type DiagnosticsRecorder,
  type RouterFailoverProxyDiagnostics,
  type RouterFailoverProxyLogEntry,
  type RouterFailoverProxyRuntimeStatus
} from './router-failover-proxy-policy'

export {
  ROUTER_OFFLINE_ERROR_TYPE,
  parseRouterAgentModels,
  routerStateUrlForGateway,
  type RouterFailoverProxyRuntimeStatus
} from './router-failover-proxy-policy'
export { isRetryableConnectFailure } from './router-failover-proxy-http'

export type RouterFailoverProxyDeps = {
  /** Current effective gateway URL; null means routing is off and traffic goes direct. */
  getGatewayUrl: () => string | null | undefined
  /** Phase C health decision: fresh snapshot reuse, otherwise one short fresh probe. */
  isGatewayOnline: (gatewayUrl: string) => Promise<boolean>
  /** Phase C direct-upstream reader. */
  readDirectUrl: (gatewayUrl: string | null) => Promise<string>
  /** Full /api/state URL of the router panel; null disables agent-model caching. */
  getStateUrl?: () => string | null
  readState?: (stateUrl: string) => Promise<unknown>
  preferredPort?: number
  connectTimeoutMs?: number
  upstreamHeadersTimeoutMs?: number
  maxBodyBytes?: number
  maxConcurrentRequests?: number
  statePollIntervalMs?: number
  /** Test seam; defaults to https://api.anthropic.com. */
  officialDirectUrl?: string
  now?: () => number
  log?: (entry: RouterFailoverProxyLogEntry) => void
}

export type RouterFailoverProxy = {
  start(): Promise<{ port: number; url: string }>
  stop(): Promise<void>
  status(): RouterFailoverProxyRuntimeStatus
  diagnostics(): RouterFailoverProxyDiagnostics
  refreshRouterState(): Promise<void>
}

type DirectTarget = {
  endpoint: TargetEndpoint
  fallbackReason: 'direct-invalid' | 'direct-self' | null
}

type AgentModelCache = {
  refresh: () => Promise<void>
  maybeRefresh: () => void
  start: () => void
  lookup: (agent: string) => string | undefined
}

function createAgentModelCache(args: {
  getStateUrl?: () => string | null
  readState: (stateUrl: string) => Promise<unknown>
  intervalMs: number
  now: () => number
}): AgentModelCache {
  let models = new Map<string, string>()
  let lastRefreshAt: number | null = null
  let inFlight: Promise<void> | null = null

  const refresh = (): Promise<void> => {
    if (inFlight !== null) {
      return inFlight
    }
    const stateUrl = args.getStateUrl?.() ?? null
    if (stateUrl === null) {
      return Promise.resolve()
    }
    const run = (async (): Promise<void> => {
      try {
        const state = await args.readState(stateUrl)
        if (isPlainObject(state) && Array.isArray(state.agents)) {
          models = parseRouterAgentModels(state)
        }
      } catch {
        // Panel unreachable: keep the last good mapping; forwarding is unaffected.
      } finally {
        lastRefreshAt = args.now()
        inFlight = null
      }
    })()
    inFlight = run
    return run
  }

  const maybeRefresh = (): void => {
    if (args.getStateUrl === undefined || inFlight !== null) {
      return
    }
    if (lastRefreshAt !== null && args.now() - lastRefreshAt < args.intervalMs) {
      return
    }
    void refresh()
  }

  const start = (): void => {
    void refresh()
  }

  return { refresh, maybeRefresh, start, lookup: (agent) => models.get(agent) }
}

type ProxyServerLifecycle = {
  start(): Promise<{ port: number; url: string }>
  stop(): Promise<void>
  status(): RouterFailoverProxyRuntimeStatus
}

function createProxyServerLifecycle(args: {
  handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  preferredPort: number
  onListening: () => void
}): ProxyServerLifecycle {
  let server: Server | null = null
  let startPromise: Promise<{ port: number; url: string }> | null = null
  let listeningPort: number | null = null
  let listeningUrl: string | null = null
  let statusError: string | null = null

  const listenOn = (port: number): Promise<Server> =>
    new Promise((resolve, reject) => {
      const candidate = createServer((req, res) => {
        void args.handleRequest(req, res)
      })
      candidate.requestTimeout = 0
      candidate.on('connect', (_req, socket) => {
        socket.end('HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n')
      })
      const onError = (error: Error): void => {
        candidate.removeListener('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        candidate.removeListener('error', onError)
        candidate.on('error', (error) => {
          statusError = errorSummary(error)
        })
        resolve(candidate)
      }
      candidate.once('error', onError)
      candidate.once('listening', onListening)
      candidate.listen(port, ROUTER_FAILOVER_PROXY_HOST)
    })

  const start = (): Promise<{ port: number; url: string }> => {
    if (startPromise !== null) {
      return startPromise
    }
    const attempt = (async (): Promise<{ port: number; url: string }> => {
      try {
        let bound: Server
        try {
          bound = await listenOn(args.preferredPort)
        } catch (error) {
          if (args.preferredPort === 0 || !isAddressInUse(error)) {
            throw error
          }
          bound = await listenOn(0)
        }
        server = bound
        const address = bound.address()
        const port =
          typeof address === 'object' && address !== null ? address.port : args.preferredPort
        listeningPort = port
        listeningUrl = `http://${ROUTER_FAILOVER_PROXY_HOST}:${port}`
        statusError = null
        args.onListening()
        return { port, url: listeningUrl }
      } catch (error) {
        statusError = errorSummary(error)
        startPromise = null
        throw error
      }
    })()
    startPromise = attempt
    void attempt.catch(() => {
      if (startPromise === attempt) {
        startPromise = null
      }
    })
    return attempt
  }

  const stop = async (): Promise<void> => {
    const current = server
    server = null
    startPromise = null
    listeningPort = null
    listeningUrl = null
    statusError = null
    if (current !== null) {
      current.closeAllConnections()
      await new Promise<void>((resolve) => current.close(() => resolve()))
    }
  }

  const status = (): RouterFailoverProxyRuntimeStatus => ({
    listening: server !== null && listeningUrl !== null,
    url: listeningUrl,
    port: listeningPort,
    error: statusError
  })

  return { start, stop, status }
}

function sendAttemptFailure(
  res: ServerResponse,
  outcome: Extract<RouterFailoverProxyAttemptOutcome, { kind: 'failed' }>
): void {
  if (outcome.timedOut) {
    sendJson(res, 504, 'api_error', `Upstream timed out (${outcome.reason}).`)
    return
  }
  sendJson(res, 502, 'api_error', `Upstream request failed (${outcome.reason}).`)
}

type DirectSendArgs = {
  req: IncomingMessage
  res: ServerResponse
  body: Buffer
  gatewayUrl: string | null
  mode: 'direct' | 'direct-fallback'
  reason: string
}

type DirectSendContext = {
  resolveTarget: (gatewayUrl: string | null) => Promise<DirectTarget | null>
  lookupModel: (agent: string) => string | undefined
  forward: (
    endpoint: TargetEndpoint,
    req: IncomingMessage,
    res: ServerResponse,
    body: Buffer,
    rewriteChanged: boolean
  ) => Promise<RouterFailoverProxyAttemptOutcome>
  record: DiagnosticsRecorder['record']
}

async function sendDirectRequest(args: DirectSendArgs, ctx: DirectSendContext): Promise<void> {
  const target = await ctx.resolveTarget(args.gatewayUrl)
  if (target === null) {
    ctx.record('error', 'direct-invalid', null)
    sendJson(args.res, 502, 'api_error', 'No usable direct upstream is configured.')
    return
  }
  const rewritten = rewriteRouterModel(args.body, ctx.lookupModel)
  if (rewritten.kind === 'missing') {
    const reason = `no cached model for router:${rewritten.agent}`
    ctx.record('router-offline', reason, 503)
    sendJson(
      args.res,
      503,
      ROUTER_OFFLINE_ERROR_TYPE,
      `Router gateway is offline and no cached model is available for router:${rewritten.agent}.`
    )
    return
  }
  const outcome = await ctx.forward(
    target.endpoint,
    args.req,
    args.res,
    rewritten.body,
    rewritten.kind === 'rewritten'
  )
  if (outcome.kind === 'client-aborted') {
    return
  }
  if (outcome.kind === 'response-started') {
    ctx.record(args.mode, args.reason, outcome.status)
    return
  }
  ctx.record('error', outcome.reason, null)
  sendAttemptFailure(args.res, outcome)
}

export function createRouterFailoverProxy(deps: RouterFailoverProxyDeps): RouterFailoverProxy {
  const preferredPort = deps.preferredPort ?? DEFAULT_ROUTER_FAILOVER_PROXY_PORT
  const connectTimeoutMs = deps.connectTimeoutMs ?? ROUTER_FAILOVER_CONNECT_TIMEOUT_MS
  const upstreamHeadersTimeoutMs =
    deps.upstreamHeadersTimeoutMs ?? ROUTER_FAILOVER_UPSTREAM_HEADERS_TIMEOUT_MS
  const maxBodyBytes = deps.maxBodyBytes ?? ROUTER_FAILOVER_MAX_BODY_BYTES
  const maxConcurrentRequests =
    deps.maxConcurrentRequests ?? ROUTER_FAILOVER_MAX_CONCURRENT_REQUESTS
  const officialDirectUrl = deps.officialDirectUrl ?? DIRECT_ANTHROPIC_BASE_URL
  const now = deps.now ?? Date.now
  const readState = deps.readState ?? defaultReadState
  const logger =
    deps.log ??
    ((entry: RouterFailoverProxyLogEntry): void => {
      console.info(
        `[router-failover-proxy] mode=${entry.mode} reason=${entry.reason ?? '-'} status=${entry.status ?? '-'}`
      )
    })
  const recorder = createDiagnosticsRecorder(now, logger)
  const modelCache = createAgentModelCache({
    ...(deps.getStateUrl ? { getStateUrl: deps.getStateUrl } : {}),
    readState,
    intervalMs: deps.statePollIntervalMs ?? ROUTER_FAILOVER_STATE_POLL_INTERVAL_MS,
    now
  })
  const lifecycleHolder: { current: ProxyServerLifecycle | null } = { current: null }
  let activeRequests = 0

  const isSelfEndpoint = (endpoint: TargetEndpoint): boolean => {
    const selfPort = lifecycleHolder.current?.status().port ?? null
    if (selfPort === null) {
      return false
    }
    return sameRouterEndpoint(
      { host: endpoint.host, port: endpoint.port },
      { host: ROUTER_FAILOVER_PROXY_HOST, port: selfPort }
    )
  }

  const resolveDirectTarget = async (gatewayUrl: string | null): Promise<DirectTarget | null> => {
    let candidate = ''
    try {
      candidate = (await deps.readDirectUrl(gatewayUrl)).trim()
    } catch {
      candidate = ''
    }
    const endpoint = candidate === '' ? null : endpointForUrl(candidate)
    if (endpoint !== null && !isSelfEndpoint(endpoint)) {
      return { endpoint, fallbackReason: null }
    }
    const fallback = endpointForUrl(officialDirectUrl)
    if (fallback === null || isSelfEndpoint(fallback)) {
      return null
    }
    return {
      endpoint: fallback,
      fallbackReason: endpoint === null ? 'direct-invalid' : 'direct-self'
    }
  }

  const forward = (
    endpoint: TargetEndpoint,
    req: IncomingMessage,
    res: ServerResponse,
    body: Buffer,
    rewriteChanged: boolean
  ): Promise<RouterFailoverProxyAttemptOutcome> =>
    attemptUpstream({
      endpoint,
      req,
      res,
      body,
      rewriteChanged,
      connectTimeoutMs,
      upstreamHeadersTimeoutMs,
      onStreamFailure: recorder.recordStreamError
    })

  const sendDirect = (args: DirectSendArgs): Promise<void> =>
    sendDirectRequest(args, {
      resolveTarget: resolveDirectTarget,
      lookupModel: modelCache.lookup,
      forward,
      record: recorder.record
    })

  const routeRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    body: Buffer
  ): Promise<void> => {
    modelCache.maybeRefresh()
    const gatewayUrl = effectiveRouterGatewayUrl(deps.getGatewayUrl())
    let online = false
    if (gatewayUrl !== null) {
      try {
        online = await deps.isGatewayOnline(gatewayUrl)
      } catch {
        online = false
      }
    }
    const gatewayEndpoint = gatewayUrl === null ? null : endpointForUrl(gatewayUrl)
    if (online && gatewayEndpoint !== null && !isSelfEndpoint(gatewayEndpoint)) {
      const outcome = await forward(gatewayEndpoint, req, res, body, false)
      if (outcome.kind === 'client-aborted') {
        return
      }
      if (outcome.kind === 'response-started') {
        recorder.record('router', null, outcome.status)
        return
      }
      if (!outcome.retryable) {
        recorder.record('error', outcome.reason, null)
        sendAttemptFailure(res, outcome)
        return
      }
      await sendDirect({
        req,
        res,
        body,
        gatewayUrl,
        mode: 'direct-fallback',
        reason: outcome.reason
      })
      return
    }
    const reason =
      gatewayUrl === null ? 'gateway-disabled' : online ? 'gateway-self' : 'gateway-offline'
    await sendDirect({ req, res, body, gatewayUrl, mode: 'direct', reason })
  }

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (activeRequests >= maxConcurrentRequests) {
      sendJson(res, 503, 'overloaded_error', 'Router failover proxy is busy.')
      return
    }
    activeRequests += 1
    let released = false
    const release = (): void => {
      if (released) {
        return
      }
      released = true
      activeRequests -= 1
    }
    res.once('close', release)
    try {
      const url = req.url
      if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) {
        sendJson(
          res,
          400,
          'invalid_request_error',
          'Only origin-form request targets are accepted.'
        )
        return
      }
      const bodyResult = await readRequestBody(req, maxBodyBytes)
      if (!bodyResult.ok) {
        if (bodyResult.kind === 'too-large') {
          req.resume()
          sendJson(res, 413, 'invalid_request_error', 'Request body is too large.')
        }
        return
      }
      await routeRequest(req, res, bodyResult.body)
    } catch {
      if (!res.headersSent && !res.destroyed) {
        sendJson(res, 502, 'api_error', 'Router failover proxy failed to forward the request.')
      } else {
        res.destroy()
      }
    }
  }

  const lifecycle = createProxyServerLifecycle({
    handleRequest,
    preferredPort,
    onListening: () => modelCache.start()
  })
  lifecycleHolder.current = lifecycle

  return {
    start: lifecycle.start,
    stop: lifecycle.stop,
    status: lifecycle.status,
    diagnostics: () => ({ ...recorder.diagnostics }),
    refreshRouterState: modelCache.refresh
  }
}
