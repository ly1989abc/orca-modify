// Low-level HTTP forwarding for the loopback failover proxy: one upstream
// attempt, streamed straight through, plus the request/response header and body
// plumbing it needs. No policy decisions live here.

import {
  request as httpRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type RequestOptions,
  type ServerResponse
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Socket } from 'node:net'
import { routerGatewayHostPort } from './router-endpoint-matching'

const RETRYABLE_CONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ECONNECTTIMEOUT',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH'
])

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
  'host',
  'content-length'
])

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
])

export type TargetEndpoint = {
  url: string
  requestUrl: URL
  host: string
  hostname: string
  port: number
  protocol: 'http:' | 'https:'
}

export type RouterFailoverProxyAttemptOutcome =
  | { kind: 'response-started'; status: number }
  | { kind: 'failed'; retryable: boolean; timedOut: boolean; reason: string }
  | { kind: 'client-aborted' }

type BodyReadResult = { ok: true; body: Buffer } | { ok: false; kind: 'too-large' | 'aborted' }

export function isRetryableConnectFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false
  }
  return typeof error.code === 'string' && RETRYABLE_CONNECT_ERROR_CODES.has(error.code)
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    if (typeof code === 'string' && code) {
      return code
    }
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return 'unknown'
}

export function errorSummary(error: unknown): string {
  return errorCode(error)
}

function upstreamError(code: string, message: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(message)
  error.code = code
  return error
}

export function endpointForUrl(raw: string): TargetEndpoint | null {
  const target = routerGatewayHostPort(raw)
  if (target === null) {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }
  return {
    url: raw,
    requestUrl: parsed,
    host: target.host,
    hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: target.port,
    protocol: parsed.protocol
  }
}

export function isAddressInUse(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false
  }
  return error.code === 'EADDRINUSE'
}

export function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<BodyReadResult> {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    return Promise.resolve({ ok: false, kind: 'too-large' })
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const cleanup = (): void => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('aborted', onAborted)
      req.off('error', onError)
    }
    const finish = (result: BodyReadResult): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(result)
    }
    const onData = (chunk: Buffer): void => {
      total += chunk.length
      if (total > maxBytes) {
        req.pause()
        finish({ ok: false, kind: 'too-large' })
        return
      }
      chunks.push(chunk)
    }
    const onEnd = (): void => finish({ ok: true, body: Buffer.concat(chunks) })
    const onAborted = (): void => finish({ ok: false, kind: 'aborted' })
    const onError = (): void => finish({ ok: false, kind: 'aborted' })
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('aborted', onAborted)
    req.on('error', onError)
  })
}

export function sendJson(res: ServerResponse, status: number, type: string, message: string): void {
  if (res.headersSent || res.destroyed) {
    res.destroy()
    return
  }
  const payload = JSON.stringify({ type: 'error', error: { type, message } })
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(payload))
  })
  res.end(payload)
}

function connectionTokens(headers: IncomingHttpHeaders): Set<string> {
  const raw = headers.connection
  if (typeof raw !== 'string') {
    return new Set()
  }
  return new Set(
    raw
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean)
  )
}

function buildForwardHeaders(
  req: IncomingMessage,
  body: Buffer,
  endpoint: TargetEndpoint,
  rewriteChanged: boolean
): OutgoingHttpHeaders {
  const tokens = connectionTokens(req.headers)
  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue
    }
    const lower = name.toLowerCase()
    if (HOP_BY_HOP_REQUEST_HEADERS.has(lower) || tokens.has(lower)) {
      continue
    }
    headers[lower] = value
  }
  headers.host = endpoint.requestUrl.host
  headers.connection = 'close'
  const hadFraming =
    req.headers['content-length'] !== undefined || req.headers['transfer-encoding'] !== undefined
  const method = (req.method ?? 'GET').toUpperCase()
  if (
    body.length > 0 ||
    hadFraming ||
    rewriteChanged ||
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH'
  ) {
    headers['content-length'] = String(body.length)
  }
  return headers
}

function filterResponseHeaders(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  const tokens = connectionTokens(headers)
  const filtered: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue
    }
    const lower = name.toLowerCase()
    if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower) || tokens.has(lower)) {
      continue
    }
    filtered[lower] = value
  }
  return filtered
}

type UpstreamAttemptArgs = {
  endpoint: TargetEndpoint
  req: IncomingMessage
  res: ServerResponse
  body: Buffer
  rewriteChanged: boolean
  connectTimeoutMs: number
  upstreamHeadersTimeoutMs: number
  onStreamFailure: (reason: string) => void
}

