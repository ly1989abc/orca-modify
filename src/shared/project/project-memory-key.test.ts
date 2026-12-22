import { describe, expect, it } from 'vitest'
import { isSafeMemoryFileName, isSafeMemoryKey, memoryKeyOfProject } from './project-memory-key'

describe('memoryKeyOfProject：git remote 身份归一', () => {
  it('https 带认证、大写 host、.git 尾、尾斜杠：去协议认证、host 小写、去尾', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        gitRemoteIdentity: {
          canonicalKey: 'GitHub.com/Org/Repo.git/',
          remoteName: 'origin',
          remoteUrl: 'https://user:token@GitHub.com/Org/Repo.git/'
        }
      })
    ).toBe('git:github.com/Org/Repo')
  })

  it('ssh scp 形式 git@Host:path 与 https 统一成 host/path', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        gitRemoteIdentity: {
          canonicalKey: 'Host/path',
          remoteName: 'origin',
          remoteUrl: 'git@GitHub.com:Org/Repo.git'
        }
      })
    ).toBe('git:github.com/Org/Repo')
  })

  it('带端口的 https 去端口；路径大小写保留', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        gitRemoteIdentity: {
          canonicalKey: 'gitlab.example.com:8443/Group/Repo.git',
          remoteName: 'origin',
          remoteUrl: 'https://gitlab.example.com:8443/Group/Repo.git'
        }
      })
    ).toBe('git:gitlab.example.com/Group/Repo')
  })

  it('项目自身无 identity 时取项目 repos 里第一个有 remote 的', () => {
    expect(
      memoryKeyOfProject({ id: 'p1', sourceRepoIds: ['r1', 'r2'] }, [
        { id: 'r1' },
        {
          id: 'r2',
          gitRemoteIdentity: {
            canonicalKey: 'github.com/Org/Repo',
            remoteName: 'origin',
            remoteUrl: 'https://github.com/Org/Repo.git'
          }
        }
      ])
    ).toBe('git:github.com/Org/Repo')
  })

  it('remoteUrl 缺失时用 canonicalKey 归一', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        gitRemoteIdentity: {
          canonicalKey: 'GitHub.com/Org/Repo',
          remoteName: 'origin',
          remoteUrl: ''
        }
      })
    ).toBe('git:github.com/Org/Repo')
  })

  it('本地路径 remote（file://、盘符）与无法归一的 remote 算无 remote', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        gitRemoteIdentity: {
          canonicalKey: 'D:/work/repo',
          remoteName: 'origin',
          remoteUrl: 'D:/work/repo'
        }
      })
    ).toBe('local:p1')
  })

  it('无任何 remote：local:<projectId>', () => {
    expect(memoryKeyOfProject({ id: 'p1', sourceRepoIds: ['r1'] }, [{ id: 'r1' }])).toBe('local:p1')
    expect(memoryKeyOfProject({ id: 'p1', sourceRepoIds: [] })).toBe('local:p1')
  })

  it('手工 memoryKey 优先，归一为 manual:<value>', () => {
    expect(
      memoryKeyOfProject({
        id: 'p1',
        sourceRepoIds: [],
        config: { memoryKey: 'team-shared' },
        gitRemoteIdentity: {
          canonicalKey: 'github.com/Org/Repo',
          remoteName: 'origin',
          remoteUrl: 'https://github.com/Org/Repo.git'
        }
      })
    ).toBe('manual:team-shared')
  })

  it('手工 memoryKey 含路径或非法字符：忽略它，回退 git 归一', () => {
    for (const memoryKey of ['../escape', 'a/b', 'a b', '.', '..']) {
      expect(
        memoryKeyOfProject({
          id: 'p1',
          sourceRepoIds: [],
          config: { memoryKey },
          gitRemoteIdentity: {
            canonicalKey: 'github.com/Org/Repo',
            remoteName: 'origin',
            remoteUrl: 'https://github.com/Org/Repo.git'
          }
        })
      ).toBe('git:github.com/Org/Repo')
    }
  })
})

describe('isSafeMemoryKey：键的穿越防护', () => {
  it('接受 git/manual/local 三种前缀的合法键', () => {
    expect(isSafeMemoryKey('git:github.com/Org/Repo')).toBe(true)
    expect(isSafeMemoryKey('manual:team-shared')).toBe(true)
    expect(isSafeMemoryKey('local:p-1.2_x')).toBe(true)
  })

  it('拒绝无前缀、越权段、反斜杠与空白', () => {
    expect(isSafeMemoryKey('github.com/Org/Repo')).toBe(false)
    expect(isSafeMemoryKey('git:..')).toBe(false)
    expect(isSafeMemoryKey('git:github.com/../etc')).toBe(false)
    expect(isSafeMemoryKey('git:github.com/Org/..')).toBe(false)
    expect(isSafeMemoryKey('git:github.com/O rg')).toBe(false)
    expect(isSafeMemoryKey('git:github.com\\Org')).toBe(false)
    expect(isSafeMemoryKey('manual:')).toBe(false)
    expect(isSafeMemoryKey('local:p 1')).toBe(false)
  })
})

describe('isSafeMemoryFileName：文件名的穿越防护', () => {
  it('接受 bot-topic 文件名', () => {
    expect(isSafeMemoryFileName('Reviewer-build.md')).toBe(true)
    expect(isSafeMemoryFileName('MEMORY.md')).toBe(true)
    expect(isSafeMemoryFileName('a_b.1-x')).toBe(true)
  })

  it('拒绝路径、非法字符与点目录', () => {
    expect(isSafeMemoryFileName('../MEMORY.md')).toBe(false)
    expect(isSafeMemoryFileName('a/b.md')).toBe(false)
    expect(isSafeMemoryFileName('a\\b.md')).toBe(false)
    expect(isSafeMemoryFileName('..')).toBe(false)
    expect(isSafeMemoryFileName('.')).toBe(false)
    expect(isSafeMemoryFileName('a b.md')).toBe(false)
    expect(isSafeMemoryFileName('')).toBe(false)
  })
})
