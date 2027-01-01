import type { GlobalSettings } from './global-settings-types'
import { DEFAULT_NATIVE_CHAT_IDLE_STOP_MINUTES } from '../native-chat/settings/native-chat-idle-stop'
import { DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_TOKENS } from '../native-chat/settings/native-chat-context-compaction'
import {
  DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES,
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES,
  DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS,
  DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES
} from '../native-chat/settings/native-chat-idle-compaction'

/** Built per call so no profile shares the array and object values. */
export function getDefaultNativeChatSettings() {
  return {
    nativeChatResumeWorkOnRestart: true,
    nativeChatAutoContinueAfterUsageLimit: true,
    nativeChatAutoContinueAfterUsageLimitDefaultedOn: true,
    nativeChatIdleStopMinutes: DEFAULT_NATIVE_CHAT_IDLE_STOP_MINUTES,
    nativeChatIdleCompaction: true,
    nativeChatIdleCompactionFallbackMinutes: DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_FALLBACK_MINUTES,
    nativeChatIdleCompactionMinContextTokens:
      DEFAULT_NATIVE_CHAT_IDLE_COMPACTION_MIN_CONTEXT_TOKENS,
    nativeChatContextCompactionMinIntervalMinutes:
      DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_MIN_INTERVAL_MINUTES,
    nativeChatThresholdCompactionDelayMinutes:
      DEFAULT_NATIVE_CHAT_THRESHOLD_COMPACTION_DELAY_MINUTES,
    nativeChatContextCompactionTokens: DEFAULT_NATIVE_CHAT_CONTEXT_COMPACTION_TOKENS,
    nativeChatBackgroundCompaction: false,
    nativeChatClaudeArtifactTool: false,
    nativeChatPromptSuggestionsFallback: false,
    nativeChatPromptSuggestionPredictor: { mode: 'auto' as const },
    nativeChatInlineVisuals: true,
    nativeChatLinkPreviews: true,
    nativeChatOpenedPullRequests: true,
    nativeChatScrollToLatestOnSend: true,
    nativeChatTurnDiffSummary: true,
    nativeChatInheritShellEnvironment: true,
    nativeChatShellEnvironmentVariables: [],
    nativeChatSessionOptions: {},
    // New chats of agents on their own settings; others start in their agent permission.
    nativeChatPermissionMode: 'full-access'
  } satisfies Partial<GlobalSettings>
}
