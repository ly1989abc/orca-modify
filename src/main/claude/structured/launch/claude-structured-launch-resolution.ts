import { claudeBotSessionOptions } from './claude-bot-session-options'
import {
  CLAUDE_PROJECT_DIR_NAME_ENV,
  claudeProjectDirectoryEnvPatch
} from './claude-project-directory'
import { restoredClaudeStructuredSessionOptions } from './claude-structured-options'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import { claudeProjectConfigProfileOptionsForSession } from '../../../bots/claude-config-isolation/claude-project-config-options'
import { withSessionMcpToolsEnv } from '../../../mcp-servers/session-mcp-tools'
import {
  followsDesktopClaudeSelection,
  prepareClaudeTarget,
  claudeTargetEnv,
  claudeAccountProbe,
  prepareClaudeLaunchAccount
} from './claude-launch-account'
import { assertStructuredAgentResolutionCurrent } from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import { activeProviderContext } from '../../../../shared/agent-session/conversation-context/agent-session-provider-context'
import { getClaudeProfileRouter } from '../../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { requireLegacyAgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { keptClaudeAgentAccountHome } from '../../relay/claude-kept-agent-account'
import { claudeStructuredPermissionOptions } from './claude-structured-permission-options'
import {
  agentSessionProviderHandleKey,
  agentSessionProviderHandleRoot,
  claudeProviderHandleLeafUuid
} from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { ClaudeStructuredAuthPolicy } from '../../../claude-accounts/runtime-auth/claude-structured-auth-policy'
import {
  claudeChildEnvAsync,
  claudeChildHomePath,
  resolveClaudeChildEnvSources,
  type ClaudeChildEnvSources,
  type ClaudeEnvDeps
} from './claude-structured-child-env'
import { withClaudeArtifactChoice } from './claude-artifact-env'
import { CLAUDE_DEFAULT_SETTING_SOURCES, claudeDiscoveryOptions } from './claude-discovery-options'
import { claudeInChromeDefaultArgs } from '../../configuration/claude-in-chrome-default'
import { claudeConfigDirEnvPatch } from './claude-config-dir-pin'
import { claudeOwnServerNames } from '../../../bots/tools/bot-tools-claude'
import { forgetClaudeNeedsAuth } from '../../configuration/claude-needs-auth-cache'
import {
  deliverHostMcpServers,
  noteSessionIgnoresHostMcp
} from '../../../mcp-servers/session-host-mcp-delivery'
import { noteClaudeMcpConfigRefused } from '../../../mcp-servers/mcp-agent-problems'
import type { ClaudeCliFlagSupport } from '../../cli-capabilities/claude-cli-flag-support'
import { resolveClaudeLaunchFlags } from './claude-structured-launch-flags'
import { withNativeChatVisualsEnv } from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import {
  claudeLastLaunchedHome,
  claudeLaunchResumesTranscript,
  claudeRewindForkOptions
} from './claude-structured-launch-home'
import type {
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchPartResolver
} from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import { claudeSessionIdForOrcaSession } from '../lifecycle/claude-structured-session-id'
import { withClaudeRouterSettings } from './claude-structured-router-settings'
import { pendingAgentSessionRewindFork } from '../../../../shared/agent-session/lifecycle/rewind/agent-session-rewind'

import type {
  ClaudeStructuredInvocation,
  ClaudeStructuredLaunch,
  ClaudeStructuredSdkOptions
} from './claude-structured-launch-types'

export type {
  ClaudeStructuredLaunch,
  ClaudeStructuredSdkOptions
} from './claude-structured-launch-types'

export const CLAUDE_SESSION_STATE_EVENTS_ENV = 'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS'

/** Replay acknowledgements require an explicit flag; the SDK supplies the other transport flags. */
export const CLAUDE_STRUCTURED_BASE_OPTIONS: ClaudeStructuredSdkOptions = {
  includePartialMessages: true,
  // Keep the SDK on Claude Code's own system-prompt contract.
  systemPrompt: { type: 'preset', preset: 'claude_code' },
  settingSources: [...CLAUDE_DEFAULT_SETTING_SOURCES],
  supportedDialogKinds: [],
  // Orca stops background tasks one by one, so Claude's turn interrupt spares them.
  perTaskStopAffordance: true,
  extraArgs: { 'replay-user-messages': null }
}

