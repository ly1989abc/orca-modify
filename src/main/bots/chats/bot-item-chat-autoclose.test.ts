import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
import { readBotChatsNow } from '../../runtime/rpc/methods/bots-chats'
import { BotItemLinkJoin } from '../items/bot-items-link-join'
import type { BotItemsRemote } from '../items/bot-items-ops'
import { BotItemWriteRevisions } from '../items/bot-item-write-revisions'
import { BotItemsStore } from '../items/bot-items-store'
import { showBotSessionTab } from './bot-session-tab-show'
import { closeBotItemChatOnItemClosed, isPinnedBotChatTab } from './bot-item-chat-autoclose'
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
    void (dir && rmSync(dir, { recursive: true, force: true }))
    rig = db = items = dir = undefined
  })

  async function setup() {
    dir = mkdtempSync(join(tmpdir(), 'orca-item-chat-autoclose-'))
    const orchestration = (db = new OrchestrationDb(join(dir, 'orchestration.db')))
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
    await r.host.setSessionTabVisibility(TASK_CHAT, true)
    expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(HOME, true)
    const bot = makeBot(HOME)
    const automations: Automation[] = []
    const itemWrites = new BotItemWriteRevisions()
    let pinnedTabs: Tab[] = []
    const tabPeople = new Map<string, string[]>()
    const remote = {
      ...asyncItemsRemote(store),
      links: async (uid: string) => store.links(uid)
    }
    const linkJoin = new BotItemLinkJoin(
      asStub<ConstructorParameters<typeof BotItemLinkJoin>[0]>({
        getOrchestrationDb: () => orchestration,
        getOrchestrationFleetAgentStatusSnapshot: () => []
      }),
      () => ({ pr: {}, issue: {} }),
      () => automations
    )
    const runtime = asRuntime({
      ensureStructuredAgentSessionHost: async () => {},
      bots: { list: () => [bot], assertEnabled: () => {} },
      requireStore: () => ({
        getFolderWorkspaces: () => [{ id: HOME_FOLDER_ID, folderPath: '/tmp/bots/finish-bot' }],
        getBots: () => [bot],
        getBotsIncludingPending: () => [bot]
      }),
      chatTabPeople: (id: string) => tabPeople.get(id) ?? ['owner'],
      chatTabPersonOf: () => 'owner' as const,
      closeChatTabs: async () => ({ hostList: true }),
      captureStructuredAgentSessionPresentation: () => ({ raw: null, saved: [] }),
      currentLocalStructuredSessionPresentation: () => null,
      retireStructuredAgentSessionTabFromSnapshot: vi.fn(),
      removeCapturedStructuredSessionSavedTabs: vi.fn(),
      publishStructuredAgentSessionTab: async ({ sessionId }: { sessionId: string }) => {
        await r.host.setSessionTabVisibility(sessionId, true)
      },
      getExistingOrchestrationDb: () => orchestration,
      getOrchestrationDb: () => orchestration,
      listAutomations: () => automations,
      listAutomationRuns: () => [],
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({
        linkForSession: () => undefined
      }),
      savedTabsForWorktree: (id: string) =>
        id === folderWorkspaceKey(HOME_FOLDER_ID) ? pinnedTabs : [],
      botItems: {
        itemWrites,
        join: linkJoin,
        existingStore: async () => asStub<BotItemsRemote>(remote)
      }
    })
    const reader = () => readAgentSessionRecordStore()!
    const place = () => sessionTabPlaceCheck(reader())(TASK_CHAT)
    const addItem = (
      status: 'open' | 'done' | 'canceled',
      options: { chatId?: string; links?: { kind: 'dispatch'; ref: string }[] } = {}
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

  it.each(['done', 'canceled'] as const)(
    'closes a visible unpinned side chat when its item is %s, keeps its history, and reopens it',
    async (status) => {
      const { rig: r, bot, runtime, place, addItem, store } = await setup()
      const sent = await r.workingSend()
      await r.settleAccepted(sent, 'Worked on it')
      const before = readAgentSessionRecordStore()!.getRecord(TASK_CHAT)!
      const uid = addItem(status)
      expect(place()).toBe('tab')

      expect(
        await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [uid] })
      ).toBe(true)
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

      await showBotSessionTab(runtime, bot, TASK_CHAT)
      expect(place()).toBe('tab')
      expect(readAgentSessionRecordStore()!.getRecord(TASK_CHAT)?.sessionId).toBe(TASK_CHAT)
      expect(store.get(uid)?.status).toBe(status === 'done' ? 'done' : 'canceled')
    }
  )

  it('keeps a pinned side chat open', async () => {
    const { bot, runtime, place, addItem, setPinned } = await setup()
    const uid = addItem('done')
    setPinned(true)
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [uid] })
    ).toBe(false)
    expect(place()).toBe('tab')
  })

  it('detects a pinned chat from the host snapshot too', () => {
    const bot = makeBot(HOME)
    const runtime = {
      mobileSessionTabsByWorktree: {
        get: (id: string) =>
          id === folderWorkspaceKey(HOME_FOLDER_ID)
            ? {
                tabs: [{ type: 'agent-session', sessionId: TASK_CHAT, isPinned: true }]
              }
            : undefined
      }
    }
    expect(
      isPinnedBotChatTab(asStub<Parameters<typeof isPinnedBotChatTab>[0]>(runtime), bot, [
        TASK_CHAT
      ])
    ).toBe(true)
    expect(
      isPinnedBotChatTab(asStub<Parameters<typeof isPinnedBotChatTab>[0]>({}), bot, [TASK_CHAT])
    ).toBe(false)
  })

  it('keeps the chat open while another item in it is open', async () => {
    const { bot, runtime, place, addItem } = await setup()
    const uid = addItem('done')
    addOpenItem(items!, bot.id, TASK_CHAT)
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [uid] })
    ).toBe(false)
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
    const workerItem = addItem('done', { links: [{ kind: 'dispatch', ref: dispatch.id }] })
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [workerItem] })
    ).toBe(false)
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
    const item = addItem('done')
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [item] })
    ).toBe(false)
    expect(place()).toBe('tab')

    // Once the Run's worker settles, the chat closes.
    db.db.prepare("UPDATE dispatch_contexts SET status = 'completed' WHERE run_id = ?").run(run.id)
    db.db.prepare("UPDATE tasks SET status = 'completed' WHERE run_id = ?").run(run.id)
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [item] })
    ).toBe(true)
    expect(place()).toBe('closed')
  })

  it('keeps the chat open while its turn is busy', async () => {
    const { rig: r, bot, runtime, place, addItem } = await setup()
    const uid = addItem('done')
    await r.workingSend()
    expect(
      await closeBotItemChatOnItemClosed(runtime, bot.id, TASK_CHAT, { itemUids: [uid] })
    ).toBe(false)
    expect(place()).toBe('tab')
  })
})
