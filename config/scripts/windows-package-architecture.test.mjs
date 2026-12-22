import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { AppInfo } = require('app-builder-lib')
const { readPackageJson } = require('app-builder-lib/out/util/packageMetadata')
const {
  applyWindowsInstallerArchiveFilter,
  getWindowsInstallerArtifactName,
  getWindowsUpdateChannelPublishOptions
} = require('../windows-package-architecture.cjs')

function loadBuilderConfigWithEnv(overrides) {
  const configPath = require.resolve('../electron-builder.config.cjs')
  const saved = new Map()
  for (const key of [
    'ORCA_WIN_HOURLY',
    'ORCA_WIN_ADHOC',
    'ORCA_HOURLY_BUILD_VERSION',
    'ORCA_ADHOC_BUILD_VERSION',
    'ORCA_WINDOWS_ARM64_BUILD',
    'ORCA_WIN_PUBLISHER_NAMES',
    'ORCA_LINUX_MAINTAINER'
  ]) {
    saved.set(key, process.env[key])
    delete process.env[key]
  }
  for (const [key, value] of Object.entries(overrides)) {
    process.env[key] = value
  }
  delete require.cache[configPath]
  try {
    return require(configPath)
  } finally {
    delete require.cache[configPath]
    for (const [key, value] of saved.entries()) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

describe('Windows package architecture', () => {
  it('gives native ARM64 installers a distinct name', () => {
    expect(getWindowsInstallerArtifactName({ ORCA_WINDOWS_ARM64_BUILD: '1' })).toBe(
      'yard-windows-setup-arm64.${ext}'
    )
    expect(getWindowsInstallerArtifactName({})).toBe('yard-windows-setup.${ext}')
  })

  it('publishes native ARM64 installers on their own update channel', () => {
    expect(getWindowsUpdateChannelPublishOptions({ ORCA_WINDOWS_ARM64_BUILD: '1' })).toEqual({
      channel: 'latest-arm64'
    })
    expect(getWindowsUpdateChannelPublishOptions({})).toEqual({})
  })

  it('keeps arm64 binaries decodable by the NSIS installer extractor on x64 and arm64 builds', () => {
    const arm64Env = { ORCA_WINDOWS_ARM64_BUILD: '1' }
    applyWindowsInstallerArchiveFilter(arm64Env)
    expect(arm64Env.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ2')

    const x64Env = {}
    applyWindowsInstallerArchiveFilter(x64Env)
    expect(x64Env.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ2')

    const customEnv = { ELECTRON_BUILDER_7Z_FILTER: 'BCJ' }
    applyWindowsInstallerArchiveFilter(customEnv)
    expect(customEnv.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ')
  })

  it('derives installer Publisher, URLs and Comments from Yard package metadata', async () => {
    const metadata = await readPackageJson(resolve(import.meta.dirname, '../..', 'package.json'))
    const config = loadBuilderConfigWithEnv({})
    const appInfo = new AppInfo({ metadata, config, devMetadata: {} }, null, {})

    expect(appInfo.companyName).toBe('ly1989abc')
    expect(await appInfo.computePackageUrl()).toBe('https://github.com/ly1989abc/orca-modify')
    expect(appInfo.description).toBe('Yard: Next-gen IDE for parallel agentic development')
    expect(appInfo.copyright).toContain('ly1989abc')
    expect(appInfo.id).toBe('com.lyhack.yard')
    expect(appInfo.productName).toBe('Yard')
  })

  it('omits upstream publishers until Yard configures its own signing identity', () => {
    const releaseConfig = loadBuilderConfigWithEnv({})
    expect(releaseConfig.win.signtoolOptions.publisherName).toBeUndefined()
    expect(releaseConfig.win.verifyUpdateCodeSignature).toBeUndefined()

    const singleName = 'CN=Yard Release Signing, O=ly1989abc'
    expect(
      loadBuilderConfigWithEnv({ ORCA_WIN_PUBLISHER_NAMES: singleName }).win.signtoolOptions
        .publisherName
    ).toEqual([singleName])
    expect(
      loadBuilderConfigWithEnv({ ORCA_WIN_PUBLISHER_NAMES: singleName }).win
        .verifyUpdateCodeSignature
    ).toBeUndefined()

    const names = [singleName, 'Yard Foundation']
    expect(
      loadBuilderConfigWithEnv({ ORCA_WIN_PUBLISHER_NAMES: JSON.stringify(names) }).win
        .signtoolOptions.publisherName
    ).toEqual(names)

    for (const devEnv of [
      { ORCA_WIN_HOURLY: '1', ORCA_HOURLY_BUILD_VERSION: '1.4.306-hourly.202612110100' },
      { ORCA_WIN_ADHOC: '1', ORCA_ADHOC_BUILD_VERSION: '1.4.306-adhoc.20261211010000' }
    ]) {
      const devConfig = loadBuilderConfigWithEnv({
        ...devEnv,
        ORCA_WIN_PUBLISHER_NAMES: singleName
      })
      expect(devConfig.win.signtoolOptions.publisherName).toBeUndefined()
      expect(devConfig.win.verifyUpdateCodeSignature).toBe(false)
    }
  })

  it('uses Yard Linux maintainer metadata and allows an override', () => {
    expect(loadBuilderConfigWithEnv({}).linux.maintainer).toBe('ly1989abc')
    expect(
      loadBuilderConfigWithEnv({ ORCA_LINUX_MAINTAINER: 'Yard Maintainer <yard@example.com>' })
        .linux.maintainer
    ).toBe('Yard Maintainer <yard@example.com>')
  })
})