export type ClaudeStructuredLaunchPartDeps = {
  resolveLaunchArgs: () => Promise<string[]> | string[]
  resolveCommand?: ClaudeEnvDeps['resolveCommand']
  /** Explicit policy identifies the account for sign-in errors; use claudeStructuredAuthPolicyForSettings. */
  resolveAuthPolicy: () => Promise<ClaudeStructuredAuthPolicy> | ClaudeStructuredAuthPolicy
  /** This host's setting for Claude's Artifact tool, read at each spawn; absent means off. */
  artifactTool?: () => boolean
  /** Omit version-gated flags when support cannot be checked. */
  cliFlags?: Pick<ClaudeCliFlagSupport, 'check'>
  /** This host's setting for suggested next prompts, read at each spawn; absent means off. */
  promptSuggestions?: () => boolean
  /** The model-router gateway's env decision per launch; absent enforces nothing. */
  resolveRouterEnv?: () => Promise<Record<string, string>>
  /** This host's opt-in to background compaction, read at each spawn. */
  backgroundCompaction?: () => boolean
  /** Whether Claude wrote a transcript for this id; defaults to the transcript resolver. */
  hasTranscript?: (input: {
    providerSessionId: string
    claudeConfigDir: string
  }) => Promise<boolean>
  /** Worker identity and ordered models for a launch whose primary model fails (item 197). */
  resolveWorkerModelFallback?: (input: {
    record: AgentSessionRecord
    model: string
    agentName?: string
  }) => Promise<{
    worker: boolean
    primaryModel?: string
    fallbackModels: readonly string[]
  }>
}

/** Share binary/env resolution with catalog probes; inherited env drift heals on refresh. */
export async function resolveClaudeStructuredInvocation(
  deps: ClaudeEnvDeps & Pick<ClaudeStructuredLaunchPartDeps, 'resolveAuthPolicy'>,
  decorateEnv: (env: Record<string, string>) => Record<string, string> = (env) => env,
  /** Already resolved by a caller that needed them earlier; read again otherwise. */
  resolvedSources?: ClaudeChildEnvSources,
  options?: Parameters<typeof claudeChildEnvAsync>[2]
): Promise<ClaudeStructuredInvocation> {
  const sources = resolvedSources ?? (await resolveClaudeChildEnvSources(deps))
  assertStructuredAgentResolutionCurrent(deps.operation)
  deps.signal?.throwIfAborted()
  const auth = await deps.resolveAuthPolicy()
  assertStructuredAgentResolutionCurrent(deps.operation)
  deps.signal?.throwIfAborted()
  // Preserve proxy credentials alongside ANTHROPIC_BASE_URL for every account.
  const env = await claudeChildEnvAsync(sources, decorateEnv, options)
  assertStructuredAgentResolutionCurrent(deps.operation)
  deps.signal?.throwIfAborted()
  return { command: sources.command, prefixArgs: sources.prefixArgs, env, account: auth.account }
}

