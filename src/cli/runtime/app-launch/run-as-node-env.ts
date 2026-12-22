import { ELECTRON_NO_SANDBOX_REQUEST_ENV } from '../../../shared/app-lifecycle/launch/electron-no-sandbox-request'
import { SERVE_SUPERVISOR_APP_ROOT_ENV } from '../serve/supervision/serve-supervisor-relocation'

/** Drops launch-only switches so nested terminals and agent children start as plain processes. */
export function stripElectronRunAsNode(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...env }
  delete next.ELECTRON_RUN_AS_NODE
  delete next.BUN_BE_BUN
  // The switch applies only to app launch; terminals must not inherit the request.
  delete next[ELECTRON_NO_SANDBOX_REQUEST_ENV]
  // Only the relocated supervisor may override its app root.
  delete next[SERVE_SUPERVISOR_APP_ROOT_ENV]
  return next
}
