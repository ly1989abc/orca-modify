import type { RuntimeClient } from '../runtime/client'

type SshTargetSummary = { id: string; label: string }

const sshTargets = () => import('./host-selector-alternatives.js')

const newLocalClient = async (): Promise<RuntimeClient> =>
  new (await import('../runtime/client.js')).RuntimeClient(undefined, undefined, null, null)

export async function listLocalSshTargets(): Promise<SshTargetSummary[]> {
  return (await sshTargets()).listSshTargets(await newLocalClient())
}

export async function verifyLocalSshTargets(): Promise<SshTargetSummary[]> {
  return (
    await (await sshTargets()).fetchSshTargetSummaries<SshTargetSummary>(await newLocalClient())
  ).targets
}
