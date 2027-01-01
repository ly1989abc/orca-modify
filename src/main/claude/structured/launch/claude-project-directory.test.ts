import { expect, it } from 'vitest'
import {
  CLAUDE_PROJECT_DIR_NAME_ENV,
  claudeProjectDirectoryEnvPatch,
  claudeProjectDirectoryName
} from './claude-project-directory'

it('names a project bucket the way Claude Code encodes its project path', () => {
  expect(claudeProjectDirectoryName('E:\\works\\orca-modify')).toBe('E--works-orca-modify')
  expect(claudeProjectDirectoryName('E:/works/orca-modify/')).toBe('E--works-orca-modify')
})

it('skips a project directory whose bucket name Claude Code would reject', () => {
  expect(claudeProjectDirectoryName(undefined)).toBeUndefined()
  expect(claudeProjectDirectoryName('   ')).toBeUndefined()
  expect(claudeProjectDirectoryName(`/${'a'.repeat(64)}`)).toBeUndefined()
})

it('patches only the project directory name env var', () => {
  expect(claudeProjectDirectoryEnvPatch('E:\\works\\orca-modify')).toEqual({
    [CLAUDE_PROJECT_DIR_NAME_ENV]: 'E--works-orca-modify'
  })
  expect(claudeProjectDirectoryEnvPatch(undefined)).toEqual({})
})
