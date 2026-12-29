import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_NOW } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { sessionTabPlaceCheck } from '../../runtime/orchestration/mailbox/routing/structured-session-mail-address'
import { readBotChatsNow } from '../../runtime/rpc/methods/bots/chats/chat-list'
import { BotItemLinkJoin } from '../items/bot-items-link-join'
import type { BotItemsRemote } from '../items/bot-items-ops'
import { BotItemWriteRevisions } from '../items/bot-item-write-revisions'
import { BotItemsStore } from '../items/bot-items-store'
import type * as WriteSupport from '../../runtime/rpc/methods/bots/items/write-support'
import type * as CloseActsFor from '../../runtime/rpc/methods/bots/items/close-acts-for'
import { BOT_ITEMS_WRITE_METHODS } from '../../runtime/rpc/methods/bots/items/write-methods'
import { BOT_ITEMS_OWNER_METHODS } from '../../runtime/rpc/methods/bots/items/owner-methods'
import { showBotSessionTab } from './bot-session-tab-show'
import { closeBotItemChatOnItemClosed, isPinnedBotChatTab } from './bot-item-chat-autoclose'

vi.mock('../../runtime/rpc/methods/bots/items/write-support', async (actual) => ({
  ...(await actual<typeof WriteSupport>()),
  writerOf: () => ({
    bot: { id: 'bot-2100' },
    actor: {
      kind: 'bot',
      botId: 'bot-2100',
      chatId: '9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2101'
    },
    sessionId: '9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2101',
    source: { kind: 'home', title: 'Home Chat' },
    actsForAccounts: null
  }),
  writeResult: async (_ctx: unknown, outcome: { eventId: number | null }) => ({
    item: { uid: 'item', number: 1 },
    eventId: outcome.eventId === null ? null : 'e1'
  })
}))

vi.mock('../../runtime/rpc/methods/bots/items/close-acts-for', async (actual) => ({
  ...(await actual<typeof CloseActsFor>()),
  closingChatActsFor: async () => [{ kind: 'owner' }]
}))
import {
  addOpenItem,
  asRuntime,
  asStub,
  asyncItemsRemote,
  attachChat,
  BOT_ACTOR,
  botLoc,
  HOME,
  HOME_FOLDER_ID,
  makeAuto,
  makeBot,
  TASK_CHAT
} from './bot-finished-chat-close.test-fixture'