export function claudeStructuredLaunchPart(
  deps: ClaudeStructuredLaunchPartDeps
): StructuredAgentLaunchPartResolver<ClaudeStructuredLaunch> {
  return async (basis, identity) => {
    const { record } = basis
    const keptAccountHome = keptClaudeAgentAccountHome(record)
    const accountHome = keptAccountHome ?? requireLegacyAgentSessionAccountHome(record.accountHome)
    const router = getClaudeProfileRouter()
    const active = activeProviderContext(record)
    const head = active.head?.handle ?? null
    if (
      head &&
      (!identity.providerHandle ||
        agentSessionProviderHandleRoot(identity.providerHandle) !==
          agentSessionProviderHandleRoot(head))
    ) {
      throw new Error('claude durable resume identity changed before spawn')
    }
    const fork = pendingAgentSessionRewindFork(record.rewind, head?.nativeId)
    const providerSessionId = fork
      ? fork.sessionId
      : head
        ? head.nativeId
        : claudeSessionIdForOrcaSession(
            identity.sessionId,
            active.pendingClear ? record.providerContextBoundary?.operationId : undefined
          )
    const continuesChain = head?.nativeId === providerSessionId
    const cwd = await basis.launchDirectory()
    const { projectEnv, transcriptCwd } = await launchProjectIdentity(basis, cwd)
    const envDeps: ClaudeEnvDeps & Pick<ClaudeStructuredLaunchPartDeps, 'resolveAuthPolicy'> = {
      ...(deps.resolveCommand ? { resolveCommand: deps.resolveCommand } : {}),
      resolveEnv: () => basis.launchEnv(),
      resolveInheritedEnv: basis.baseEnvironment,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: () => cwd,
      resolveAuthPolicy: deps.resolveAuthPolicy
    }
    const sources = await resolveClaudeChildEnvSources(envDeps)
    const followDesktopSelection =
      !keptAccountHome && (await followsDesktopClaudeSelection(sources.overlay))
    const bound = basis.targetAccount
      ? await prepareClaudeTarget(router, basis, sources, !!keptAccountHome, followDesktopSelection)
      : undefined
    const probeLaunch = await claudeAccountProbe(
      sources,
      cwd,
      router,
      accountHome.path,
      followDesktopSelection,
      bound
    )
    const launchFlags = resolveClaudeLaunchFlags(
      { ...deps, prepareVisuals: basis.visuals },
      record.sessionId,
      probeLaunch
    )
    const launchArgs = await deps.resolveLaunchArgs()
    const flags = await launchFlags
    const { thinkingDisplayArgs, visuals, promptSuggestions, refused } = flags
    noteClaudeMcpConfigRefused(refused.mcpConfig)
    // Refused, Orca's servers go nowhere this launch, so no list edit is this chat's.
    noteSessionIgnoresHostMcp(basis.record.sessionId, refused.mcpConfig)
    const linked = await basis.linkedSkills()
    const discovery = claudeDiscoveryOptions({
      configuredArgs: launchArgs,
      homePath: claudeChildHomePath(sources),
      visuals: visuals && {
        pluginDir: visuals.pluginDir,
        scratchDirectory: visuals.visuals.folder
      },
      linkedRoot: linked.root
    })
    const permission = claudeStructuredPermissionOptions(basis.permissionMode ?? 'ask')
    // --resume fails without a transcript; --session-id collides with an existing one.
    const leafUuid = head && continuesChain ? claudeProviderHandleLeafUuid(head) : null
    // Each start appends a resume, so what began the conversation is the link before them.
    const origin = active.handleChain.findLast((link) => link.origin !== 'resumed')?.origin
    const { hasTranscript } = deps
    const launchedHome = claudeLastLaunchedHome(record)
    const resumeCheck = {
      router,
      recordHome: accountHome.path,
      ...(launchedHome ? { launchedHome } : {}),
      cwd: transcriptCwd,
      hasTranscript,
      followDesktopSelection
    }
    const resumes = (claudeConfigDir: string): Promise<boolean> =>
      claudeLaunchResumesTranscript({
        ...resumeCheck,
        leafUuid,
        adopted: continuesChain && origin === 'adopted',
        providerSessionId,
        claudeConfigDir,
        cwdBucketOnly: head === null && !active.pendingClear,
        ephemeral: basis.readOnly !== null
      })
    // Fixed homes can be checked before the final account-routing recheck.
    const resumedWithoutRouter =
      router || followDesktopSelection ? undefined : await resumes(accountHome.path)
    // Resolve auth after awaited launch preparation; account routing is rechecked below.
    // Claude's agent runs under the terminal daemon wherever it can.
    const tools = await basis.toolServers(true)
    const {
      command,
      prefixArgs,
      env: invocationEnv
    } = await resolveClaudeStructuredInvocation(
      envDeps,
      (base) =>
        withNativeChatVisualsEnv(
          {
            ...withClaudeArtifactChoice(base, sources.overlay, deps.artifactTool?.() ?? false),
            // The turn translator relies on Claude's authoritative idle frame when no result arrives.
            [CLAUDE_SESSION_STATE_EVENTS_ENV]: '1',
            CLAUDE_CODE_ENABLE_BG_SHELL_PRESSURE_REAP:
              base.CLAUDE_CODE_ENABLE_BG_SHELL_PRESSURE_REAP ?? '1',
            // A worktree launch names its project bucket last so inherited env cannot steal it.
            ...projectEnv
          },
          visuals?.visuals ?? null
        ),
      sources,
      { runtimeOnPath: false }
    )
    const baseEnv = bound ? claudeTargetEnv(invocationEnv, bound) : invocationEnv
    const accountRecipe =
      bound ??
      (await prepareClaudeLaunchAccount(router, baseEnv, accountHome.path, followDesktopSelection))
    const launchHome = accountRecipe.home
    // Read the config of the account directory the spawn pins, as session acquisition does.
    const launchEnv = { ...baseEnv, ...claudeConfigDirEnvPatch(launchHome, { env: baseEnv }) }
    const chromeArgs = await claudeInChromeDefaultArgs(launchEnv, [...prefixArgs, ...launchArgs])
    const resumesTranscript = resumedWithoutRouter ?? (await resumes(launchHome))
    if (fork?.throughEntryId && !resumesTranscript) {
      // Fork sources must pass the same account-history check as resumes.
      await claudeLaunchResumesTranscript({
        ...resumeCheck,
        leafUuid: fork.throughEntryId,
        providerSessionId: fork.sourceSessionId,
        claudeConfigDir: launchHome
      })
    }
    // Refused, no host server reaches Claude, so none is recorded as Orca's or leaks its token.
    const offered = refused.mcpConfig ? tools.beside(tools.hostNames).tools : tools
    // The host list's servers the launch account's own Claude config doesn't already name.
    const delivered = await deliverHostMcpServers(record.sessionId, 'Claude Code', offered, () =>
      claudeOwnServerNames(launchEnv.CLAUDE_CONFIG_DIR?.trim() || null, cwd)
    )
    if (!refused.mcpConfig) {
      void forgetClaudeNeedsAuth(
        launchHome,
        delivered.servers.map((server) => server.name)
      )
    }
    const baseOptions = await withClaudeRouterSettings(
      {
        ...CLAUDE_STRUCTURED_BASE_OPTIONS,
        ...permission,
        ...discovery,
        ...(await claudeBotSessionOptions(
          {
            ...basis,
            claudeProfile: claudeProjectConfigProfileOptionsForSession(record.sessionId, launchEnv)
          },
          linked,
          delivered,
          flags
        )),
        ...(promptSuggestions ? { promptSuggestions } : {}),
        extraArgs: {
          // Before the user's Arguments for Claude, so their own --thinking-display wins.
          ...thinkingDisplayArgs,
          ...discovery.extraArgs,
          ...CLAUDE_STRUCTURED_BASE_OPTIONS.extraArgs,
          ...permission.extraArgs,
          ...chromeArgs
        },
        // Claude owns where a resumed conversation continues; the stored leaf is Orca's bookkeeping.
        ...(resumesTranscript
          ? { resume: providerSessionId }
          : { sessionId: providerSessionId, ...(fork ? claudeRewindForkOptions(fork) : {}) })
      },
      {
        cwd,
        launchEnv: basis.launchEnv(),
        routerEnv: (await deps.resolveRouterEnv?.()) ?? {}
      }
    )
    const requestedModel = workerLaunchModel(record, baseOptions)
    const agentName = claudeAgentNameFromArgs(record.launchArgs ?? [], launchArgs)
    const workerFallback = await resolveWorkerFallbackModels(
      deps.resolveWorkerModelFallback,
      record,
      requestedModel,
      agentName
    )
    const { options, launchFields: workerLaunchFields } = workerFallbackLaunchPlan(
      baseOptions,
      workerFallback,
      requestedModel
    )
    return {
      launch: {
        pathToClaudeCodeExecutable: command,
        prefixArgs,
        account: accountRecipe.route === 'managed' ? 'managed' : 'system',
        accountRecipe,
        options,
        claudeConfigDir: launchHome,
        providerSessionId,
        resumeLeafUuid: resumesTranscript ? leafUuid : null,
        resumesTranscript,
        cliFlag: async (flag, ...budget) =>
          deps.cliFlags ? deps.cliFlags.check(flag, probeLaunch, ...budget) : 'unknown',
        continuesChain,
        readOnly: basis.readOnly,
        ...workerLaunchFields,
        ...(deps.backgroundCompaction !== undefined
          ? { backgroundCompaction: deps.backgroundCompaction() }
          : {}),
        // A token this app's tool relay issued for this run ends with it, so the agent does too.
        ...(delivered.appBound ? { appBoundGrants: true as const } : {}),
        ...(sources.configuredProgram ? { configuredProgram: sources.configuredProgram } : {}),
        ...(fork && head && !continuesChain
          ? { forkedFromKey: agentSessionProviderHandleKey(head) }
          : {})
      },
      env: withSessionMcpToolsEnv(baseEnv, delivered),
      configDir: launchHome,
      inheritedEnvToDelete: claudeInheritedEnvToDelete(refused.envToDelete, projectEnv),
      // The agent runtime follows Orca's CLI directory on PATH so another orca cannot shadow it.
      cliRuntimeCommand: command
    }
  }
}

