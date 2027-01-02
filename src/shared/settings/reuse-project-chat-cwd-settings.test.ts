import { expect, it } from 'vitest'
import {
  DEFAULT_REUSE_PROJECT_CHAT_CWD_SETTINGS,
  normalizeLoadedReuseProjectChatCwdSettings,
  resolveReuseProjectChatCwd
} from './reuse-project-chat-cwd-settings'

it('defaults on for missing or non-boolean values while keeping an explicit false', () => {
  expect(DEFAULT_REUSE_PROJECT_CHAT_CWD_SETTINGS).toEqual({ reuseProjectChatCwd: true })
  expect(resolveReuseProjectChatCwd(undefined)).toBe(true)
  expect(resolveReuseProjectChatCwd({})).toBe(true)
  expect(resolveReuseProjectChatCwd({ reuseProjectChatCwd: 'off' })).toBe(true)
  expect(resolveReuseProjectChatCwd({ reuseProjectChatCwd: true })).toBe(true)
  expect(resolveReuseProjectChatCwd({ reuseProjectChatCwd: false })).toBe(false)
  expect(normalizeLoadedReuseProjectChatCwdSettings({})).toEqual({ reuseProjectChatCwd: true })
  expect(normalizeLoadedReuseProjectChatCwdSettings({ reuseProjectChatCwd: true })).toEqual({
    reuseProjectChatCwd: true
  })
  expect(normalizeLoadedReuseProjectChatCwdSettings({ reuseProjectChatCwd: false })).toEqual({
    reuseProjectChatCwd: false
  })
})
