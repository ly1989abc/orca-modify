// Group reply switches: topics vs plain replies, and member-scoped vs topic/message-scoped conversations.
// Both default to today's behaviour; per-app settings win over environment defaults.
export const LARK_GROUP_REPLY_IN_THREAD_ENV = 'ORCA_LARK_GROUP_REPLY_IN_THREAD'
export const LARK_GROUP_MEMBER_CONVERSATIONS_ENV = 'ORCA_LARK_GROUP_MEMBER_CONVERSATIONS'

const PLAIN_VALUES = new Set(['0', 'false', 'no', 'off', 'plain'])
const ON_VALUES = new Set(['1', 'true', 'yes', 'on'])

/** Unset keeps today's behaviour: group replies open a Lark topic (`reply_in_thread: true`). */
export function larkGroupReplyInThread(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[LARK_GROUP_REPLY_IN_THREAD_ENV]?.trim().toLowerCase()
  return raw === undefined || !PLAIN_VALUES.has(raw)
}

/** Unset keeps today's behaviour: group conversations are keyed by topic/message id. */
export function larkMemberScopedConversations(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[LARK_GROUP_MEMBER_CONVERSATIONS_ENV]?.trim().toLowerCase()
  return raw !== undefined && ON_VALUES.has(raw)
}

/** A per-app setting wins over the environment default. */
export function resolveLarkGroupReplyInThread(
  appSetting: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return appSetting ?? larkGroupReplyInThread(env)
}

export function resolveLarkMemberScopedConversations(
  appSetting: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return appSetting ?? larkMemberScopedConversations(env)
}
