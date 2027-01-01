import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'

describe.skipIf(process.platform === 'win32').each(['darwin', 'linux'])(
  '%s packaged CLI',
  (platform) => {
    function fixture({
      appName = 'Orca.app',
      executable = 'Orca',
      electronOutput = 'electron',
      withOrcaExecutable = false
    } = {}) {
      const home = realpathSync(mkdtempSync(join(tmpdir(), 'orca-cli-')))
      onTestFinished(() => rmSync(home, { recursive: true, force: true }))
      const mac = platform === 'darwin'
      const app = join(home, appName, 'Contents')
      const resources = join(app, mac ? 'Resources' : 'resources')
      const name = mac ? 'orca' : 'orca-ide'
      const launcher = join(resources, 'bin', name)
      const electron = join(app, mac ? `MacOS/${executable}` : 'orca-ide')
      const metadata = join(resources, 'app.asar.unpacked/out/package.json')
      for (const file of [launcher, electron, metadata]) {
        mkdirSync(dirname(file), { recursive: true })
      }
      copyFileSync(`resources/${platform}/bin/${name}`, launcher)
      writeFileSync(electron, `#!/bin/sh\necho ${electronOutput}\n`, { mode: 0o755 })
      if (withOrcaExecutable) {
        writeFileSync(join(app, 'MacOS/Orca'), '#!/bin/sh\necho electron-Orca\n', { mode: 0o755 })
      }
      writeFileSync(metadata, '{"version":"1.2.3"}\n')
      const custom = join(home, 'custom profile')
      const config = join(home, mac ? 'Library/Application Support' : '.config')
      const run = () =>
        spawnSync('bash', ['-x', launcher, 'status'], {
          env: {
            HOME: home,
            PATH: process.env.PATH,
            ORCA_USER_DATA_PATH: custom,
            ORCA_BACKGROUND_LAUNCH: '1'
          },
          encoding: 'utf8'
        })
      return { resources, metadata, custom, config, run }
    }

    // #69472 made ordinary CLI calls read package metadata even without a Bun installation.
    it('skips version and marker probes without a Bun runtime directory', () => {
      const { metadata, run } = fixture()
      const { stdout, stderr, status } = run()
      expect(status).toBe(0)
      expect(stdout.trim()).toBe('electron')
      expect(stderr).not.toContain(metadata)
      expect(stderr).not.toContain('.cli-enabled')
    })

    function install(profile, output) {
      const runtime = join(profile, 'runtime/bun-aot/1.2.3')
      mkdirSync(runtime, { recursive: true })
      writeFileSync(join(runtime, '.cli-enabled'), '1\n')
      writeFileSync(join(runtime, 'orca-runtime'), `#!/bin/sh\necho "${output}"\n`, { mode: 0o755 })
      writeFileSync(join(runtime, 'orca-runtime.libsqlite3.dylib'), '')
    }

    it('reads the version once and falls back to the capital-Orca runtime', () => {
      const { custom, config, run } = fixture()
      mkdirSync(join(custom, 'runtime/bun-aot'), { recursive: true })
      install(join(config, 'Orca'), '$@')
      const { stdout, stderr, status } = run()
      expect(status).toBe(0)
      expect(stdout.trim()).toBe('--orca-internal-child cli status')
      expect(stderr.match(/read_packaged_version /g)).toHaveLength(1)
    })

    it('prefers the Yard profile runtime', () => {
      const { custom, config, run } = fixture()
      mkdirSync(join(custom, 'runtime/bun-aot'), { recursive: true })
      install(join(config, 'Orca'), 'orca')
      install(join(config, 'Yard'), 'yard')
      const { stdout, status } = run()
      expect(status).toBe(0)
      expect(stdout.trim()).toBe('yard')
    })

    it.runIf(platform === 'darwin')(
      'prefers the Yard macOS executable over the Orca fallback',
      () => {
        const { run } = fixture({
          appName: 'Yard.app',
          executable: 'Yard',
          electronOutput: 'electron-Yard',
          withOrcaExecutable: true
        })
        const { stdout, status } = run()
        expect(status).toBe(0)
        expect(stdout.trim()).toBe('electron-Yard')
      }
    )
  }
)
