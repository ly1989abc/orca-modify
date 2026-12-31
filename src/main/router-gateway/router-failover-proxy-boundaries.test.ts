import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { parseRouterAgentModels, ROUTER_OFFLINE_ERROR_TYPE } from './router-failover-proxy'
import {
  closedPort,
  jsonHeaders,
  messageBody,
  runTestCleanups,
  send,
  startProxy,
  startServer,
  toJson,
  withTimeout
} from './testing/router-failover-proxy.test-fixture'

afterEach(runTestCleanups)

describe('router-failover-proxy：并发与边界', () => {
  it('并发请求都被正确转发', async () => {
    const gateway = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const model = toJson<{ model: string }>(Buffer.concat(chunks).toString('utf8')).model
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ model }))
        }, 10)
      })
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1'
    })

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        send(target, '/v1/messages', {
          method: 'POST',
          headers: jsonHeaders,
          body: messageBody(`m-${index}`)
        })
      )
    )

    expect(results.map((result) => result.status)).toEqual(Array.from({ length: 10 }, () => 200))
    expect(results.map((result) => toJson<{ model: string }>(result.body).model)).toEqual(
      Array.from({ length: 10 }, (_, index) => `m-${index}`)
    )
    expect(proxy.diagnostics().router).toBe(10)
  })

  it('超过并发上限返回 503', async () => {
    let release: () => void = () => {}
    const holdOpen = new Promise<void>((resolve) => {
      release = resolve
    })
    let firstStarted: () => void = () => {}
    const firstStartedPromise = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    const gateway = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: first\n\n')
      firstStarted()
      void holdOpen.then(() => res.end())
    })
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1',
      maxConcurrentRequests: 1
    })

    let firstEnded: () => void = () => {}
    const firstEndedPromise = new Promise<void>((resolve) => {
      firstEnded = resolve
    })
    const first = new Promise<void>((resolve, reject) => {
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
          res.once('data', () => resolve())
          res.on('end', () => {
            firstEnded()
            resolve()
          })
          res.on('error', reject)
        }
      )
      req.on('error', reject)
      req.end(messageBody('first'))
    })
    await withTimeout(firstStartedPromise, 15_000, 'first request started')
    await withTimeout(first, 15_000, 'first response')

    const second = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('second')
    })
    expect(second.status).toBe(503)
    expect(toJson<{ error: { type: string } }>(second.body).error.type).toBe('overloaded_error')

    release()
    await withTimeout(firstEndedPromise, 15_000, 'first request ends')
  })

  it('请求体超过上限返回 413，不打上游', async () => {
    const gateway = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{}')
    })
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1',
      maxBodyBytes: 64
    })

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: 'x'.repeat(128)
    })

    expect(result.status).toBe(413)
    expect(gateway.hits()).toBe(0)
  })

  it('仅绑定 127.0.0.1，状态给出 loopback 地址', async () => {
    const { proxy, target } = await startProxy()
    expect(target.url).toBe(`http://127.0.0.1:${target.port}`)
    expect(proxy.status()).toEqual({
      listening: true,
      url: target.url,
      port: target.port,
      error: null
    })
  })

  it('拒绝绝对 URI 与 CONNECT，不成为开放代理', async () => {
    const gateway = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"gateway"}')
    })
    const evil = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"evil"}')
    })
    const { target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1'
    })

    const result = await send(target, `${evil.url}/v1/messages`, { method: 'GET' })
    expect(result.status).toBe(400)
    expect(evil.hits()).toBe(0)
    expect(gateway.hits()).toBe(0)

    const connectStatus = await withTimeout(
      new Promise<number>((resolve) => {
        const req = httpRequest({
          host: target.host,
          port: target.port,
          method: 'CONNECT',
          path: `127.0.0.1:${evil.port}`,
          agent: false
        })
        req.on('connect', (res, socket) => {
          socket.destroy()
          resolve(res.statusCode ?? 0)
        })
        req.on('response', (res) => resolve(res.statusCode ?? 0))
        req.on('error', () => resolve(405))
        req.end()
      }),
      15_000,
      'CONNECT response'
    )
    expect(connectStatus).toBe(405)
    expect(evil.hits()).toBe(0)

    const spoofed = await send(target, '/v1/messages', {
      method: 'GET',
      headers: {
        host: `evil.example:80`,
        'x-forwarded-host': 'evil.example',
        'x-original-url': `${evil.url}/x`
      }
    })
    expect(spoofed.status).toBe(200)
    expect(evil.hits()).toBe(0)
    expect(gateway.hits()).toBe(1)
  })

  it('目标等于代理自身时拒绝回环', async () => {
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const official = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"official"}')
    })
    const reservedPort = await closedPort()
    const selfUrl = `http://127.0.0.1:${reservedPort}`

    const viaGatewaySelf = await startProxy({
      getGatewayUrl: () => selfUrl,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url,
      preferredPort: reservedPort
    })
    const first = await send(viaGatewaySelf.target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })
    expect(first.body).toBe('{"ok":"direct"}')
    expect(viaGatewaySelf.proxy.status().port).toBe(reservedPort)
    expect(direct.hits()).toBe(1)

    const secondPort = await closedPort()
    const viaDirectSelf = await startProxy({
      getGatewayUrl: () => null,
      isGatewayOnline: async () => false,
      readDirectUrl: async () => `http://127.0.0.1:${secondPort}`,
      preferredPort: secondPort,
      officialDirectUrl: official.url
    })
    const second = await send(viaDirectSelf.target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('m')
    })
    expect(second.body).toBe('{"ok":"official"}')
    expect(official.hits()).toBe(1)
  })

  it('首选端口被占用时改用空闲端口', async () => {
    const occupied = await startServer((_req, res) => {
      res.writeHead(204)
      res.end()
    })
    const gateway = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"gateway"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1',
      preferredPort: occupied.port
    })

    expect(target.port).not.toBe(occupied.port)
    expect(target.port).toBeGreaterThan(0)
    expect(proxy.status().port).toBe(target.port)
    const result = await send(target, '/v1/messages', { method: 'GET' })
    expect(result.status).toBe(200)
  })
})

