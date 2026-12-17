import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  callRuntimeEnvironment: vi.fn(),
  getCanonicalUserDataPath: vi.fn(() => '/user-data')
}))

vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: mocks.getCanonicalUserDataPath
}))

vi.mock('../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: mocks.callRuntimeEnvironment
}))

import { readProjectMemoryIndexFromHost } from './bot-project-memory-remote'

describe('readProjectMemoryIndexFromHost：编排层主副本读取', () => {
  it('memoryHost 为空：不调远端，返回 null（本机即主副本）', async () => {
    expect(await readProjectMemoryIndexFromHost(null, 'local:p-1')).toBeNull()
    expect(await readProjectMemoryIndexFromHost('', 'local:p-1')).toBeNull()
    expect(await readProjectMemoryIndexFromHost(undefined, 'local:p-1')).toBeNull()
    expect(mocks.callRuntimeEnvironment).not.toHaveBeenCalled()
  })

  it('memoryHost 命名已保存 server：向它调 yardMemory.read，返回其内容', async () => {
    mocks.callRuntimeEnvironment.mockResolvedValueOnce({
      ok: true,
      result: { content: '- 主副本的一条\n' }
    })
    await expect(
      readProjectMemoryIndexFromHost('build-server', 'git:github.com/Org/Repo')
    ).resolves.toBe('- 主副本的一条\n')
    expect(mocks.callRuntimeEnvironment).toHaveBeenCalledWith(
      '/user-data',
      'build-server',
      'yardMemory.read',
      { key: 'git:github.com/Org/Repo' },
      5_000
    )
  })

  it('远端还没有索引（content: null）：返回 null', async () => {
    mocks.callRuntimeEnvironment.mockResolvedValueOnce({ ok: true, result: { content: null } })
    await expect(readProjectMemoryIndexFromHost('build-server', 'local:p-1')).resolves.toBeNull()
  })

  it('远端拒绝（响应不 ok）：抛错，由调用方回退本机缓存', async () => {
    mocks.callRuntimeEnvironment.mockResolvedValueOnce({
      ok: false,
      error: { code: 'not_found', message: 'no such method' }
    })
    await expect(readProjectMemoryIndexFromHost('build-server', 'local:p-1')).rejects.toThrow(
      'yardMemory.read on build-server failed: no such method'
    )
  })

  it('远端不可达（调用本身失败）：错误原样传播', async () => {
    mocks.callRuntimeEnvironment.mockRejectedValueOnce(new Error('unreachable'))
    await expect(readProjectMemoryIndexFromHost('build-server', 'local:p-1')).rejects.toThrow(
      'unreachable'
    )
  })
})
