// Worker-thread entry: runs the orchestration database's persistent schema setup off main.
import { parentPort, workerData } from 'node:worker_threads'
import { installWorkerSendLedger } from '../../../../worker-threads/worker-send-ledger'
import { initializeOrchestrationDatabaseFile } from '../orchestration-db-persistent-schema'
import { errorMessage } from '../../../../../shared/errors/error-message'

installWorkerSendLedger('orca-orchestration-db-init')

type InitWorkerData = {
  filename?: unknown
  cancel?: unknown
}

const data: InitWorkerData = typeof workerData === 'object' && workerData !== null ? workerData : {}
if (typeof data.filename !== 'string' || !(data.cancel instanceof SharedArrayBuffer)) {
  throw new Error('orchestration database init worker requires filename and cancel buffer')
}
const cancel = new Int32Array(data.cancel)
try {
  parentPort?.postMessage(
    initializeOrchestrationDatabaseFile(data.filename, {
      shouldContinue: () => Atomics.load(cancel, 0) === 0
    })
  )
} catch (error) {
  parentPort?.postMessage({
    status: 'failed',
    error: errorMessage(error)
  })
}
