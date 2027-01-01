// Fork-only (item 203 A2): a bot's side chats can reuse the project main chat's cwd, so Claude
// keys their session and auto memory to the same project folder.

import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'

export type BotSideChatProjectCwdInput = {
  enabled: boolean
  /** Only a user-created side chat beside the Home Chat opts in; background/automation/share work does not. */
  sideChat: boolean
  homeChatSessionId: string | null | undefined
  chatSessionId: string
  /** The Home Chat's pinned launch directory, when the host recorded one. */
  homeChatLaunchDirectory?: string | null
  /** Resolved from the Home Chat's workspace when no launch directory was pinned. */
  homeChatResolvedDirectory?: string | null
  /** The Home Chat record's execution host and WSL distro; only a same-host local Home Chat shares its cwd. */
  homeChatHostId?: string | null
  homeChatWslDistro?: string | null
  /** The side chat's execution host (the bot's local host). */
  chatHostId?: string | null
}

/** The folder a side chat should launch in, or undefined to keep the current resolution. */
export function botSideChatReuseProjectMainCwd(
  input: BotSideChatProjectCwdInput
): string | undefined {
  if (
    !input.enabled ||
    !input.sideChat ||
    !input.homeChatSessionId ||
    input.homeChatSessionId === input.chatSessionId
  ) {
    return undefined
  }
  const chatHost = input.chatHostId ?? LOCAL_EXECUTION_HOST_ID
  if (
    chatHost !== LOCAL_EXECUTION_HOST_ID ||
    input.homeChatHostId !== chatHost ||
    (input.homeChatWslDistro ?? null) !== null
  ) {
    return undefined
  }
  const directory = input.homeChatLaunchDirectory?.trim() || input.homeChatResolvedDirectory?.trim()
  return directory || undefined
}