export function attemptUpstream(
  args: UpstreamAttemptArgs
): Promise<RouterFailoverProxyAttemptOutcome> {
  return new Promise((resolve) => {
    let settled = false
    const settle = (outcome: RouterFailoverProxyAttemptOutcome): void => {
      if (settled) {
        return
      }
      settled = true
      resolve(outcome)
    }
    let clientGone = false
    let responseStarted = false
    let streamFailureReported = false
    const reportStreamFailure = (reason: string): void => {
      if (clientGone || streamFailureReported) {
        return
      }
      streamFailureReported = true
      args.onStreamFailure(reason)
    }
    let upstreamRes: IncomingMessage | null = null
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    let headersTimer: ReturnType<typeof setTimeout> | undefined
    const clearTimers = (): void => {
      if (connectTimer !== undefined) {
        clearTimeout(connectTimer)
        connectTimer = undefined
      }
      if (headersTimer !== undefined) {
        clearTimeout(headersTimer)
        headersTimer = undefined
      }
    }

    const headers = buildForwardHeaders(args.req, args.body, args.endpoint, args.rewriteChanged)
    const options: RequestOptions = {
      protocol: args.endpoint.protocol,
      hostname: args.endpoint.hostname,
      port: args.endpoint.port,
      method: args.req.method ?? 'GET',
      path: args.req.url ?? '/',
      headers,
      agent: false
    }
    let upstreamReq: ClientRequest
    try {
      upstreamReq =
        args.endpoint.protocol === 'https:' ? httpsRequest(options) : httpRequest(options)
    } catch (error) {
      settle({ kind: 'failed', retryable: false, timedOut: false, reason: errorSummary(error) })
      return
    }

    const onClientClose = (): void => {
      if (args.res.writableFinished) {
        return
      }
      clientGone = true
      clearTimers()
      upstreamReq.destroy()
      upstreamRes?.destroy()
      settle({ kind: 'client-aborted' })
    }
    args.res.once('close', onClientClose)

    // Settle as soon as a timeout fires: a runtime may report the destroyed socket's error late,
    // and the caller must fall back (or answer 504) without waiting for the OS connect timeout.
    const failWithTimeout = (
      code: 'ECONNECTTIMEOUT' | 'EUPSTREAMTIMEOUT',
      message: string
    ): void => {
      if (settled) {
        return
      }
      clearTimers()
      upstreamReq.destroy(upstreamError(code, message))
      settle({
        kind: 'failed',
        retryable: code === 'ECONNECTTIMEOUT',
        timedOut: true,
        reason: code
      })
    }
    connectTimer = setTimeout(() => {
      failWithTimeout('ECONNECTTIMEOUT', 'upstream connect timeout')
    }, args.connectTimeoutMs)
    const clearConnectTimer = (): void => {
      if (connectTimer !== undefined) {
        clearTimeout(connectTimer)
        connectTimer = undefined
      }
    }
    upstreamReq.on('socket', (socket: Socket) => {
      if (socket.readyState === 'open') {
        clearConnectTimer()
        return
      }
      socket.once('connect', clearConnectTimer)
      socket.once('secureConnect', clearConnectTimer)
    })

    upstreamReq.on('finish', () => {
      if (settled || responseStarted) {
        return
      }
      headersTimer = setTimeout(() => {
        failWithTimeout('EUPSTREAMTIMEOUT', 'upstream response headers timeout')
      }, args.upstreamHeadersTimeoutMs)
    })

    upstreamReq.on('response', (incoming) => {
      if (settled) {
        incoming.destroy()
        upstreamReq.destroy()
        return
      }
      clearTimers()
      responseStarted = true
      upstreamRes = incoming
      const status = incoming.statusCode ?? 502
      const responseHeaders = filterResponseHeaders(incoming.headers)
      if (incoming.statusMessage) {
        args.res.writeHead(status, incoming.statusMessage, responseHeaders)
      } else {
        args.res.writeHead(status, responseHeaders)
      }
      args.res.flushHeaders()
      settle({ kind: 'response-started', status })
      incoming.on('error', () => {
        reportStreamFailure('upstream-response-error')
        args.res.destroy()
      })
      incoming.on('aborted', () => {
        reportStreamFailure('upstream-response-aborted')
        args.res.destroy()
      })
      incoming.on('close', () => {
        if (!incoming.complete) {
          reportStreamFailure('upstream-response-incomplete')
          args.res.destroy()
        }
      })
      incoming.on('end', () => {
        args.res.off('close', onClientClose)
      })
      incoming.pipe(args.res)
    })

    upstreamReq.on('error', (error) => {
      clearTimers()
      if (settled && !responseStarted) {
        return
      }
      if (responseStarted) {
        reportStreamFailure(errorSummary(error))
        args.res.destroy()
        return
      }
      if (clientGone || args.res.destroyed) {
        settle({ kind: 'client-aborted' })
        return
      }
      const reason = errorSummary(error)
      settle({
        kind: 'failed',
        retryable: isRetryableConnectFailure(error),
        timedOut: reason === 'ECONNECTTIMEOUT' || reason === 'EUPSTREAMTIMEOUT',
        reason
      })
    })

    upstreamReq.end(args.body)
  })
}
