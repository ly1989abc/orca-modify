// Fork-only (item 203 A2): a bot's side chats can reuse the project main chat's cwd, so Claude
// keys their session and auto memory to the same project folder.

export type BotSideChatProjectCwdInput = {
  enabled: boolean
  homeChatSessionId: string | null | undefined
  chatSessionId: string
  /** The Home Chat's pinned launch directory, when the host recorded one. */
  homeChatLaunchDirectory?: string | null
  /** Resolved from the Home Chat's workspace when no launch directory was pinned. */
  homeChatResolvedDirectory?: string | null
}

/** The folder a side chat should launch in, or undefined to keep the current resolution. */
export function botSideChatReuseProjectMainCwd(
  input: BotSideChatProjectCwdInput
): string | undefined {
  if (
    !input.enabled ||
    !input.homeChatSessionId ||
    input.homeChatSessionId === input.chatSessionId
  ) {
    return undefined
  }
  const directory = input.homeChatLaunchDirectory?.trim() || input.homeChatResolvedDirectory?.trim()
  return directory || undefined
}
