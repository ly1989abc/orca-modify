import { once } from 'node:events'
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type RequestListener,
  type Server
} from 'node:http'
import {
  createRouterFailoverProxy,
  type RouterFailoverProxy,
  type RouterFailoverProxyDeps
} from '../router-failover-proxy'

const cleanups: (() => void | Promise<void>)[] = []

export function registerCleanup(cleanup: () => void | Promise<void>): void {
  cleanups.push(cleanup)
}

export async function runTestCleanups(): Promise<void> {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
}

function serverPort(server: Server): number {
  const address = server.address()
  if (typeof address !== 'object' || address === null) {
    throw new Error('test server is not listening on a port')
  }
  return address.port
}

export type TestServer = {
  url: string
  port: number
  server: Server
  hits: () => number
  close: () => Promise<void>
}

export async function startServer(handler: RequestListener): Promise<TestServer> {
  let hits = 0
  const server = createServer((req, res) => {
    hits += 1
    handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = serverPort(server)
  const close = async (): Promise<void> => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  registerCleanup(close)
  return { url: `http://127.0.0.1:${port}`, port, server, hits: () => hits, close }
}

export type ProxyTestOptions = Partial<RouterFailoverProxyDeps>

export function createProxy(options: ProxyTestOptions = {}): RouterFailoverProxy {
  const proxy = createRouterFailoverProxy({
    getGatewayUrl: () => null,
    isGatewayOnline: async () => false,
    readDirectUrl: async () => 'http://127.0.0.1:1',
    getStateUrl: () => null,
    preferredPort: 0,
    log: () => {},
    ...options
  })
  registerCleanup(() => proxy.stop())
  return proxy
}

export type Target = { host: string; port: number; url: string }

export async function startProxy(options: ProxyTestOptions = {}): Promise<{
  proxy: RouterFailoverProxy
  target: Target
}> {
  const proxy = createProxy(options)
  const started = await proxy.start()
  return { proxy, target: { host: '127.0.0.1', port: started.port, url: started.url } }
}

export type ResponseResult = { status: number; headers: IncomingHttpHeaders; body: string }

export function send(
  target: Target,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {}
): Promise<ResponseResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: target.host,
        port: target.port,
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
        agent: false
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
        res.on('error', reject)
      }
    )
    req.on('error', reject)
    if (options.body === undefined) {
      req.end()
    } else {
      req.end(options.body)
    }
  })
}

export function toJson<T>(body: string): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests parse JSON they produced themselves.
  return JSON.parse(body) as T
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  })
}

export function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = serverPort(server)
      server.close(() => resolve(port))
    })
  })
}

export const jsonHeaders = { 'content-type': 'application/json' }

export function messageBody(model: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    model,
    max_tokens: 16,
    messages: [{ role: 'user', content: 'hi' }],
    ...extra
  })
}
