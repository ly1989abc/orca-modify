// Closed items that still link a live worker or active wait keep their chat open.
import { botItemOpenWork } from '../../../shared/bots/items/bot-item-open-work'
import type { BotItemsRemote } from '../items/bot-items-ops'
import type { BotItemLinkRecord } from '../items/bot-items-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

/** Whether any closed item still links live work; fail closed when a read fails. */
export async function closedItemsHaveLiveWork(
  runtime: Pick<OrcaRuntimeService, 'parts'>,
  items: Pick<BotItemsRemote, 'links'>,
  closedItemUids: readonly string[]
): Promise<boolean> {
  const uids = [...new Set(closedItemUids)]
  if (uids.length === 0) {
    return false
  }
  try {
    const links: BotItemLinkRecord[] = []
    for (const uid of uids) {
      links.push(...(await items.links(uid)))
    }
    const workLinks = links.filter((link) => link.kind === 'dispatch' || link.kind === 'automation')
    if (workLinks.length === 0) {
      return false
    }
    const views = await runtime.parts.bots.botItems.join.readCloseGuardLinkViews(workLinks, {
      pullRequests: false,
      openPrOnly: false
    })
    const openWork = botItemOpenWork(views)
    return openWork.workers.length > 0 || openWork.automations.length > 0
  } catch {
    return true
  }
}
