import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { ClaudeCliLaunch } from '../cli-capabilities/claude-cli-flag-support'
import { withOrcaClaudeChatEntrypoint } from '../../../shared/agent-launch/startup/claude-chat-entrypoint'
import { buildClaudeModelListArgs } from '../../../shared/agent-session/options/model-catalog/claude-model-list-probe'
import { runClaudeBackgroundAttempts } from '../../../shared/text-generation/launch/claude-background-run-isolation'
import { AgentModelCatalogListingDeferredError } from '../../native-chat/agent-model-catalog/agent-model-catalog-failures'
import { claudeLoginRenewalDue } from '../../claude-accounts/runtime-auth/claude-login-renewal-due'
import { claudeConfigDirEnvPatch } from '../structured/launch/claude-config-dir-pin'
import {
  resolveClaudeStructuredInvocation,
  type ClaudeStructuredLaunchPartDeps
} from '../structured/launch/claude-structured-launch-resolution'
import { withClaudeRouterSettingsArgs } from '../structured/launch/claude-structured-router-settings'
import type { ClaudeEnvDeps } from '../structured/launch/claude-structured-child-env'
import {
  AgentModelCatalogProbeError,
  runAgentModelCatalogListing
} from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'

export type ClaudeModelCatalogProbeDeps = ClaudeEnvDeps &
  Pick<ClaudeStructuredLaunchPartDeps, 'resolveAuthPolicy' | 'resolveRouterEnv'> & {
    /** Existing captured environment only: saved preference reads never recover a missing CLI. */
    resolveSavedEnvironment?: () => Promise<Record<string, string>>
    resolveLaunchArgs?: () => Promise<string[]> | string[]
    /** Test seam; production runs the shared supervised listing. */
    runListing?: typeof runAgentModelCatalogListing
  }

// Keep the saved list instead: a listing renewing the login can exit before saving it.
export async function skipWhileLoginRenewalDue(
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal
): Promise<void> {
  if (await claudeLoginRenewalDue(env, undefined, signal)) {
    throw new AgentModelCatalogListingDeferredError('Claude login renewal is due')
  }
}

// Use the session's binary, environment and account for one-shot control requests.
export async function runClaudeListing(
  deps: ClaudeModelCatalogProbeDeps,
  request: {
    accountHomePath: string
    stdin: string
    site: string
    cwd?: string
    signal?: AbortSignal
    isCurrent?: () => boolean
    /** Flags that decide what this CLI loads (a chat's discovery options), read for the resolved CLI. */
    discovery?: (launch: ClaudeCliLaunch) => Promise<readonly string[]>
  }
): Promise<string> {
  // Explicitly pinning the default directory changes the CLI's Keychain identity.
  const { command, prefixArgs, env } = await waitForPromiseWithSignal(
    resolveClaudeStructuredInvocation({ ...deps, signal: request.signal }, (base) => ({
      ...base,
      ...claudeConfigDirEnvPatch(request.accountHomePath, { env: base })
    })),
    request.signal
  )
  const discoveryArgs = request.discovery
    ? await waitForPromiseWithSignal(
        request.discovery({ command, prefixArgs, cwd: request.cwd ?? process.cwd(), env }),
        request.signal
      )
    : []
  await skipWhileLoginRenewalDue(env, request.signal)
  const routerSettings = {
    cwd: request.cwd ?? process.cwd(),
    launchEnv: (await deps.resolveEnv?.()) ?? {},
    routerEnv: (await deps.resolveRouterEnv?.()) ?? {}
  }
  const run = async (args: readonly string[]) => {
    request.signal?.throwIfAborted()
    if (request.isCurrent && !request.isCurrent()) {
      throw new Error('Listing context retired')
    }
    const runArgs = await withClaudeRouterSettingsArgs(args, routerSettings)
    return (deps.runListing ?? runAgentModelCatalogListing)(
      {
        command,
        args: [...prefixArgs, ...runArgs],
        stdin: request.stdin,
        ...(request.cwd ? { cwd: request.cwd } : {})
      },
      {
        site: request.site,
        inheritedEnv: withOrcaClaudeChatEntrypoint(env, process.platform),
        signal: request.signal
      }
    )
  }
  const result = await runClaudeBackgroundAttempts({
    agentId: 'claude',
    run: (strictMcp) =>
      run([...buildClaudeModelListArgs(strictMcp, discoveryArgs), ...discoveryArgs]).catch(
        (error: unknown) => {
          if (error instanceof AgentModelCatalogProbeError) {
            return error
          }
          throw error
        }
      ),
    failedExit: (outcome) =>
      outcome instanceof AgentModelCatalogProbeError && outcome.reason === 'exit'
        ? outcome.failedExit
        : undefined
  })
  if (result instanceof AgentModelCatalogProbeError) {
    throw result
  }
  return result
}
