// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import type { Project } from '../../../../../shared/project/project-types'
import { useAppStore } from '@/store'
import { BotProjectBindingGroup } from './BotProjectBindingGroup'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
const projects = [
  {
    id: 'p-alpha',
    displayName: 'Alpha',
    badgeColor: '#111111',
    sourceRepoIds: [],
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'p-beta',
    displayName: 'Beta',
    badgeColor: '#222222',
    sourceRepoIds: [],
    createdAt: 2,
    updatedAt: 2
  }
] satisfies Project[] as Project[]

const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the group reads only memoryRole, hostProjects, projectId, workspace and their grants.
function botWith(memoryRole: Bot['memoryRole'], hostProjects?: string[]): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies the fields the code under test reads.
  return { id: 'b1', hostId: 'local', name: 'Ada', memoryRole, hostProjects } as Bot
}

function show(bot: Bot): Update {
  const update = vi.fn(async () => null)
  useAppStore.setState({ projects, repos: [] })
  render(<BotProjectBindingGroup bot={bot} update={update} />)
  return update
}

describe('Bot settings › Project host', () => {
  it('ticks projects into hostProjects and unticks the last one back to none', async () => {
    const update = show(botWith('lead', ['p-alpha']))
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[1].getAttribute('data-state')).toBe('unchecked')

    await act(async () => {
      fireEvent.click(checkboxes[1])
    })
    expect(update).toHaveBeenCalledWith({ hostProjects: ['p-alpha', 'p-beta'] })

    await act(async () => {
      fireEvent.click(checkboxes[0])
    })
    // The host clears the record on an empty list, so [] unleads every project.
    expect(update).toHaveBeenCalledWith({ hostProjects: [] })
    // The row no longer sends people to the CLI to pick projects.
    expect(screen.queryByText(/orca bot set/)).toBeNull()
  })

  it('starts a lead with no saved projects on an empty list', async () => {
    const update = show(botWith('lead'))
    expect(
      screen.getAllByRole('checkbox').every((box) => box.getAttribute('data-state') !== 'checked')
    ).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getAllByRole('checkbox')[1])
    })
    expect(update).toHaveBeenCalledWith({ hostProjects: ['p-beta'] })
  })

  it('disables every pick for a global host, which already hosts all projects', async () => {
    const update = show(botWith('root', ['p-alpha']))
    expect(screen.getByText(/全局主持人天然负责所有项目/)).toBeTruthy()
    for (const box of screen.getAllByRole('checkbox')) {
      expect(box.getAttribute('disabled')).not.toBeNull()
      await act(async () => {
        fireEvent.click(box)
      })
    }
    // The project-host switch reads as on and locked; only the global-host switch stays free.
    const switches = screen.getAllByRole('switch')
    expect(switches).toHaveLength(2)
    expect(switches[0].getAttribute('disabled')).toBeNull()
    expect(switches[1].getAttribute('disabled')).not.toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('shows no project picks for a worker', () => {
    show(botWith('worker'))
    expect(screen.queryAllByRole('checkbox')).toEqual([])
  })
})
