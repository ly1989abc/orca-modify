import { expect, it } from 'vitest'
import { type TracerSink, setActiveSink } from '../observability/tracer'
import { createEventLoopStallSummary, traceStallWindow } from './event-loop-delay-probe'
import type { EventLoopStallWindow } from './event-loop-stall-summary'

it('reports the lowest process RSS in the window and the RSS at the worst gap', () => {
  const MB = 1024 * 1024
  const windows: EventLoopStallWindow[] = []
  const summary = createEventLoopStallSummary(
    0,
    { tickMs: 500, windowMs: 5_000, reportableMaxGapMs: 100 },
    (window) => windows.push(window),
    1_700_000_000_000
  )

  summary.tick(500, 10, 1_700_000_000_500, 200 * MB)
  // Idle working set trimmed by an external cleaner.
  summary.tick(1_000, 12, 1_700_000_001_000, 4 * MB)
  // A later gap faults pages back in; the worst gap still sees the cold process.
  summary.tick(2_500, 15, 1_700_000_002_500, 60 * MB)
  summary.tick(5_000, 16, 1_700_000_005_000, 30 * MB)

  expect(windows).toHaveLength(1)
  expect(windows[0]).toMatchObject({
    maxGapMs: 2_000,
    minRssBytes: 4 * MB,
    rssBytesAtMaxGap: 30 * MB
  })
})

it('omits RSS fields when ticks carry no RSS sample', () => {
  const windows: EventLoopStallWindow[] = []
  const summary = createEventLoopStallSummary(
    0,
    { tickMs: 500, windowMs: 2_000, reportableMaxGapMs: 100 },
    (window) => windows.push(window),
    1_700_000_000_000
  )

  summary.tick(2_500)
  summary.tick(3_000)

  expect(windows).toHaveLength(1)
  expect(windows[0]).not.toHaveProperty('minRssBytes')
  expect(windows[0]).not.toHaveProperty('rssBytesAtMaxGap')
})

it('emits RSS and host memory attributes on eventLoop.stalls spans', () => {
  const MB = 1024 * 1024
  const records: unknown[] = []
  const sink: TracerSink = {
    push: (record) => {
      records.push(record)
    },
    flush: () => {},
    close: () => {}
  }
  setActiveSink(sink)

  const trace = traceStallWindow('main', () => ({
    systemIdleState: 'locked',
    onBatteryPower: true
  }))
  trace({
    windowMs: 60_000,
    maxGapMs: 10_200,
    maxGapCpuMs: 42,
    stallsSeen: 1,
    stalledMsSeen: 10_200,
    cpuMs: 120,
    uncountedMaxGapMs: 0,
    idleTickMaxCpuMs: 0,
    longGapStartedAtMs: 1_000,
    longGapSyncCall: {
      source: 'fs.readFileSync',
      label: '/tmp/orca-profile-index.json',
      startedAtMs: 1_010,
      durationMs: 8_600,
      cpuMs: 12
    },
    minRssBytes: 4 * MB,
    rssBytesAtMaxGap: 8 * MB,
    maxGapWallDriftMs: 3,
    maxGapSleepOverlap: true,
    suspendsSinceLastTick: 1
  })

  expect(records).toHaveLength(1)
  expect(records[0]).toMatchObject({
    name: 'eventLoop.stalls',
    attributes: {
      'eventLoop.process': 'main',
      'eventLoop.maxGapWallDriftMs': 3,
      'eventLoop.maxGapSleepOverlap': true,
      'eventLoop.suspendsSinceLastTick': 1,
      'eventLoop.longGapSyncCall': 'fs.readFileSync: orca-profile-index.json',
      'eventLoop.longGapSyncCallMs': 8_600,
      'eventLoop.longGapSyncCallCpuMs': 12,
      'eventLoop.minRssMB': 4,
      'eventLoop.rssMBAtMaxGap': 8,
      'host.systemIdleState': 'locked',
      'host.onBatteryPower': true
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  const attributes = (records[0] as { attributes: Record<string, unknown> }).attributes
  expect(typeof attributes['host.freeMemMB']).toBe('number')
  expect(Number(attributes['host.freeMemMB'])).toBeGreaterThanOrEqual(0)
})
