import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setMainHttpClient } from '../network/http-client'
import {
  getInstalledBunAotRuntimePath,
  resolveDesktopBunAotRuntimePath,
  setInstalledBunAotRuntimePath
} from '../../shared/runtime/desktop-bun-aot-runtime'
import type { BunAotRuntimeStatus } from '../../shared/runtime/bun-aot-runtime-contract'
import { BunAotRuntimeManager, bunAotRuntimeInstallPath } from './bun-aot-runtime-manager'
import { canDownloadBunAotRuntime } from './bun-aot-runtime-download'
import { initializeInstalledBunAotRuntime } from './bun-aot-runtime-boot'

const PAYLOAD = Buffer.from('#!/bin/sh\necho runtime\n')
const PAYLOAD_SHA256 = createHash('sha256').update(PAYLOAD).digest('hex')
const ORIGINAL_RUNTIME_URL_ENV = process.env.ORCA_BUN_AOT_RUNTIME_URL
const APP_VERSION = '1.4.316'

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function startFixtureServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void
): Promise<{ server: Server; baseUrl: string; requests: string[] }> {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(`${req.method ?? 'GET'} ${req.url ?? ''}`)
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server')
  }
  return { server, baseUrl: `http://127.0.0.1:${String(address.port)}`, requests }
}

function okBinary(res: ServerResponse): void {
  res.writeHead(200, { 'content-length': String(PAYLOAD.byteLength) })
  res.end(PAYLOAD)
}

function okChecksum(res: ServerResponse): void {
  res.writeHead(200)
  res.end(`${PAYLOAD_SHA256}  orca-runtime\n`)
}