function claudeInheritedEnvToDelete(
  refused: readonly string[],
  projectEnv: Readonly<Record<string, string>>
): string[] {
  // A non-project launch must not inherit another session's project bucket from the host env.
  return Object.keys(projectEnv).length === 0
    ? [...refused, CLAUDE_PROJECT_DIR_NAME_ENV]
    : [...refused]
}

async function launchProjectIdentity(
  basis: Pick<StructuredAgentLaunchBasis, 'projectDirectory'>,
  cwd: string
): Promise<{ projectEnv: Record<string, string>; transcriptCwd: string }> {
  const projectDirectory = basis.projectDirectory ? await basis.projectDirectory() : null
  return {
    projectEnv: claudeProjectDirectoryEnvPatch(projectDirectory),
    // Claude files transcripts under its project bucket; a worktree session files under the project checkout.
    transcriptCwd: projectDirectory ?? cwd
  }
}

function workerLaunchModel(
  record: AgentSessionRecord,
  options: Pick<ClaudeStructuredSdkOptions, 'model' | 'extraArgs'>
): string | undefined {
  return (
    restoredClaudeStructuredSessionOptions(record.options).get('model') ??
    options.model ??
    (typeof options.extraArgs?.model === 'string' ? options.extraArgs.model : undefined)
  )
}

