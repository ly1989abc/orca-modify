/** Where an owner's item comment stands in delivery to the owning chat. */
export type BotItemCommentDeliveryState = 'owed' | 'queued' | 'delivered' | 'handled' | 'replied'

/** Delivery status reported for one owner comment event. */
export type BotItemCommentDelivery = {
  state: BotItemCommentDeliveryState
  /** The bot comment event that answered it, when replied. */
  replyEventId?: string
}
