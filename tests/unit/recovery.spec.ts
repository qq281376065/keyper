import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { globalActions as actions, globalState, getSession } from '@/store/global'
import { readerPages } from '@/utils/reader'
import { toConfig } from '@/utils/engine'

const { connection, redis } = vi.hoisted(() => ({
  connection: { connect: vi.fn(), disconnect: vi.fn(), onStatusChange: vi.fn(), list: vi.fn(), save: vi.fn() },
  redis: {
    databases: vi.fn(), info: vi.fn(), scan: vi.fn(), lookupKey: vi.fn(), value: vi.fn(),
    refreshKeys: vi.fn(), onSearchProgress: vi.fn(), searchCancel: vi.fn(),
  },
}))
vi.mock('@/api', () => ({ api: { connection, redis }, isElectron: true }))

const status = connection.onStatusChange.mock.calls[0]![0]
const defaults = {
  name: 'cache', host: 'localhost', port: 6379, db: 0, engine: 'redis',
  environment: 'production', readOnlyProtected: true,
} as const
let serial = 0
let id: string
let config: typeof defaults & { id: string }
beforeEach(() => {
  // 会话快照按连接 ID 保留，每条用例使用单独身份，避免继承上一条的页签。
  id = 'test-recovery-' + ++serial
  config = { ...defaults, id }
  const connected = { ok: true, data: { ...config, status: 'connected' } }
  globalState.connections = [{ ...config, status: 'disconnected' }]
  connection.connect.mockResolvedValue(connected)
  redis.databases.mockResolvedValue({ ok: true, data: [{ db: 0 }, { db: 2 }] })
  redis.info.mockResolvedValue({ ok: true, data: {} })
  redis.scan.mockResolvedValue({ ok: true, data: { keys: [], cursor: '0' } })
  redis.lookupKey.mockResolvedValue({ ok: true, data: { key: 'item' } })
  redis.value.mockImplementation(async (_, key) => ({ ok: true, data: { key, type: 'string', value: 'ok' } }))
  redis.refreshKeys.mockResolvedValue({ ok: true, data: { keys: [{ key: 'item' }], cursor: '0' } })
})
afterEach(() => {
  status({ id, status: 'disconnected' })
  actions.clearToast()
  globalState.connections = []
  vi.clearAllMocks()
})

it('断线后重试失败保留错误，成功后只读恢复库、筛选与键', async () => {
  await actions.connect(config)
  const session = getSession(id)!
  await session.switchDb(2)
  session.state.keyFilter = 'item'
  session.state.keyFilterExact = true
  session.state.pattern = 'it*'
  await session.selectKey('first')
  await session.selectKey('detail')
  await session.selectKey('item')
  redis.value.mockClear()
  status({ id, status: 'error', message: 'lost' })
  expect(getSession(id)).toBeNull()
  expect(toConfig(globalState.connections[0]!)).toMatchObject(config)
  connection.connect.mockRejectedValueOnce(new Error('offline'))
  expect(await actions.connect(config)).toBe(false)
  expect(globalState.connections[0]).toMatchObject({ status: 'error', message: 'offline' })
  expect(await actions.connect(config)).toBe(true)
  await vi.waitFor(() => expect(getSession(id)?.state.selectedValue?.key).toBe('item'))
  expect(getSession(id)?.state).toMatchObject({ activeDb: 2, keyFilter: 'item', keyFilterExact: true, pattern: 'it*' })
  expect(redis.lookupKey).toHaveBeenCalledWith(id, 'item', 2)
  expect(getSession(id)?.state.openKeyTabs).toEqual(['first', 'detail', 'item'])
  expect(redis.value).toHaveBeenCalledTimes(1)
  const restored = getSession(id)!
  restored.state.openKeyTabs = ['first', 'item']
  restored.markSelected(null)
  status({ id, status: 'disconnected' })
  await actions.connect(config)
  await vi.waitFor(() => expect(getSession(id)?.state.loadingKeys).toBe(false))
  expect(getSession(id)?.state).toMatchObject({ openKeyTabs: ['first', 'item'], selectedKey: null })
  expect(redis.value).toHaveBeenCalledTimes(1)
  await getSession(id)!.switchDb(0)
  expect(getSession(id)?.state.openKeyTabs).toEqual([])
})

