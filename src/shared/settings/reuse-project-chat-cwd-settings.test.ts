import { expect, it } from 'vitest'
import {
  normalizeLoadedReuseProjectChatCwdSettings,
  resolveReuseProjectChatCwd
} from './reuse-project-chat-cwd-settings'

it('keeps the existing worktree chat behavior unless explicitly enabled', () => {
  expect(resolveReuseProjectChatCwd(undefined)).toBe(false)
  expect(resolveReuseProjectChatCwd({})).toBe(false)
  expect(resolveReuseProjectChatCwd({ reuseProjectChatCwd: 'on' })).toBe(false)
  expect(resolveReuseProjectChatCwd({ reuseProjectChatCwd: true })).toBe(true)
  expect(normalizeLoadedReuseProjectChatCwdSettings({})).toEqual({ reuseProjectChatCwd: false })
  expect(normalizeLoadedReuseProjectChatCwdSettings({ reuseProjectChatCwd: true })).toEqual({
    reuseProjectChatCwd: true
  })
})
