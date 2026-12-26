import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { createClaudeModelCatalogProbe } from './claude-model-catalog-probe'

it('passes the router gateway in the Claude listing --settings overlay', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-claude-router-catalog-'))
  try {
    const executable = join(root, process.platform === 'win32' ? 'claude.cmd' : 'claude')
    await writeFile(executable, '', { mode: 0o755 })
    const probe = createClaudeModelCatalogProbe({
      resolveInheritedEnv: async () => ({ PATH: root }),
      resolveCommand: () => ({ command: executable, prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system' }),
      resolveRouterEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' })
    })
    const home = agentSessionAccountHome({ accountHomeVariable: 'CLAUDE_CONFIG_DIR' }, root)
    const resolved = await probe.resolve!(home, root, 'snapshot', undefined, root)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
    const identity = resolved.identity as { args: readonly string[] }
    const settingsAt = identity.args.lastIndexOf('--settings')
    expect(settingsAt).toBeGreaterThan(-1)
    expect(JSON.parse(identity.args[settingsAt + 1]!)).toMatchObject({
      disableAllHooks: true,
      env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:19974' }
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
