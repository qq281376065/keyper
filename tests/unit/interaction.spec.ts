import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSession, globalActions, globalState } from '@/store/global'
import { captureDraft, confirmDiscard, readDraft, writeDraft } from '@/store/valueDrafts'
import { createSession } from '@/store/session'
import { dataRowHeight } from '@/utils/density'

const redis = vi.hoisted(() => ({
  scan: vi.fn(), value: vi.fn(), databases: vi.fn(), info: vi.fn(), lookupKey: vi.fn(), searchCancel: vi.fn(),
}))
vi.mock('@/api', () => ({ api: { redis }, isElectron: false }))

describe('数据密度', () => {
  it('紧凑、标准和宽松使用一致的虚拟占位和行高', () => {
    expect([dataRowHeight('compact'), dataRowHeight('standard'), dataRowHeight('cozy')]).toEqual([30, 36, 44])
  })
})

describe('全局消息', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    globalActions.clearToast()
    vi.useRealTimers()
  })

  it('只合并连续同类同文消息，从最后一次重新计时', () => {
    globalActions.notify('ok', 'A')
    vi.advanceTimersByTime(5000)
    globalActions.notify('ok', 'A')
    vi.advanceTimersByTime(1500)
    expect(globalState.toast).toMatchObject({ kind: 'ok', text: 'A', count: 2 })
    globalActions.notify('err', 'A')
    expect(globalState.toast?.count).toBeUndefined()
    globalActions.notify('err', 'B')
    expect(globalState.toast?.count).toBeUndefined()
    vi.advanceTimersByTime(6500)
    expect(globalState.toast).toBeNull()
  })

  it('悬停和键盘焦点独立暂停，全部移出后只恢复剩余时间', () => {
    globalActions.notify('err', 'A')
    vi.advanceTimersByTime(5000)
    globalActions.holdToast('pointer', true)
    globalActions.holdToast('focus', true)
    globalActions.holdToast('pointer', false)
    vi.advanceTimersByTime(8000)
    expect(globalState.toast?.text).toBe('A')
    globalActions.holdToast('focus', false)
    vi.advanceTimersByTime(1499)
    expect(globalState.toast?.text).toBe('A')
    vi.advanceTimersByTime(1)
    expect(globalState.toast).toBeNull()
  })

  it('暂停时收到新消息仍可阅读，手动关闭后下条消息正常消失', () => {
    globalActions.notify('err', 'A')
    globalActions.holdToast('pointer', true)
    globalActions.notify('err', 'B')
    vi.advanceTimersByTime(9000)
    expect(globalState.toast?.text).toBe('B')
    globalActions.clearToast()
    globalActions.notify('ok', 'C')
    vi.advanceTimersByTime(6000)
    expect(globalState.toast).toBeNull()
  })
})

describe('切库与读取状态', () => {
  function openSession() {
    return createSession('local', null, {
      engine: 'redis', initialDb: 0, notify: vi.fn(), failure: vi.fn(),
      askConfirm: async () => true, bindSearchProgress: vi.fn(),
    })
  }

  it('旧库的扫描和读取错误晚到时保留空库状态', async () => {
    const session = openSession()
    let finishScan!: () => void
    let finishValue!: () => void
    redis.scan.mockImplementationOnce(() => new Promise(resolve => {
      finishScan = () => resolve({ ok: true, data: { keys: [{ key: 'old', type: 'hash' }], cursor: '0' } })
    })).mockResolvedValueOnce({ ok: true, data: { keys: [], cursor: '0' } })
    redis.value.mockImplementationOnce(() => new Promise(resolve => {
      finishValue = () => resolve({ ok: false, error: 'old' })
    }))
    const pending = [session.loadKeys(), session.selectKey('old')]
    await session.switchDb(1)
    finishScan()
    finishValue()
    await Promise.all(pending)
    expect(session.state).toMatchObject({
      activeDb: 1, keys: [], selectedKey: null, valueReadError: null,
      loadingKeys: false, loadingValue: false, keysReadError: null,
    })
    session.dispose()
  })

  it('读取失败后重试，明确区分过期与失败', async () => {
    const session = openSession()
    redis.value.mockResolvedValueOnce({ ok: false, error: 'timeout' })
      .mockResolvedValueOnce({ ok: true, data: { key: 'k', type: 'none', ttl: -2, value: null } })
    await session.selectKey('k')
    expect(session.state.valueReadError).toEqual({ key: 'k', message: 'timeout' })
    await session.selectKey('k')
    expect(session.state.valueReadError).toBeNull()
    expect(session.state.selectedValue?.type).toBe('none')
    session.dispose()
  })
})

it('打开、刷新和重开 Memcached 连接不会发出 Redis 请求', async () => {
  const id = 'p2-mc'
  const other = 'p2-other'
  const previous = globalState.connections
  globalState.connections = [id, other].map(name => ({
    id: name, name, engine: 'memcached', host: 'localhost', port: 11211, status: 'connected',
  }))
  vi.clearAllMocks()
  try {
    globalActions.selectConnection(id)
    const session = getSession(id)!
    expect(session.state.activeDb).toBe(0)
    session.markSelected('sample')
    session.markSelected('detail')
    session.markSelected('sample')
    globalActions.selectConnection(other)
    await globalActions.activateAndRefresh(id)
    expect(session.state.mcRefreshSeq).toBe(1)
    expect(getSession(other)?.state.mcRefreshSeq).toBe(0)
    globalState.connections[0].status = 'disconnected'
    await globalActions.closeTab(id)
    globalState.connections[0].status = 'connected'
    globalActions.selectConnection(id)
    expect(getSession(id)?.state.selectedKey).toBe('sample')
    expect(getSession(id)?.state.openKeyTabs).toEqual(['sample', 'detail'])
    expect(getSession(other)?.state.openKeyTabs).toEqual([])
    for (const request of Object.values(redis)) expect(request).not.toHaveBeenCalled()
  } finally {
    for (const item of globalState.connections) {
      item.status = 'disconnected'
      await globalActions.closeTab(item.id)
    }
    globalState.connections = previous
  }
})

it('放弃同名连接的同库同名键时逐项展示身份，旧保存不清理新草稿', async () => {
  const previous = globalState.connections
  const targets = ['draft-a', 'draft-b'].map(id => ({ id, db: 2, key: 'order' }))
  globalState.connections = targets.map(({ id }, i) => ({
    id, name: 'cluster', engine: 'redis', db: 2, host: 'host-' + i, port: 6379, status: 'connected',
    environment: i ? 'testing' : 'production',
  }))
  try {
    for (const target of targets) writeDraft(target, { original: '', initial: '', text: 'edited' })
    const finish = captureDraft(targets[0]!)
    const pending = confirmDiscard(globalActions.askConfirm, { ids: targets.map(t => t.id) })
    const request = globalState.confirm!
    expect(request.preview).toMatchObject({ items: targets.map((_, i) => ({
      name: 'order', detail: expect.stringMatching(new RegExp('cluster · Redis · .+ · host-' + i + ':6379 · DB 2')),
    })) })
    await globalActions.resolveConfirm(false, request.requestId)
    expect(await pending).toBe(false)
    writeDraft(targets[0]!, { original: '', initial: '', text: 'new draft' })
    expect(finish()).toBe(false)
    expect(readDraft(targets[0]!)?.text).toBe('new draft')
  } finally {
    if (globalState.confirm) await globalActions.resolveConfirm(false, globalState.confirm.requestId)
    for (const target of targets) writeDraft(target, null)
    globalState.connections = previous
  }
})