function withWorkerFallbackModel(
  options: ClaudeStructuredSdkOptions,
  fallbackModels: readonly string[]
): ClaudeStructuredSdkOptions {
  return fallbackModels.length > 0
    ? { ...options, fallbackModel: fallbackModels.join(',') }
    : options
}

type WorkerFallbackResolution = {
  worker: boolean
  primaryModel?: string
  fallbackModels: readonly string[]
} | null

function workerFallbackLaunchPlan(
  baseOptions: ClaudeStructuredSdkOptions,
  resolution: WorkerFallbackResolution,
  requestedModel: string | undefined
): {
  options: ClaudeStructuredSdkOptions
  launchFields: Pick<ClaudeStructuredLaunch, 'workerModelFallback'>
} {
  const fallbackModels = resolution?.fallbackModels ?? []
  const options = withWorkerFallbackModel(baseOptions, fallbackModels)
  if (!resolution?.worker) {
    return { options, launchFields: {} }
  }
  const primaryModel =
    resolution.primaryModel && resolution.primaryModel !== requestedModel
      ? resolution.primaryModel
      : undefined
  return {
    options,
    launchFields: { workerModelFallback: primaryModel ? { primaryModel } : {} }
  }
}

function claudeAgentNameFromArgs(...argLists: readonly (readonly string[])[]): string | undefined {
  let name: string | undefined
  for (const args of argLists) {
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]
      if (arg === '--') {
        break
      }
      if (arg === '--agent') {
        const value = args[index + 1]?.trim()
        if (value && !value.startsWith('-')) {
          name = value
        }
        index += 1
      } else if (arg?.startsWith('--agent=')) {
        const value = arg.slice('--agent='.length).trim()
        if (value) {
          name = value
        }
      }
    }
  }
  return name
}

async function resolveWorkerFallbackModels(
  resolve: ClaudeStructuredLaunchPartDeps['resolveWorkerModelFallback'],
  record: AgentSessionRecord,
  model: string | undefined,
  agentName: string | undefined
): Promise<{
  worker: boolean
  primaryModel?: string
  fallbackModels: readonly string[]
} | null> {
  if (!resolve || !model) {
    return null
  }
  try {
    const resolution = await resolve({
      record,
      model,
      ...(agentName ? { agentName } : {})
    })
    const seen = new Set<string>([model])
    const fallbackModels = resolution.fallbackModels.flatMap((candidate) => {
      const trimmed = candidate.trim()
      if (!trimmed || seen.has(trimmed)) {
        return []
      }
      seen.add(trimmed)
      return [trimmed]
    })
    return {
      worker: resolution.worker,
      ...(resolution.primaryModel ? { primaryModel: resolution.primaryModel } : {}),
      fallbackModels
    }
  } catch (error) {
    console.warn('[claude] worker model fallback candidates failed', record.sessionId, error)
    return null
  }
}
