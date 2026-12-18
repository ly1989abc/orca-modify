import type { HandlerGroup } from '../dispatch/handler-group-manifest'

/** Orchestration groups load per command family so a bot's `inbox`/`check` skips the send and worker graphs. */
export const ORCHESTRATION_HANDLER_GROUPS: readonly HandlerGroup[] = [
  {
    name: 'orchestration-runs',
    keys: [
      'orchestration run-create',
      'orchestration run-use',
      'orchestration run-current',
      'orchestration run-list',
      'orchestration run-show'
    ],
    load: async () =>
      (await import('../orchestration/runs/run-handlers.js')).ORCHESTRATION_RUN_HANDLERS
  },
  {
    name: 'orchestration-send',
    keys: ['orchestration send'],
    load: async () =>
      (await import('../orchestration/messages/message-send-handler.js')).ORCHESTRATION_SEND_HANDLER
  },
  {
    name: 'orchestration-check',
    keys: ['orchestration check'],
    load: async () =>
      (await import('../orchestration/messages/message-check-handler.js'))
        .ORCHESTRATION_CHECK_HANDLER
  },
  {
    name: 'orchestration-inbox',
    keys: ['orchestration reply', 'orchestration inbox'],
    load: async () =>
      (await import('../orchestration/messages/message-inbox-handlers.js'))
        .ORCHESTRATION_INBOX_HANDLERS
  },
  {
    name: 'orchestration-tasks',
    keys: ['orchestration task-create', 'orchestration task-list', 'orchestration task-update'],
    load: async () =>
      (await import('../orchestration/tasks/task-handlers.js')).ORCHESTRATION_TASK_HANDLERS
  },
  {
    name: 'orchestration-worker-launch',
    keys: ['orchestration worker-start'],
    load: async () =>
      (await import('../orchestration/workers/worker-launch-handler.js'))
        .ORCHESTRATION_WORKER_LAUNCH_HANDLER
  },
  {
    name: 'orchestration-worker-observation',
    keys: ['orchestration worker-show', 'orchestration worker-read'],
    load: async () =>
      (await import('../orchestration/workers/worker-observation-handlers.js'))
        .ORCHESTRATION_WORKER_OBSERVATION_HANDLERS
  },
  {
    name: 'orchestration-worker-terminal',
    keys: [
      'orchestration worker-stop',
      'orchestration approve',
      'orchestration deny',
      'orchestration worker-abandon',
      'orchestration worker-release',
      'orchestration worker-keep-open',
      'orchestration worker-retain',
      'orchestration worker-list'
    ],
    load: async () =>
      (await import('../orchestration/workers/worker-terminal-handlers.js'))
        .ORCHESTRATION_WORKER_TERMINAL_HANDLERS
  },
  {
    name: 'orchestration-dispatch',
    keys: ['orchestration dispatch', 'orchestration dispatch-show', 'orchestration brief'],
    load: async () => {
      const handlers = await import('../orchestration/dispatches/dispatch-handlers.js')
      return {
        ...handlers.ORCHESTRATION_DISPATCH_HANDLER,
        ...handlers.ORCHESTRATION_DISPATCH_INSPECTION_HANDLERS
      }
    }
  },
  {
    name: 'orchestration-question',
    keys: ['orchestration ask'],
    load: async () =>
      (await import('../orchestration/messages/question-handler.js')).ORCHESTRATION_QUESTION_HANDLER
  },
  {
    name: 'orchestration-request-show',
    keys: ['orchestration request-show'],
    load: async () =>
      (await import('../orchestration/recovery/mutation-request-show-handler.js'))
        .ORCHESTRATION_REQUEST_SHOW_HANDLER
  },
  {
    name: 'orchestration-gates',
    keys: ['orchestration gate-create', 'orchestration gate-resolve', 'orchestration gate-list'],
    load: async () =>
      (await import('../orchestration/gates/gate-handlers.js')).ORCHESTRATION_GATE_HANDLERS
  },
  {
    name: 'orchestration-reset',
    keys: ['orchestration reset'],
    load: async () =>
      (await import('../orchestration/runs/reset-handler.js')).ORCHESTRATION_RESET_HANDLER
  }
]
