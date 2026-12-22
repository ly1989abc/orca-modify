import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { botCreatedByTlEvent } from './bot-created-by-tl-notice'

const base: Pick<Bot, 'id' | 'name'> = { id: 'bot-new', name: '新助手' }

describe('botCreatedByTlEvent', () => {
  it('builds the owner notice for a TL-created bot', () => {
    expect(
      botCreatedByTlEvent({
        ...base,
        createdBy: { botId: 'root-1', role: 'root', name: '总管家', at: 10 }
      })
    ).toEqual({
      type: 'botCreatedByTl',
      botId: 'bot-new',
      botName: '新助手',
      createdBy: { botId: 'root-1', role: 'root', name: '总管家' }
    })
  })

  it('ignores owner-created bots and bots created in Orca without createdBy', () => {
    expect(botCreatedByTlEvent({ ...base, createdBy: { kind: 'owner', at: 10 } })).toBeNull()
    expect(botCreatedByTlEvent(base)).toBeNull()
  })
})
