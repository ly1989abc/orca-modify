import { afterEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createYardFileExplorerSource } from './yard-file-explorer-source'

const initial = useAppStore.getState()

afterEach(() => {
  useAppStore.setState(initial, true)
})

describe('yard file explorer source slice', () => {
  it('starts with no remembered chat sources', () => {
    expect(
      createYardFileExplorerSource(useAppStore.setState).fileExplorerSourceByChatTabId
    ).toEqual({})
    expect(useAppStore.getState().fileExplorerSourceByChatTabId).toEqual({})
  })

  it('remembers the selected source per chat tab', () => {
    useAppStore.getState().setFileExplorerSource('chat-1', 'bot-config')
    useAppStore.getState().setFileExplorerSource('chat-2', 'workspace')
    useAppStore.getState().setFileExplorerSource('chat-1', 'workspace')

    expect(useAppStore.getState().fileExplorerSourceByChatTabId).toEqual({
      'chat-1': 'workspace',
      'chat-2': 'workspace'
    })
  })

  it('keeps the map when a chat picks the source it already shows', () => {
    useAppStore.getState().setFileExplorerSource('chat-1', 'bot-config')
    const before = useAppStore.getState().fileExplorerSourceByChatTabId
    useAppStore.getState().setFileExplorerSource('chat-1', 'bot-config')
    expect(useAppStore.getState().fileExplorerSourceByChatTabId).toBe(before)
  })
})