describe.skipIf(!canDownloadBunAotRuntime())('BunAotRuntimeManager asset-missing fallback', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    setMainHttpClient(null)
    setInstalledBunAotRuntimePath(null)
    if (ORIGINAL_RUNTIME_URL_ENV === undefined) {
      delete process.env.ORCA_BUN_AOT_RUNTIME_URL
    } else {
      process.env.ORCA_BUN_AOT_RUNTIME_URL = ORIGINAL_RUNTIME_URL_ENV
    }
    while (cleanups.length > 0) {
      await cleanups.pop()?.()
    }
  })

  async function makeUserDataPath(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'bun-aot-manager-test-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    return dir
  }

  async function mountServer(
    handler: (req: IncomingMessage, res: ServerResponse) => void,
    fileName = 'orca-runtime'
  ): Promise<{ userDataPath: string; requests: string[]; installPath: string }> {
    const { server, baseUrl, requests } = await startFixtureServer(handler)
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    process.env.ORCA_BUN_AOT_RUNTIME_URL = `${baseUrl}/${fileName}`
    setMainHttpClient({ fetch: (url, init) => fetch(url, init), proxySession: () => null })
    const userDataPath = await makeUserDataPath()
    return {
      userDataPath,
      requests,
      installPath: bunAotRuntimeInstallPath(userDataPath, APP_VERSION)
    }
  }

  it('quietly falls back to the standard runtime when the release asset is missing (404)', async () => {
    const { userDataPath, requests, installPath } = await mountServer((_req, res) => {
      res.writeHead(404)
      res.end('not found')
    })
    setInstalledBunAotRuntimePath(null)
    const manager = new BunAotRuntimeManager(userDataPath, APP_VERSION)
    const seenStates: BunAotRuntimeStatus['state'][] = []
    manager.subscribe((status) => seenStates.push(status.state))

    const status = await manager.install()

    expect(status.state).toBe('unavailable')
    expect(status.error).toBeNull()
    expect(status.binaryPath).toBeNull()
    expect(status.activeInSession).toBe(false)
    expect(seenStates).not.toContain('downloading')
    expect(seenStates).not.toContain('error')
    expect((await manager.getStatus()).state).toBe('unavailable')
    expect(requests).toEqual(['GET /orca-runtime'])
    expect(await exists(installPath)).toBe(false)

    const binaryPresent = await initializeInstalledBunAotRuntime({
      enabled: true,
      userDataPath,
      appVersion: APP_VERSION,
      trackBoot: false
    })
    expect(binaryPresent).toEqual({ active: false, bundled: false, disabledAfterFailure: false })
    expect(getInstalledBunAotRuntimePath()).toBeNull()
    expect(resolveDesktopBunAotRuntimePath()).toBeNull()
  })

  it('treats a missing checksum asset as unavailable and leaves no partial binary', async () => {
    const { userDataPath, requests, installPath } = await mountServer((req, res) => {
      if (req.url === '/orca-runtime') {
        okBinary(res)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    const manager = new BunAotRuntimeManager(userDataPath, APP_VERSION)
    const seenStates: BunAotRuntimeStatus['state'][] = []
    manager.subscribe((status) => seenStates.push(status.state))

    const status = await manager.install()

    expect(status.state).toBe('unavailable')
    expect(status.error).toBeNull()
    expect(seenStates).not.toContain('error')
    expect(requests).toEqual(['GET /orca-runtime', 'GET /orca-runtime.sha256'])
    expect(await exists(installPath)).toBe(false)
    expect(await exists(`${installPath}.download.tmp`)).toBe(false)
  })

  it('keeps non-404 download failures visible as errors', async () => {
    const { userDataPath, requests } = await mountServer((_req, res) => {
      res.writeHead(400)
      res.end('bad request')
    })
    const manager = new BunAotRuntimeManager(userDataPath, APP_VERSION)
    const seenStates: BunAotRuntimeStatus['state'][] = []
    manager.subscribe((status) => seenStates.push(status.state))

    const status = await manager.install()

    expect(status.state).toBe('error')
    expect(status.error).toBe('HTTP 400 downloading Bun AOT runtime.')
    expect(seenStates).toContain('error')
    expect(requests).toEqual(['GET /orca-runtime'])
    expect((await manager.getStatus()).state).toBe('error')
  })

  it('still installs and verifies a published runtime asset on explicit retry', async () => {
    let published = false
    const { userDataPath, installPath } = await mountServer((req, res) => {
      if (!published) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      if (req.url === '/orca-runtime') {
        okBinary(res)
        return
      }
      if (req.url === '/orca-runtime.sha256') {
        okChecksum(res)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    const manager = new BunAotRuntimeManager(userDataPath, APP_VERSION)

    expect((await manager.install()).state).toBe('unavailable')

    published = true
    const status = await manager.install()

    expect(status.state).toBe('ready')
    expect(status.binaryPath).toBe(installPath)
    expect(await exists(installPath)).toBe(true)
    expect((await readFile(installPath)).equals(PAYLOAD)).toBe(true)
    expect(dirname(installPath)).toBe(join(userDataPath, 'runtime', 'bun-aot', APP_VERSION))
    expect((await manager.getStatus()).state).toBe('ready')
  })

  it('keeps an existing local binary ready without attempting a download', async () => {
    const userDataPath = await makeUserDataPath()
    const installPath = bunAotRuntimeInstallPath(userDataPath, APP_VERSION)
    await mkdir(dirname(installPath), { recursive: true })
    await writeFile(installPath, PAYLOAD, { mode: 0o755 })
    const requests: string[] = []
    setMainHttpClient({
      fetch: async (url) => {
        requests.push(String(url))
        throw new Error('download should not be attempted')
      },
      proxySession: () => null
    })

    const manager = new BunAotRuntimeManager(userDataPath, APP_VERSION)
    const status = await manager.getStatus()
    expect(status.state).toBe('ready')
    expect(status.binaryPath).toBe(installPath)
    expect(status.bundled).toBe(false)

    const installed = await manager.install()
    expect(installed.state).toBe('ready')
    expect(installed.binaryPath).toBe(installPath)
    expect(requests).toEqual([])

    const boot = await initializeInstalledBunAotRuntime({
      enabled: true,
      userDataPath,
      appVersion: APP_VERSION,
      trackBoot: false
    })
    expect(boot).toEqual({ active: true, bundled: false, disabledAfterFailure: false })
    expect(getInstalledBunAotRuntimePath()).toBe(installPath)
  })
})
