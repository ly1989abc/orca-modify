import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { SessionId } from './structured-agent-session-identifiers'

export const CompactParams = lazyZodSchema(() =>
  z
    .object({
      sessionId: SessionId,
      /** Mark the compaction as Orca's own idle compaction. */
      idle: z.boolean().optional()
    })
    .strict()
)