it('恢复时保留新选中的键，并发请求只连接一次，自动恢复不切换页签', async () => {
  let finish!: () => void
  redis.scan.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: true, data: { keys: [], cursor: '0' } })
  }))
  await Promise.all([actions.connect(config), actions.connect(config)])
  expect(connection.connect).toHaveBeenCalledOnce()
  const session = getSession(id)!
  await session.selectKey('new')
  finish()
  await vi.waitFor(() => expect(session.state.loadingKeys).toBe(false))
  expect(session.state.selectedKey).toBe('new')
  globalState.activeTabId = null
  globalState.activeId = null
  status({ id, status: 'connecting' })
  status({ id, status: 'connected' })
  await vi.waitFor(() => expect(redis.value).toHaveBeenCalledTimes(2))
  expect(globalState.activeTabId).toBeNull()
})

it('重连校验期间关闭旧页签或者切换到概览，迟到的结果不能再次打开它', async () => {
  await actions.connect(config)
  const old = getSession(id)!
  await old.selectKey('first')
  await old.selectKey('old')
  status({ id, status: 'error', message: 'lost' })
  redis.value.mockClear()
  let finish!: () => void
  redis.lookupKey.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: true, data: { key: 'old' } })
  }))
  await actions.connect(config)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  const restored = getSession(id)!
  expect(restored.state.openKeyTabs).toEqual(['first', 'old'])
  restored.state.openKeyTabs = ['first']
  restored.markSelected(null)
  finish()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(redis.value).not.toHaveBeenCalled()
  expect(restored.state).toMatchObject({ selectedKey: null, openKeyTabs: ['first'] })
})

it('重连到更少库的实例时不读取 db0 的同名键', async () => {
  await actions.connect(config)
  const session = getSession(id)!
  await session.switchDb(2)
  await session.selectKey('item')
  status({ id, status: 'error', message: 'offline' })
  redis.value.mockClear()
  redis.databases.mockResolvedValue({ ok: true, data: [{ db: 0 }] })
  await actions.connect(config)
  await vi.waitFor(() => expect(getSession(id)?.state.activeDb).toBe(0))
  expect(getSession(id)?.state.openKeyTabs).toEqual([])
  expect(redis.value).not.toHaveBeenCalled()
})

it('大文本按页读取时不丢字符、拆分换行或截断 emoji', () => {
  const text = '字'.repeat(32767) + '😀' + 'x'.repeat(32765) + '\r\n' + 'z'.repeat(90000)
  const starts = readerPages(text)
  const pages = starts.map((start, i) => text.slice(start, starts[i + 1]))
  expect(pages.join('')).toBe(text)
  for (const page of pages) {
    expect(page.length).toBeLessThanOrEqual(32768)
    expect(page).not.toMatch(/[\uD800-\uDBFF\r]$/)
  }
})

it('从错误详情编辑连接配置时不重置其他连接', async () => {
  const other = { ...config, id: 'other', host: '127.0.0.2' }
  globalState.connections = [
    { ...config, status: 'error', message: 'failed' },
    { ...other, status: 'connected', latency: 12 },
  ]
  connection.save.mockResolvedValue({ ok: true })
  connection.list.mockResolvedValue({ ok: true, data: [config, other] })
  expect(await actions.saveConnection(config)).toBe(true)
  expect(globalState.connections[0]?.status).toBe('disconnected')
  expect(globalState.connections[0]?.message).toBeUndefined()
  expect(globalState.connections[1]).toMatchObject({ status: 'connected', latency: 12 })
})

it('关闭后立即重连同一实例时等待旧链路回收，迟到的断开不会关闭新会话', async () => {
  let release!: () => void
  connection.disconnect.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
  await actions.connect(config)
  const old = getSession(id)
  await actions.closeTab(id)
  const pending = actions.connect(config)
  expect(connection.connect).toHaveBeenCalledTimes(1)
  expect(old?.state.activeId).toBeNull()
  status({ id, status: 'disconnected' })
  release()
  expect(await pending).toBe(true)
  expect(getSession(id)).not.toBe(old)
  expect(globalState.connections[0]?.status).toBe('connected')
  expect(connection.disconnect).toHaveBeenCalledTimes(1)
})
