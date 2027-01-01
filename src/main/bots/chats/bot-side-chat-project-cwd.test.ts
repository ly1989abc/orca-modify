import { expect, it } from 'vitest'
import { botSideChatReuseProjectMainCwd } from './bot-side-chat-project-cwd'

const HOME = 'home-chat'
const SIDE = 'side-chat'

it('reuses the main chat cwd for a side chat only when enabled and a main chat exists', () => {
  expect(
    botSideChatReuseProjectMainCwd({
      enabled: true,
      homeChatSessionId: HOME,
      chatSessionId: SIDE,
      homeChatLaunchDirectory: 'E:/works/orca-modify'
    })
  ).toBe('E:/works/orca-modify')
  expect(
    botSideChatReuseProjectMainCwd({
      enabled: false,
      homeChatSessionId: HOME,
      chatSessionId: SIDE,
      homeChatLaunchDirectory: 'E:/works/orca-modify'
    })
  ).toBeUndefined()
})

it('never overrides the Home Chat itself, and falls back to the resolved workspace folder', () => {
  expect(
    botSideChatReuseProjectMainCwd({
      enabled: true,
      homeChatSessionId: HOME,
      chatSessionId: HOME,
      homeChatLaunchDirectory: 'E:/works/orca-modify'
    })
  ).toBeUndefined()
  expect(
    botSideChatReuseProjectMainCwd({
      enabled: true,
      homeChatSessionId: HOME,
      chatSessionId: SIDE,
      homeChatLaunchDirectory: null,
      homeChatResolvedDirectory: 'E:/resolved'
    })
  ).toBe('E:/resolved')
  expect(
    botSideChatReuseProjectMainCwd({
      enabled: true,
      homeChatSessionId: null,
      chatSessionId: SIDE,
      homeChatResolvedDirectory: 'E:/resolved'
    })
  ).toBeUndefined()
})
