import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { makeTestBotItem } from '../../../../../shared/bots/items/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/items/bot-items'
import type { BotItemCommentDelivery } from '../../../../../shared/bots/bot-item-comment-delivery'
import { BotItemCommentCard } from './comments/BotItemCommentCard'

const AT = new Date(2026, 10, 20, 14, 58).getTime()
const bot = { ...fixtureCos, name: 'Release helper' }
const item = makeTestBotItem(571, { title: 'Shorten the guide wording', status: 'working' })
const ownerComment = (id: string, text: string, minutesAgo: number): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text },
  at: AT - minutesAgo * 60_000
})
const states: readonly [string, string, number, BotItemCommentDelivery][] = [
  ['o1', 'How is it going?', 4, { state: 'queued' }],
  ['o2', 'Any update on the guide?', 3, { state: 'delivered' }],
  ['o3', 'Can you check the wording?', 2, { state: 'handled' }],
  ['o4', 'Is the merge ready?', 1, { state: 'replied', replyEventId: 'b1' }]
]
export const commentDelivery = defineFixture({
  width: 340,
  render: () => (
    <div className="flex flex-col bg-sidebar px-4 py-3">
      {states.map(([id, text, minutesAgo, delivery]) => (
        <BotItemCommentCard
          key={id}
          bot={bot}
          item={item}
          entry={{ event: ownerComment(id!, text!, minutesAgo!), waiting: false }}
          delivery={delivery}
        />
      ))}
    </div>
  )
})