describe('closeBotItemChatOnItemClosed', () => {
  let rig: QueuedMessageTestRig | undefined
  let db: OrchestrationDb | undefined
  let items: BotItemsStore | undefined
  let dir: string | undefined

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    await rig?.dispose()
    db?.close()
    items?.dispose()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
    rig = db = items = dir = undefined
  })

  async function setup() {
    dir = mkdtempSync(join(tmpdir(), 'orca-item-chat-autoclose-'))
    const orchestration = (db = new OrchestrationDb(':memory:'))
    const store = (items = BotItemsStore.open(join(dir, 'bot-items.sqlite')))
    const r = (rig = await createQueuedMessageTestRig({
      sessionId: TASK_CHAT,
      location: botLoc(),
      restartable: true
    }))
    setStructuredAgentSessionHost(r.host)
    await eventually(() =>
      expect(r.host.collaboratorsForTests().sessions.get(TASK_CHAT)?.child?.phase).toBe('ready')
    )
    await r.host.tabs.setSessionTabVisibility(TASK_CHAT, true)
    expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(HOME, true)
    const bot = makeBot(HOME)
    const automations: Automation[] = []
    const itemWrites = new BotItemWriteRevisions()
    let pinnedTabs: Tab[] = []
    const tabPeople = new Map<string, string[]>()
    let onItemsRead: (() => void) | undefined
    let failItemsRead = false
    let settings: Record<string, unknown> = {}
    const remote = {
      ...asyncItemsRemote(store),
      chatsHoldingItems: async (botId: string, chatIds: readonly string[]) => {
        if (failItemsRead) {
          throw new Error('items read failed')
        }
        const result = store.chatsHoldingItems(botId, chatIds)
        onItemsRead?.()
        return result
      },
      links: async (uid: string) => store.links(uid),
      byNumber: async (number: number) => store.byNumber(number),
      get: async (uid: string) => store.get(uid),
      close: async (...args: Parameters<BotItemsStore['close']>) => store.close(...args),
      set: async (...args: Parameters<BotItemsStore['set']>) => store.set(...args),
      ownerStatusTargets: async (refs: readonly string[], includeWorkLinks?: boolean) =>
        store.ownerStatusTargets(refs, includeWorkLinks),
      ownerStatus: async (...args: Parameters<BotItemsStore['ownerStatus']>) =>
        store.ownerStatus(...args)
    }
    const linkJoin = new BotItemLinkJoin(
      asStub<ConstructorParameters<typeof BotItemLinkJoin>[0]>({
        parts: {
          host: { getAgentStatusSnapshotFn: () => [] },
          orchestration: {
            getOrchestrationDb: () => orchestration,
            getOrchestrationFleetAgentStatusSnapshot: () => []
          }
        }
      }),
      () => ({ pr: {}, issue: {} }),
      () => automations
    )
    const runtime = asRuntime({
      parts: {
        bots: {
          records: { list: () => [bot], assertEnabled: () => {} },
          lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
          getExternalConversationSeam: () => ({
            linkForSession: () => undefined
          }),
          botItems: {
            itemWrites,
            join: linkJoin,
            existingStore: async () => asStub<BotItemsRemote>(remote),
            store: () => asStub<BotItemsRemote>(remote),
            changed: () => {},
            sendOwedMail: async () => {}
          }
        },
        host: {
          requireStore: () => ({
            getFolderWorkspaces: () => [{ id: HOME_FOLDER_ID, folderPath: '/tmp/bots/finish-bot' }],
            getBots: () => [bot],
            getBotsIncludingPending: () => [bot],
            getSettings: () => settings
          })
        },
        chats: {
          chatTabPeople: (id: string) => tabPeople.get(id) ?? ['owner'],
          chatTabPersonOf: () => 'owner' as const,
          teammateChatTabSessionIds: () =>
            new Set(
              [...tabPeople].flatMap(([id, held]) => (held.some((p) => p !== 'owner') ? [id] : []))
            ),
          captureStructuredAgentSessionPresentation: () => ({ raw: null, saved: [] }),
          currentLocalStructuredSessionPresentation: () => null,
          retireStructuredAgentSessionTabFromSnapshot: vi.fn(),
          removeCapturedStructuredSessionSavedTabs: vi.fn(),
          publishStructuredAgentSessionTab: async ({ sessionId }: { sessionId: string }) => {
            await r.host.tabs.setSessionTabVisibility(sessionId, true)
          }
        },
        tabClose: { closeChatTabs: async () => ({ hostList: true }) },
        orchestration: {
          getExistingOrchestrationDb: () => orchestration,
          getOrchestrationDb: () => orchestration
        },
        commands: { automations: { list: () => automations } },
        tabs: { mobileSessionTabsByWorktree: new Map() },
        workspaces: {
          savedTabsForWorktree: (id: string) =>
            id === folderWorkspaceKey(HOME_FOLDER_ID) ? pinnedTabs : []
        },
        chatHost: { ensureStructuredAgentSessionHost: async () => {} }
      }
    })
    const reader = () => readAgentSessionRecordStore()!
    const place = () => sessionTabPlaceCheck(reader())(TASK_CHAT)
    const addItem = (
      status: 'open' | 'done' | 'canceled',
      options: { chatId?: string; links?: { kind: 'dispatch' | 'automation'; ref: string }[] } = {}
    ) => {
      const actor = { ...BOT_ACTOR, chatId: options.chatId ?? TASK_CHAT }
      const added = store.add(
        {
          ownerBotId: bot.id,
          chatId: options.chatId ?? TASK_CHAT,
          source: { kind: 'chat', title: 'Task' },
          title: 'Ship the item',
          status: 'working',
          links: options.links ?? []
        },
        actor
      )
      if (status !== 'open') {
        store.close(added.uid, status, 'Finished', actor, undefined, HOST_TEST_NOW)
      }
      return added.uid
    }
    return {
      rig: r,
      db: orchestration,
      store,
      bot,
      runtime,
      automations,
      itemWrites,
      reader,
      place,
      addItem,
      setOnItemsRead: (fn: (() => void) | undefined) => {
        onItemsRead = fn
      },
      setFailItemsRead: (value: boolean) => {
        failItemsRead = value
      },
      setSettings: (next: Record<string, unknown>) => {
        settings = next
      },
      setPinned: (value: boolean) => {
        pinnedTabs = value
          ? [
              asStub<Tab>({
                id: 'tab-chat',
                entityId: TASK_CHAT,
                contentType: 'agent-session',
                isPinned: true
              })
            ]
          : []
      },
      setTabPeople: (people: string[] | undefined) => {
        if (people) {
          tabPeople.set(TASK_CHAT, people)
        } else {
          tabPeople.delete(TASK_CHAT)
        }
      }
    }
  }

  async function settleWorking(r: QueuedMessageTestRig) {
    const sent = await r.workingSend()
    await r.settleAccepted(sent, 'Worked on it')
    await eventually(async () => {
      const { runtimeState } = r.host.collaboratorsForTests()
      expect(runtimeState.hasDeliveryWork(TASK_CHAT)).toBe(false)
      expect(runtimeState.hasPendingIngress(TASK_CHAT)).toBe(false)
      expect((await r.host.currentWork(TASK_CHAT))?.working()).toBe(false)
    })
  }

  it.each(['done', 'canceled'] as const)(
    'closes a visible unpinned side chat when its item is %s, keeps its history, and reopens it',
    async (status) => {
      const { rig: r, bot, runtime, place, addItem, store } = await setup()
      await settleWorking(r)
      const before = readAgentSessionRecordStore()!.getRecord(TASK_CHAT)!
      const uid = addItem(status)
      expect(place()).toBe('tab')

      expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
      expect(place()).toBe('closed')
      // The chat record and its conversation still exist after close.
      const record = readAgentSessionRecordStore()!.getRecord(TASK_CHAT)
      expect(record).not.toBeNull()
      expect(record?.sessionId).toBe(TASK_CHAT)
      expect(record?.providerHandleChain).toEqual(before.providerHandleChain)
      expect(record?.conversationName).toBe(before.conversationName)
      // The chat list sees it closed rather than gone.
      const rows = readBotChatsNow(runtime, bot, null, true, 'sessions')
      expect(rows.find((row) => row.id === TASK_CHAT)).toMatchObject({ closed: true })

      await showBotSessionTab(runtime.parts.chats, bot, TASK_CHAT)
      expect(place()).toBe('tab')
      expect(readAgentSessionRecordStore()!.getRecord(TASK_CHAT)?.sessionId).toBe(TASK_CHAT)
      expect(store.get(uid)?.status).toBe(status === 'done' ? 'done' : 'canceled')
    }
  )

  it('keeps a pinned side chat open', async () => {
    const { bot, runtime, place, addItem, setPinned } = await setup()
    addItem('done')
    setPinned(true)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')
  })

  it('detects a pinned chat from the host snapshot too', () => {
    const bot = makeBot(HOME)
    const runtime = {
      parts: {
        tabs: {
          mobileSessionTabsByWorktree: {
            get: (id: string) =>
              id === folderWorkspaceKey(HOME_FOLDER_ID)
                ? {
                    tabs: [{ type: 'agent-session', sessionId: TASK_CHAT, isPinned: true }]
                  }
                : undefined
          }
        },
        workspaces: { savedTabsForWorktree: () => [] }
      }
    }
    expect(
      isPinnedBotChatTab(asStub<Parameters<typeof isPinnedBotChatTab>[0]>(runtime), bot, [
        TASK_CHAT
      ])
    ).toBe(true)
    expect(
      isPinnedBotChatTab(
        asStub<Parameters<typeof isPinnedBotChatTab>[0]>({
          parts: {
            tabs: { mobileSessionTabsByWorktree: new Map() },
            workspaces: { savedTabsForWorktree: () => [] }
          }
        }),
        bot,
        [TASK_CHAT]
      )
    ).toBe(false)
  })

  it('keeps the chat open while another item in it is open', async () => {
    const { bot, runtime, place, addItem } = await setup()
    addItem('done')
    addOpenItem(items!, bot.id, TASK_CHAT)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')
  })

  it('keeps the chat open while a linked worker or active run is still live', async () => {
    const { db, bot, runtime, place, addItem } = await setup()
    // Linked live worker on the closed item.
    const task = db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Work on it' })
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'codex' }
    })
    addItem('done', { links: [{ kind: 'dispatch', ref: dispatch.id }] })
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    // The worker finishes; an active Run bound to the chat still keeps it open.
    db.dispatchCompletion.completeDispatch(dispatch.id)
    const run = db.runs.createRun({
      objective: 'worker',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: TASK_CHAT
    })
    const runTask = db.tasks.createTask({ runId: run.id, spec: 'do work' })
    db.dispatches.createDispatchContext({
      taskId: runTask.id,
      assigneeHandle: 'term_w1',
      creator: { kind: 'system' },
      maxDepth: 5
    })
    addItem('done')
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    // Once the Run's worker settles, the chat closes.
    db.db.prepare("UPDATE dispatch_contexts SET status = 'completed' WHERE run_id = ?").run(run.id)
    db.db.prepare("UPDATE tasks SET status = 'completed' WHERE run_id = ?").run(run.id)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  it("keeps the chat open when a linked worker is live on a closed item the close wasn't told about", async () => {
    const { db, bot, runtime, place, addItem } = await setup()
    const task = db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Work on it' })
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'codex' }
    })
    addItem('done', { links: [{ kind: 'dispatch', ref: dispatch.id }] })

    // Same call the turn-end fallback makes: no item uid is passed.
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    db.dispatchCompletion.completeDispatch(dispatch.id)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  it('keeps the chat open while any closed item in it links live work', async () => {
    const { db, bot, runtime, place, addItem } = await setup()
    const task = db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Work on it' })
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'codex' }
    })
    addItem('done', { links: [{ kind: 'dispatch', ref: dispatch.id }] })
    addItem('done')

    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    db.dispatchCompletion.completeDispatch(dispatch.id)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  it('keeps the chat open while a closed item links an active automation wait', async () => {
    const { bot, runtime, place, addItem, automations } = await setup()
    automations.push(makeAuto('auto_1', bot.id, TASK_CHAT, true))
    addItem('done', { links: [{ kind: 'automation', ref: 'auto_1' }] })

    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    automations[0] = makeAuto('auto_1', bot.id, TASK_CHAT, false)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  it('keeps the chat open when reading its closed item links fails', async () => {
    const { bot, runtime, place, addItem, setFailItemsRead } = await setup()
    addItem('done')
    setFailItemsRead(true)

    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')
  })

  it('refuses the close when an item write lands during its async reads', async () => {
    const { rig: r, bot, runtime, place, addItem, itemWrites, setOnItemsRead } = await setup()
    await settleWorking(r)
    addItem('done')
    setOnItemsRead(() => itemWrites.bump())

    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    setOnItemsRead(undefined)
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  it('keeps the chat open when item chat auto-close is turned off', async () => {
    const { bot, runtime, place, addItem, setSettings } = await setup()
    addItem('done')
    setSettings({ botItemChatAutoClose: false })

    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')

    setSettings({})
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(true)
    expect(place()).toBe('closed')
  })

  const doneMethod = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === 'bots.items.done')!
  const cancelMethod = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === 'bots.items.cancel')!
  const setMethod = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === 'bots.items.set')!
  const ownerStatusMethod = BOT_ITEMS_OWNER_METHODS.find(
    (entry) => entry.name === 'bots.items.owner.status'
  )!
  const methodContext = (runtime: ReturnType<typeof asRuntime>) =>
    asStub<Parameters<typeof doneMethod.handler>[1]>({ runtime })
  const useHostClock = () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(HOST_TEST_NOW)
    onTestFinished(() => spy.mockRestore())
  }

  it('closes the chat from the bots.items.done write', async () => {
    const { runtime, place, addItem, store } = await setup()
    useHostClock()
    const uid = addItem('open')
    await doneMethod.handler({ item: String(store.get(uid)!.number) }, methodContext(runtime))
    await eventually(() => expect(place()).toBe('closed'))
  })

  it('closes the chat from the bots.items.cancel write', async () => {
    const { runtime, place, addItem, store } = await setup()
    useHostClock()
    const uid = addItem('open')
    await cancelMethod.handler(
      { item: String(store.get(uid)!.number), reason: 'Dropped' },
      methodContext(runtime)
    )
    await eventually(() => expect(place()).toBe('closed'))
  })

  it('closes the chat from the bots.items.set status write', async () => {
    const { runtime, place, addItem, store } = await setup()
    useHostClock()
    const uid = addItem('open')
    await setMethod.handler(
      { item: String(store.get(uid)!.number), status: 'done' },
      methodContext(runtime)
    )
    await eventually(() => expect(place()).toBe('closed'))
  })

  it('closes the chat from the owner status write', async () => {
    const { runtime, place, addItem, store } = await setup()
    useHostClock()
    const uid = addItem('open')
    await ownerStatusMethod.handler(
      { items: [String(store.get(uid)!.number)], status: 'done' },
      asStub<Parameters<typeof ownerStatusMethod.handler>[1]>({ runtime })
    )
    await eventually(() => expect(place()).toBe('closed'))
  })

  it('keeps the chat open when its turn is busy', async () => {
    const { rig: r, bot, runtime, place, addItem } = await setup()
    addItem('done')
    await r.workingSend()
    expect(await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT)).toBe(false)
    expect(place()).toBe('tab')
  })
})
