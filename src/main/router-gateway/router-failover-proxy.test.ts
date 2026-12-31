import { once } from 'node:events'
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type RequestListener
} from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { isRetryableConnectFailure } from './router-failover-proxy'
import {
  closedPort,
  jsonHeaders,
  messageBody,
  registerCleanup,
  runTestCleanups,
  send,
  startProxy,
  startServer,
  withTimeout
} from './testing/router-failover-proxy.test-fixture'

afterEach(runTestCleanups)

describe('router-failover-proxy：在线走网关', () => {
  it('保留 method/path/query/headers/body 转发到网关，不记录凭据', async () => {
    const gatewaySeen: {
      method?: string
      url?: string
      headers?: IncomingHttpHeaders
      body?: string
    } = {}
    const gateway = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        gatewaySeen.method = req.method
        gatewaySeen.url = req.url
        gatewaySeen.headers = req.headers
        gatewaySeen.body = Buffer.concat(chunks).toString('utf8')
        res.writeHead(201, { 'content-type': 'application/json', 'x-upstream': 'gateway' })
        res.end('{"ok":"gateway"}')
      })
    })
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const logEntries: unknown[] = []
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url,
      log: (entry) => logEntries.push(entry)
    })

    const body = messageBody('claude-x')
    const result = await send(target, '/v1/messages?beta=1&trace=2', {
      method: 'POST',
      headers: {
        ...jsonHeaders,
        authorization: 'Bearer secret-token',
        'x-custom': 'keep-me'
      },
      body
    })

    expect(result.status).toBe(201)
    expect(result.headers['x-upstream']).toBe('gateway')
    expect(result.body).toBe('{"ok":"gateway"}')
    expect(gatewaySeen.method).toBe('POST')
    expect(gatewaySeen.url).toBe('/v1/messages?beta=1&trace=2')
    expect(gatewaySeen.headers?.authorization).toBe('Bearer secret-token')
    expect(gatewaySeen.headers?.['x-custom']).toBe('keep-me')
    expect(gatewaySeen.headers?.['content-length']).toBe(String(Buffer.byteLength(body)))
    expect(gatewaySeen.headers?.host).toBe(`127.0.0.1:${gateway.port}`)
    expect(gatewaySeen.body).toBe(body)
    expect(direct.hits()).toBe(0)
    expect(JSON.stringify(logEntries)).not.toContain('secret-token')
    expect(JSON.stringify(logEntries)).not.toContain('claude-x')
  })
})

describe('router-failover-proxy：离线与回退', () => {
  it('离线时直接转直连上游，跳过网关', async () => {
    const gateway = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"gateway"}')
    })
    let directBody = ''
    const direct = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        directBody = Buffer.concat(chunks).toString('utf8')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":"direct"}')
      })
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => false,
      readDirectUrl: async () => direct.url
    })

    const body = messageBody('claude-sonnet')
    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body
    })

    expect(result.status).toBe(200)
    expect(result.body).toBe('{"ok":"direct"}')
    expect(gateway.hits()).toBe(0)
    expect(direct.hits()).toBe(1)
    expect(directBody).toBe(body)
    expect(proxy.diagnostics().direct).toBe(1)
  })

  it('在线但网关连接失败时重试一次直连（direct-fallback）', async () => {
    const deadGatewayPort = await closedPort()
    const direct = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => `http://127.0.0.1:${deadGatewayPort}`,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url
    })

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('claude-sonnet')
    })

    expect(result.status).toBe(200)
    expect(result.body).toBe('{"ok":"direct"}')
    expect(direct.hits()).toBe(1)
    expect(proxy.diagnostics().directFallback).toBe(1)
    expect(proxy.diagnostics().lastMode).toBe('direct-fallback')
    expect(proxy.diagnostics().lastReason).toBe('ECONNREFUSED')
  })

  it('网关恢复后下一次请求自动回到网关', async () => {
    const gateway = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"gateway"}')
    })
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    let online = false
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => online,
      readDirectUrl: async () => direct.url
    })

    const first = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })
    expect(first.body).toBe('{"ok":"direct"}')

    online = true
    const second = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })
    expect(second.body).toBe('{"ok":"gateway"}')
    expect(gateway.hits()).toBe(1)
    expect(direct.hits()).toBe(1)
  })

  it('活会话连续请求跨网关断连与恢复', async () => {
    let gatewayUp = true
    const gatewayHandler: RequestListener = (_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"gateway"}')
    }
    const firstGateway = await startServer(gatewayHandler)
    const gatewayPort = firstGateway.port
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => `http://127.0.0.1:${gatewayPort}`,
      isGatewayOnline: async () => gatewayUp,
      readDirectUrl: async () => direct.url
    })

    const call = () =>
      send(target, '/v1/messages', { method: 'POST', headers: jsonHeaders, body: messageBody('m') })

    expect((await call()).body).toBe('{"ok":"gateway"}')

    gatewayUp = false
    await firstGateway.close()
    expect((await call()).body).toBe('{"ok":"direct"}')

    const secondGateway = createServer(gatewayHandler)
    secondGateway.listen(gatewayPort, '127.0.0.1')
    await once(secondGateway, 'listening')
    registerCleanup(async () => {
      secondGateway.closeAllConnections()
      await new Promise<void>((resolve) => secondGateway.close(() => resolve()))
    })
    gatewayUp = true
    expect((await call()).body).toBe('{"ok":"gateway"}')
    expect(proxy.diagnostics().router).toBe(2)
    expect(proxy.diagnostics().direct).toBe(1)
  })
})

