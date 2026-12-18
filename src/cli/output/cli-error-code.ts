import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'

export function cliErrorCode(error: unknown): string | undefined {
  if (error instanceof RuntimeRpcFailureError) {
    return error.response.error.code
  }
  return error instanceof RuntimeClientError ? error.code : undefined
}
