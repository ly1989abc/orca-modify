import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'

export function getChatBehaviorCompactionEntries() {
  return {
    idleCompaction: {
      targetSectionId: 'chat-idle-compaction',
      title: translate(
        'components.settings.nativeChat.idleCompactionTitle',
        'Compact idle Claude chats'
      ),
      description: translate(
        'components.settings.nativeChat.idleCompactionCopy',
        'When an eligible chat (see the thresholds below) sits idle long enough, compacts it before the prompt cache expires, so your next message costs far less of your usage. Claude Code does the same in a terminal.'
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.idleCompactionSearchCompact', 'compact'],
        ['components.settings.nativeChat.idleCompactionSearchCache', 'cache'],
        ['components.settings.nativeChat.idleCompactionSearchUsage', 'usage']
      ])
    },
    idleCompactionFallbackMinutes: {
      targetSectionId: 'chat-idle-compaction-fallback-minutes',
      title: translate(
        'components.settings.nativeChat.idleCompactionFallbackMinutesTitle',
        'Idle fallback threshold'
      ),
      description: translate(
        'components.settings.nativeChat.idleCompactionFallbackMinutesCopy',
        'Minutes a TTL-unknown chat (no ephemeral-cache stats) must sit idle, with context at or above the minimum below, before idle compaction runs. 0 turns the fallback off.'
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.idleCompactionSearchFallback', 'fallback'],
        ['components.settings.nativeChat.idleCompactionSearchThreshold', 'threshold'],
        ['components.settings.nativeChat.idleCompactionSearchTtl', 'ttl'],
        ['components.settings.nativeChat.idleCompactionSearchIdle', 'idle'],
        ['components.settings.nativeChat.idleCompactionSearchMinutes', 'minutes']
      ])
    },
    idleCompactionMinContextTokens: {
      targetSectionId: 'chat-idle-compaction-min-context',
      title: translate(
        'components.settings.nativeChat.idleCompactionMinContextTokensTitle',
        'Minimum context size'
      ),
      description: translate(
        'components.settings.nativeChat.idleCompactionMinContextTokensCopy',
        'Eligibility floor for idle compaction: only chats whose context is at least this size qualify — both the idle fallback above and the TTL-known path. Stored in tokens (250 K = 250,000).'
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.idleCompactionSearchMinimum', 'minimum'],
        ['components.settings.nativeChat.idleCompactionSearchContext', 'context'],
        ['components.settings.nativeChat.idleCompactionSearchSize', 'size'],
        ['components.settings.nativeChat.idleCompactionSearchTokens', 'tokens'],
        ['components.settings.nativeChat.idleCompactionSearchFloor', 'floor']
      ])
    },
    idleCompactionMinIntervalMinutes: {
      targetSectionId: 'chat-idle-compaction-min-interval',
      title: translate(
        'components.settings.nativeChat.idleCompactionMinIntervalMinutesTitle',
        'Minimum interval between compactions'
      ),
      description: translate(
        'components.settings.nativeChat.idleCompactionMinIntervalMinutesCopy',
        'Least time between two compactions of the same chat, across idle and threshold compaction. Previously fixed at 2 hours.'
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.idleCompactionSearchInterval', 'interval'],
        ['components.settings.nativeChat.idleCompactionSearchCooldown', 'cooldown'],
        ['components.settings.nativeChat.idleCompactionSearchFrequency', 'frequency'],
        ['components.settings.nativeChat.idleCompactionSearchMinutes', 'minutes'],
        ['components.settings.nativeChat.idleCompactionSearchCompactions', 'compactions']
      ])
    },
    idleCompactionThresholdDelayMinutes: {
      targetSectionId: 'chat-idle-compaction-threshold-delay',
      title: translate(
        'components.settings.nativeChat.idleCompactionThresholdDelayMinutesTitle',
        'Threshold fallback delay'
      ),
      description: translate(
        'components.settings.nativeChat.idleCompactionThresholdDelayMinutesCopy',
        "After a turn ends awaiting you with used tokens at or above the model's auto-compact threshold (the one reported by the model's /context), waits this many minutes before compacting. Follows the model's auto-compaction switch: with auto-compaction off, this fallback never runs. 0 compacts immediately."
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.idleCompactionSearchThreshold', 'threshold'],
        ['components.settings.nativeChat.idleCompactionSearchBackstop', 'backstop'],
        ['components.settings.nativeChat.idleCompactionSearchDelay', 'delay'],
        ['components.settings.nativeChat.idleCompactionSearchAutoCompact', 'auto-compact'],
        ['components.settings.nativeChat.idleCompactionSearchContext', 'context']
      ])
    },
    backgroundCompaction: {
      targetSectionId: 'chat-background-compaction',
      title: translate(
        'components.settings.nativeChat.backgroundCompactionTitle',
        'Background compaction'
      ),
      description: translate(
        'components.settings.nativeChat.backgroundCompactionCopy',
        'Prepare context summaries while the agent works in Codex, Claude, Pi, and OpenCode 2.3.1+. Precomputed summaries count toward usage even if the chat ends before compacting.'
      ),
      keywords: searchKeywords([
        ['components.settings.nativeChat.backgroundCompactionSearchCompact', 'compact'],
        ['components.settings.nativeChat.backgroundCompactionSearchBackground', 'background'],
        ['components.settings.nativeChat.backgroundCompactionSearchContext', 'context']
      ])
    }
  }
}