describe('router-failover-proxy：流式与超时', () => {
  it('SSE 响应流式转发，不等待整包', async () => {
    let releaseSecond: () => void = () => {}
    const secondReady = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    const gateway = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.write('data: first\n\n')
      void secondReady.then(() => {
        res.write('data: second\n\n')
        res.end()
      })
    })
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1'
    })

    let seen = ''
    let resolveFirst: (value: string) => void = () => {}
    let resolveSecond: () => void = () => {}
    const firstChunk = new Promise<string>((resolve) => {
      resolveFirst = resolve
    })
    const secondChunk = new Promise<void>((resolve) => {
      resolveSecond = resolve
    })
    const req = httpRequest(
      {
        host: target.host,
        port: target.port,
        path: '/v1/messages',
        method: 'POST',
        headers: jsonHeaders,
        agent: false
      },
      (res) => {
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          seen += chunk
          if (seen.includes('data: first')) {
            resolveFirst(seen)
          }
          if (seen.includes('data: second')) {
            resolveSecond()
          }
        })
        res.on('error', () => {})
      }
    )
    req.on('error', () => {})
    req.end(messageBody('m'))

    const first = await withTimeout(firstChunk, 2_000, 'first SSE chunk')
    expect(first).toContain('data: first')
    expect(first).not.toContain('data: second')
    releaseSecond()
    await withTimeout(secondChunk, 2_000, 'second SSE chunk')
    expect(seen).toContain('data: second')
  })

  it('4xx/5xx 原样透传，不重复重试', async () => {
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { target } = await startProxy({
      getGatewayUrl: () => 'http://127.0.0.1:1',
      isGatewayOnline: async () => false,
      readDirectUrl: async () => direct.url
    })
    const statuses = [400, 401, 403, 429, 500, 501, 502, 503]
    for (const status of statuses) {
      const upstream = await startServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'application/json', 'retry-after': '7' })
        res.end(`{"error":"status-${status}"}`)
      })
      const { target: proxyTarget } = await startProxy({
        getGatewayUrl: () => upstream.url,
        isGatewayOnline: async () => true,
        readDirectUrl: async () => direct.url
      })
      const before = direct.hits()
      const result = await send(proxyTarget, '/v1/messages', {
        method: 'POST',
        headers: jsonHeaders,
        body: messageBody('m')
      })
      expect(result.status).toBe(status)
      expect(result.body).toBe(`{"error":"status-${status}"}`)
      expect(result.headers['retry-after']).toBe('7')
      expect(upstream.hits()).toBe(1)
      expect(direct.hits()).toBe(before)
    }
    void target
  })

  it('已发送响应头后上游失败直接中止，不重试直连', async () => {
    const gateway = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: partial\n\n')
      setTimeout(() => res.destroy(), 20)
    })
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url
    })

    const outcome = await withTimeout(
      new Promise<'aborted' | 'completed'>((resolve, reject) => {
        const req = httpRequest(
          {
            host: target.host,
            port: target.port,
            path: '/v1/messages',
            method: 'POST',
            headers: jsonHeaders,
            agent: false
          },
          (res) => {
            res.on('data', () => {})
            res.on('error', () => resolve('aborted'))
            res.on('close', () => resolve(res.complete ? 'completed' : 'aborted'))
          }
        )
        req.on('error', (error) => reject(error))
        req.end(messageBody('m'))
      }),
      3_000,
      'aborted response'
    )

    expect(outcome).toBe('aborted')
    expect(gateway.hits()).toBe(1)
    expect(direct.hits()).toBe(0)
    expect(proxy.diagnostics().directFallback).toBe(0)
    expect(proxy.diagnostics().errors).toBe(1)
  })

  it('客户端断开时中止上游请求', async () => {
    let upstreamClosed: () => void = () => {}
    const closed = new Promise<void>((resolve) => {
      upstreamClosed = resolve
    })
    const gateway = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: first\n\n')
      res.on('close', () => upstreamClosed())
    })
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1'
    })

    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          host: target.host,
          port: target.port,
          path: '/v1/messages',
          method: 'POST',
          headers: jsonHeaders,
          agent: false
        },
        (res) => {
          res.once('data', () => {
            res.destroy()
            req.destroy()
            resolve()
          })
          res.on('error', () => {})
        }
      )
      req.on('error', () => {})
      req.end(messageBody('m'))
      setTimeout(() => reject(new Error('no response data')), 2_000).unref?.()
    })

    await withTimeout(closed, 2_000, 'upstream close')
  })

  it('上游等待响应头超时返回 504，且不重试直连', async () => {
    const gateway = await startServer((req) => {
      req.on('data', () => {})
    })
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url,
      upstreamHeadersTimeoutMs: 100
    })

    // ast-grep-ignore: test-no-wall-clock -- the deliberate 100ms timeout is the assertion here, not a machine-speed assumption.
    const startedAt = Date.now()
    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })

    expect(result.status).toBe(504)
    expect(result.body).toContain('api_error')
    // ast-grep-ignore: test-no-wall-clock -- verifies the 100ms timeout fires instead of waiting for the OS timeout.
    expect(Date.now() - startedAt).toBeLessThan(3_000)
    expect(direct.hits()).toBe(0)
    expect(proxy.diagnostics().directFallback).toBe(0)
  })

  it('连接超时/不可达按连接级失败降级直连', async () => {
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => 'http://192.0.2.1:81',
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url,
      connectTimeoutMs: 100
    })

    // ast-grep-ignore: test-no-wall-clock -- the deliberate 100ms timeout is the assertion here, not a machine-speed assumption.
    const startedAt = Date.now()
    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })

    expect(result.status).toBe(200)
    expect(result.body).toBe('{"ok":"direct"}')
    expect(direct.hits()).toBe(1)
    // ast-grep-ignore: test-no-wall-clock -- verifies the 100ms timeout fires instead of waiting for the OS timeout.
    expect(Date.now() - startedAt).toBeLessThan(3_000)
    expect(proxy.diagnostics().directFallback).toBe(1)
  })

  it('连接级失败分类：仅列出的错误可重试', () => {
    expect(isRetryableConnectFailure({ code: 'ECONNREFUSED' })).toBe(true)
    expect(isRetryableConnectFailure({ code: 'ECONNRESET' })).toBe(true)
    expect(isRetryableConnectFailure({ code: 'ENOTFOUND' })).toBe(true)
    expect(isRetryableConnectFailure({ code: 'ECONNECTTIMEOUT' })).toBe(true)
    expect(isRetryableConnectFailure({ code: 'EUPSTREAMTIMEOUT' })).toBe(false)
    expect(isRetryableConnectFailure(new Error('boom'))).toBe(false)
    expect(isRetryableConnectFailure(null)).toBe(false)
  })
})
