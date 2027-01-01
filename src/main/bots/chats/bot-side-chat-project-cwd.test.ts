import { expect, it } from 'vitest'
import { botSideChatReuseProjectMainCwd } from './bot-side-chat-project-cwd'

const HOME = 'home-chat'
const SIDE = 'side-chat'
const base = {
  enabled: true,
  sideChat: true,
  homeChatSessionId: HOME,
  chatSessionId: SIDE,
  homeChatLaunchDirectory: 'E:/works/orca-modify',
  homeChatHostId: 'local',
  homeChatWslDistro: null,
  chatHostId: 'local'
}

it('reuses the main chat cwd for a side chat only when enabled and a main chat exists', () => {
  expect(botSideChatReuseProjectMainCwd(base)).toBe('E:/works/orca-modify')
  expect(botSideChatReuseProjectMainCwd({ ...base, enabled: false })).toBeUndefined()
})

it('never overrides the Home Chat itself, and falls back to the resolved workspace folder', () => {
  expect(botSideChatReuseProjectMainCwd({ ...base, chatSessionId: HOME })).toBeUndefined()
  expect(
    botSideChatReuseProjectMainCwd({
      ...base,
      homeChatLaunchDirectory: null,
      homeChatResolvedDirectory: 'E:/resolved'
    })
  ).toBe('E:/resolved')
  expect(
    botSideChatReuseProjectMainCwd({
      ...base,
      homeChatSessionId: null,
      homeChatResolvedDirectory: 'E:/resolved'
    })
  ).toBeUndefined()
  expect(
    botSideChatReuseProjectMainCwd({
      ...base,
      homeChatLaunchDirectory: null,
      homeChatResolvedDirectory: null
    })
  ).toBeUndefined()
})

it('only applies to side chats, never background/automation/share work', () => {
  expect(botSideChatReuseProjectMainCwd({ ...base, sideChat: false })).toBeUndefined()
})

it('reuses the cwd only when the Home Chat and side chat run on the same local host', () => {
  expect(botSideChatReuseProjectMainCwd({ ...base, homeChatHostId: 'remote-1' })).toBeUndefined()
  expect(botSideChatReuseProjectMainCwd({ ...base, homeChatHostId: null })).toBeUndefined()
  expect(botSideChatReuseProjectMainCwd({ ...base, chatHostId: 'remote-1' })).toBeUndefined()
  expect(botSideChatReuseProjectMainCwd({ ...base, homeChatWslDistro: 'Ubuntu' })).toBeUndefined()
})