describe('router-failover-proxy：router:<agent> 离线处理', () => {
  const routerState = {
    agents: [
      { name: 'code-reviewer', desiredModel: 'ccs-claude-zhipu--glm-5.4[1m]' },
      { name: 'daily-assistant', desiredModel: 'ccs-claude-p394340--deepseek-v4.1-flash[1m]' },
      { name: 'empty', desiredModel: null },
      { name: 'self', desiredModel: 'router:self' }
    ]
  }

  it('离线时把 router:<agent> 改写为缓存模型后直连', async () => {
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
      getGatewayUrl: () => 'http://127.0.0.1:19974',
      isGatewayOnline: async () => false,
      readDirectUrl: async () => direct.url,
      getStateUrl: () => 'http://127.0.0.1:19973/api/state',
      readState: async () => routerState,
      statePollIntervalMs: 60_000
    })
    await proxy.refreshRouterState()

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:code-reviewer', { stream: true })
    })

    expect(result.status).toBe(200)
    const forwarded = toJson<{ model: string; stream: boolean }>(directBody)
    expect(forwarded.model).toBe('ccs-claude-zhipu--glm-5.4[1m]')
    expect(forwarded.stream).toBe(true)
    expect(direct.hits()).toBe(1)

    await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:daily-assistant[1m]')
    })
    expect(toJson<{ model: string }>(directBody).model).toBe(
      'ccs-claude-p394340--deepseek-v4.1-flash[1m]'
    )
  })

  it('无缓存时返回 503 RouterOffline，不把非法模型名发给直连', async () => {
    const direct = await startServer((_req, res) => {
      res.writeHead(200)
      res.end('{"ok":"direct"}')
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => 'http://127.0.0.1:19974',
      isGatewayOnline: async () => false,
      readDirectUrl: async () => direct.url,
      getStateUrl: () => 'http://127.0.0.1:19973/api/state',
      readState: async () => routerState,
      statePollIntervalMs: 60_000
    })
    await proxy.refreshRouterState()

    const unknown = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:no-such-agent')
    })
    expect(unknown.status).toBe(503)
    expect(toJson<{ error: { type: string } }>(unknown.body).error.type).toBe(
      ROUTER_OFFLINE_ERROR_TYPE
    )

    const empty = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:empty')
    })
    expect(empty.status).toBe(503)

    const self = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:self')
    })
    expect(self.status).toBe(503)
    expect(direct.hits()).toBe(0)
    expect(proxy.diagnostics().routerOffline).toBe(3)
  })

  it('在线时 router:<agent> 原样交给网关', async () => {
    let gatewayBody = ''
    const gateway = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        gatewayBody = Buffer.concat(chunks).toString('utf8')
        res.writeHead(200)
        res.end('{"ok":"gateway"}')
      })
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => gateway.url,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => 'http://127.0.0.1:1',
      getStateUrl: () => 'http://127.0.0.1:19973/api/state',
      readState: async () => routerState,
      statePollIntervalMs: 60_000
    })
    await proxy.refreshRouterState()

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:code-reviewer')
    })

    expect(result.status).toBe(200)
    expect(toJson<{ model: string }>(gatewayBody).model).toBe('router:code-reviewer')
    expect(gateway.hits()).toBe(1)
  })

  it('/api/state 轮询失败保留最近缓存，且不影响转发', async () => {
    const direct = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const model = toJson<{ model: string }>(Buffer.concat(chunks).toString('utf8')).model
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ model }))
      })
    })
    let fail = false
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => 'http://127.0.0.1:19974',
      isGatewayOnline: async () => false,
      readDirectUrl: async () => direct.url,
      getStateUrl: () => 'http://127.0.0.1:19973/api/state',
      readState: async () => {
        if (fail) {
          throw new Error('panel down')
        }
        return routerState
      },
      statePollIntervalMs: 60_000
    })
    await proxy.refreshRouterState()
    fail = true
    await proxy.refreshRouterState()

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:code-reviewer')
    })

    expect(result.status).toBe(200)
    expect(toJson<{ model: string }>(result.body).model).toBe('ccs-claude-zhipu--glm-5.4[1m]')
    expect(direct.hits()).toBe(1)
  })

  it('在线失败回退直连时同样按缓存改写 router:<agent>', async () => {
    const deadGatewayPort = await closedPort()
    let directBody = ''
    const direct = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        directBody = Buffer.concat(chunks).toString('utf8')
        res.writeHead(200)
        res.end('{"ok":"direct"}')
      })
    })
    const { proxy, target } = await startProxy({
      getGatewayUrl: () => `http://127.0.0.1:${deadGatewayPort}`,
      isGatewayOnline: async () => true,
      readDirectUrl: async () => direct.url,
      getStateUrl: () => 'http://127.0.0.1:19973/api/state',
      readState: async () => routerState,
      statePollIntervalMs: 60_000
    })
    await proxy.refreshRouterState()

    const result = await send(target, '/v1/messages', {
      method: 'POST',
      headers: jsonHeaders,
      body: messageBody('router:code-reviewer')
    })

    expect(result.status).toBe(200)
    expect(toJson<{ model: string }>(directBody).model).toBe('ccs-claude-zhipu--glm-5.4[1m]')
    expect(proxy.diagnostics().directFallback).toBe(1)
  })

  it('parseRouterAgentModels 只收合法映射', () => {
    const map = parseRouterAgentModels(routerState)
    expect([...map.entries()]).toEqual([
      ['code-reviewer', 'ccs-claude-zhipu--glm-5.4[1m]'],
      ['daily-assistant', 'ccs-claude-p394340--deepseek-v4.1-flash[1m]']
    ])
    expect(parseRouterAgentModels(null).size).toBe(0)
    expect(parseRouterAgentModels({ agents: 'nope' }).size).toBe(0)
  })
})
