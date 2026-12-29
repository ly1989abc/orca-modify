import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DELETED_BOT_HOMES_FILE,
  deletedBotHomesFile,
  readDeletedBotHomes,
  rememberDeletedBotHome,
  rememberDeletedBotHomeOnDelete
} from './deleted-bot-home-tracking'

function withTempRoot(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'orca-deleted-bot-homes-'))
  try {
    run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('deleted bot home tracking', () => {
  it('remembers, dedupes by workspace id and keeps the newest 64 entries', () => {
    withTempRoot((root) => {
      rememberDeletedBotHome(root, { folderWorkspaceId: 'fw-1', folderPath: join(root, 'one') })
      rememberDeletedBotHome(root, { folderWorkspaceId: 'fw-2', folderPath: join(root, 'two') })
      rememberDeletedBotHome(root, {
        folderWorkspaceId: 'fw-1',
        folderPath: join(root, 'one-v2')
      })
      expect(readDeletedBotHomes(root)).toEqual([
        { folderWorkspaceId: 'fw-2', folderPath: join(root, 'two') },
        { folderWorkspaceId: 'fw-1', folderPath: join(root, 'one-v2') }
      ])
      expect(deletedBotHomesFile(root)).toBe(join(root, DELETED_BOT_HOMES_FILE))
      expect(JSON.parse(readFileSync(deletedBotHomesFile(root), 'utf8')).botHomes).toHaveLength(2)

      for (let index = 0; index < 70; index += 1) {
        rememberDeletedBotHome(root, {
          folderWorkspaceId: `fw-${index}`,
          folderPath: join(root, `home-${index}`)
        })
      }
      const capped = readDeletedBotHomes(root)
      expect(capped).toHaveLength(64)
      expect(capped[0].folderWorkspaceId).toBe('fw-6')
      expect(capped.at(-1)?.folderWorkspaceId).toBe('fw-69')
    })
  })

  it('tolerates malformed files and reads the legacy array shape', () => {
    withTempRoot((root) => {
      writeFileSync(deletedBotHomesFile(root), '{not json')
      expect(readDeletedBotHomes(root)).toEqual([])

      writeFileSync(
        deletedBotHomesFile(root),
        JSON.stringify([
          { folderWorkspaceId: 'fw-a', folderPath: '/tmp/a' },
          { folderPath: 1 },
          null
        ])
      )
      expect(readDeletedBotHomes(root)).toEqual([
        { folderWorkspaceId: 'fw-a', folderPath: '/tmp/a' }
      ])
    })
  })

  it('never blocks the delete when the tracking write fails', () => {
    withTempRoot((root) => {
      const blocker = join(root, 'not-a-directory')
      writeFileSync(blocker, '')
      expect(() =>
        rememberDeletedBotHomeOnDelete(blocker, 'fw-x', join(root, 'home'))
      ).not.toThrow()
    })
  })
})
