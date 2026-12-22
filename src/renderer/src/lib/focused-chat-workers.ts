import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { selectFocusedChatTab } from '@/store/slices/tabs/active-tab-selection'
import { useOrchestrationSessionsWorkers } from './orchestration-session-workers'

export { selectFocusedChatTab, selectFocusedTab } from '@/store/slices/tabs/active-tab-selection'

const LOCAL: RuntimeClientTarget = { kind: 'local' }
const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

export type FocusedChatWorkers = {
  tab: Tab | null
  target: RuntimeClientTarget
  workers: readonly OrchestrationSessionWorker[]
}

/** The focused chat's workers, read through the shared per-chat feed. */
export function useFocusedChatWorkers(visible: boolean): FocusedChatWorkers {
  const tab = useAppStore((state) => selectFocusedChatTab(state, state.activeWorktreeId))
  const owner = useAppStore((state) => (tab ? structuredAgentSessionOwnerForTab(state, tab) : null))
  const target = useMemo(() => structuredAgentSessionTargetForHost(owner) ?? LOCAL, [owner])
  const sessionId = tab?.entityId ?? null
  const sessionIds = useMemo(() => (sessionId ? [sessionId] : []), [sessionId])
  const bySession = useOrchestrationSessionsWorkers(target, sessionIds, { visible })
  const workers = (sessionId ? bySession.get(sessionId) : undefined) ?? NO_WORKERS
  return { tab, target, workers }
}
