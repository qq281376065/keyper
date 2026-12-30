// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeyValue } from '@shared/types'
import { createSession } from '@/store/session'
import { bulkIndex, sortBulkRows } from '@/hooks/useBulkRows'
import { resolveTransferValue } from '@/hooks/valueEditor/transfer'
import { cacheValue } from '@/utils/valueCache'
import { processJson, stringifyToolDocument, DUPLICATE_JSON_KEYS } from '@/utils/jsonWork'
import { runJsonWorker } from '@/utils/jsonWorker'
import { emitMcKeysChanged, onMcKeysChanged } from '@/utils/memcachedEvents'

const redis = vi.hoisted(() => ({
  value: vi.fn(), valuePage: vi.fn(), scan: vi.fn(), refreshKeys: vi.fn(), databases: vi.fn(), lookupKey: vi.fn(),
  bulk: vi.fn(), onBulkProgress: vi.fn(), bulkCancel: vi.fn(),
}))
const touch = vi.hoisted(() => vi.fn())
vi.mock('@/api', () => ({ api: { redis, memcached: { touch } }, isElectron: false }))

function open(engine: 'redis' | 'memcached' = 'redis') {
  return createSession('local', null, {
    engine, initialDb: 0, notify: vi.fn(), failure: vi.fn(),
    askConfirm: async () => true, bindSearchProgress: vi.fn(),
  })
}

function value(key: string, text = key): KeyValue {
  return { key, type: 'string', ttl: -1, value: text }
}
const ok = (data: unknown) => ({ ok: true, data })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('批量面板', () => {
  it('未执行的清单不能跟随切库，也不能在切库后重新提交', async () => {
    const session = open()
    session.openBulkTask('delete', ['same'])
    const task = session.state.bulkTask
    expect(task).toMatchObject({ connectionId: 'local', db: 0 })
    redis.scan.mockResolvedValue(ok({ db: 1, cursor: '0', keys: [] }))
    await session.switchDb(1)
    expect(session.state.bulkTask).toBeNull()
    session.state.bulkTask = task
    await session.runBulkTask()
    expect(redis.bulk).not.toHaveBeenCalled()
    session.dispose()
  })

  it('万条结果按状态稳定分组，不改变原序，异常键名不碰撞', () => {
    const rows = Array.from({ length: 10000 }, (_, i) => ({ key: String(i), ttl: i, type: 'string' as const }))
    const status = bulkIndex({
      succeeded: rows.slice(4).map(row => row.key),
      failed: [{ key: '3', reason: 'denied' }, { key: '__proto__', reason: 'reserved' }],
      unknown: ['2'], notExecuted: ['1'],
    })
    expect(status.failReason('__proto__')).toBe('reserved')
    expect(sortBulkRows(rows, 'state', true, status).slice(-5).map(x => x.key)).toEqual(['9999', '3', '2', '1', '0'])
    expect(sortBulkRows(rows, 'ttl', false)[0]?.key).toBe('9999')
    expect(rows[0]?.key).toBe('0')
  })

  it('合并进度并在销毁时立即解除订阅，未返回时不重复派发', async () => {
    vi.useFakeTimers()
    const off = vi.fn()
    redis.onBulkProgress.mockReturnValue(off)
    let finish!: () => void
    redis.bulk.mockImplementation(() => new Promise(resolve => {
      finish = () => resolve(ok({ succeeded: [], failed: [], cancelled: true }))
    }))
    const session = open()
    session.openBulkTask('ttl', Array.from({ length: 10000 }, (_, i) => String(i)))
    const running = session.runBulkTask()
    await session.runBulkTask()
    expect(redis.bulk).toHaveBeenCalledTimes(1)
    const emit = redis.onBulkProgress.mock.calls[0]![0]
    for (let done = 0; done < 9999; done++) emit({ connectionId: 'local', done })
    expect(session.state.bulkTask?.done).toBe(0)
    vi.advanceTimersByTime(80)
    expect(session.state.bulkTask?.done).toBe(9998)
    emit({ connectionId: 'local', done: 9999 })
    session.dispose()
    expect(off).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    finish()
    await running
    expect(off).toHaveBeenCalledTimes(1)
  })

  it('Memcached 超时不重试，保留已知、未知和明确失败结果，按连接通知一次', async () => {
    const session = open('memcached')
    const listener = vi.fn()
    const stop = onMcKeysChanged('local', 'keys', listener)
    emitMcKeysChanged('other')
    emitMcKeysChanged('local', 'keys')
    expect(listener).not.toHaveBeenCalled()
    touch.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(ok({ ok: false, message: 'missing' }))
      .mockResolvedValueOnce(ok({ ok: true }))
    session.openMcBulkTask('ttl', ['a', 'b', 'c'].map(key => ({ key, bytes: 1, expiresAt: 0, slab: 1 })))
    await session.runMcBulkTask()
    expect(touch.mock.calls.map(call => call[1])).toEqual(['a', 'b', 'c'])
    expect(session.state.mcBulkTask).toMatchObject({
      done: 3, unknown: ['a'], failed: [{ key: 'b', reason: 'missing' }], succeeded: ['c'],
    })
    stop()
    emitMcKeysChanged('local')
    expect(listener).toHaveBeenCalledTimes(1)
    session.dispose()
  })
})

describe('读取隔离与缓存', () => {
  it('收藏查询延迟返回时不切库、不抢回较新的选择', async () => {
    const session = open()
    let finish!: () => void
    redis.lookupKey.mockImplementation(() => new Promise(resolve => {
      finish = () => resolve(ok(value('favorite')))
    }))
    const pending = session.openFavorite({ db: 2, key: 'favorite', at: 1 })
    redis.value.mockResolvedValue(ok(value('detail')))
    await session.selectKey('detail')
    finish()
    await pending
    expect(session.state).toMatchObject({ activeDb: 0, selectedKey: 'detail', selectedValue: value('detail') })
    expect(redis.scan).not.toHaveBeenCalled()
    session.dispose()
  })

  it('页签与缓存快照不一致时取消整读和续读', async () => {
    const session = open()
    redis.value.mockResolvedValue(ok({ ...value('A'), nextCursor: '1' }))
    await session.selectKey('A')
    const otherTab = await resolveTransferValue('all', () => value('B'), session.readWholeValue)
    expect(otherTab).toMatchObject({ outcome: { status: 'cancelled' }, value: null })
    session.markSelected('B')
    await session.loadMoreValue('A')
    expect(await session.readWholeValue('A')).toMatchObject({ status: 'cancelled' })
    expect(redis.valuePage).not.toHaveBeenCalled()
    expect(redis.value).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('100 次快速切换逆序返回时，保留最后一次结果，更改选中键也使旧请求失效', async () => {
    const finish: Array<() => void> = []
    redis.value.mockImplementation((_, key) => new Promise(resolve => finish.push(() => resolve(ok(value(key))))))
    const session = open()
    const pending = Array.from({ length: 100 }, (_, i) => session.selectKey(String(i), { silent: i % 2 === 1 }))
    finish.reverse().forEach(fn => fn())
    await Promise.all(pending)
    expect(session.state).toMatchObject({ selectedValue: value('99'), loadingValue: false, refreshingValue: false })
    const stale = session.selectKey('old')
    session.markSelected('new')
    finish.pop()!()
    await stale
    expect(session.state).toMatchObject({ selectedKey: 'new', selectedValue: value('99'), loadingValue: false })
    session.dispose()
  })

  it('静默重读时禁止从旧游标追加，重读前发出的分页响应也不回填', async () => {
    const session = open()
    redis.value.mockResolvedValueOnce(ok({ ...value('page', 'old'), nextCursor: '3' }))
    await session.selectKey('page')
    let finish!: () => void
    redis.valuePage.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve(ok({ value: '-stale', nextCursor: null }))
    }))
    const more = session.loadMoreValue()
    redis.value.mockResolvedValueOnce(ok(value('page', 'new')))
    const refresh = session.refreshSelected({ silent: true })
    await session.loadMoreValue()
    await refresh
    finish()
    await more
    expect(redis.valuePage).toHaveBeenCalledTimes(1)
    expect(session.state.selectedValue?.value).toBe('new')
    session.dispose()
  })

  it('模拟百万键库只按需取两页，不在打开时追到游标归零', async () => {
    const session = open()
    const total = 1000000
    redis.scan.mockImplementation(async (_, { count, cursor }) => {
      const start = Number(cursor)
      const length = Math.min(total - start, count)
      return ok({
        keys: Array.from({ length }, (_, i) => ({ key: String(i + start), ttl: -1, type: 'string' })),
        cursor: start + length < total ? String(start + length) : '0',
      })
    })
    await session.loadKeys()
    const pageSize = redis.scan.mock.calls[0]![1].count
    expect(session.state.keys).toHaveLength(pageSize)
    expect(redis.scan).toHaveBeenCalledTimes(1)
    await session.loadKeys(false)
    expect(redis.scan).toHaveBeenCalledTimes(2)
    expect(session.state.keys).toHaveLength(pageSize * 2)
    expect(session.state.cursor).toBe(String(pageSize * 2))
    session.dispose()
  })

  it('只读一页，旧扫描不能覆盖后发的刷新，静默重读不克隆整个键列表', async () => {
    const session = open()
    let finish!: () => void
    redis.scan.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve(ok({ keys: [], cursor: '0' }))
    }))
    const first = session.loadKeys()
    redis.refreshKeys.mockResolvedValueOnce(ok({ keys: [{ key: 'new', ttl: -1, type: 'string' }], cursor: '1234' }))
    await session.refreshKeys()
    finish()
    await first
    expect(redis.scan).toHaveBeenCalledTimes(1)
    expect(session.state.keys[0]?.key).toBe('new')
    const keys = session.state.keys
    redis.value.mockResolvedValue(ok(value('new')))
    await session.selectKey('new')
    await session.refreshSelected({ silent: true })
    expect(session.state.keys).toBe(keys)
    session.dispose()
  })

  it('30 个大值仅保留最近 5 个后台快照、草稿和当前值，超预算优先回收', () => {
    let cache = new Map<string, KeyValue>()
    const keep = (key: string) => key === '0'
    for (let i = 0; i < 30; i++) cache = cacheValue(cache, value(String(i), 'x'.repeat(300000)), keep)
    expect([...cache.keys()]).toEqual(['0', '24', '25', '26', '27', '28', '29'])
    cache = cacheValue(cache, value('big', 'x'.repeat(9000000)), keep)
    cache = cacheValue(cache, value('next'), keep)
    expect(cache.has('big')).toBe(false)
    expect(cache.has('0')).toBe(true)
  })
})

describe('JSON 后台任务', () => {
  it('工具箱数字和特殊键经过 Worker 克隆与复制仍保留原文', () => {
    for (const padding of ['', 'x'.repeat(300000)]) {
      const text = '{"__proto__":9007199254740993,"nested":[-0,1.000,1e+400,0.1234567890123456789],"s":"a\\\":b' + padding + '"}'
      const result = processJson({ action: 'tree', text, limit: 50 })
      if (result.action !== 'tree') throw new Error(JSON.stringify(result))
      expect(stringifyToolDocument(structuredClone(result.data))).toBe(text)
      const repeated = '{"x":1,"\\u0078":1,"s":"' + padding + '"}'
      expect(processJson({ action: 'tree', text: repeated, limit: 10 })).toEqual({ action: 'error', message: DUPLICATE_JSON_KEYS })
      const pretty = processJson({ action: 'format', text: repeated, indent: 2, document: true })
      if (pretty.action !== 'format') throw new Error('format')
      expect(processJson({ action: 'format', text: pretty.text, indent: 0, document: true })).toMatchObject({ text: repeated })
    }
  })

  it('长字符串格式化保留原数字、重复字段和转义，超限不传整棵树', () => {
    const text = '{"id":900719925474099312345,"id":-0,"a":"' + 'a'.repeat(1048576) + '\\n"}'
    const formatted = processJson({ action: 'format', text, indent: 2 })
    if (formatted.action !== 'format' || !formatted.ok) throw new Error('format')
    expect(processJson({ action: 'format', text: formatted.text, indent: 0 })).toMatchObject({ text })
    expect(processJson({ action: 'tree', text, limit: 1 })).toMatchObject({ data: null, count: -1 })
    expect(processJson({ action: 'search', rows: [text, 'abc'], keyword: 'ID' })).toMatchObject({ indices: [0] })
  })

  it('值区树与 Stream 复制命令保留整数精度，普通字段序列仍可拆分', () => {
    const text = '{"id":900719925474099312345}'
    const result = processJson({ action: 'valueTree', text, limit: 50000 })
    expect(result).toMatchObject({ action: 'valueTree', result: {
      ok: true, root: { children: [{ leafText: '900719925474099312345' }] },
    } })
    expect(processJson({ action: 'stream', text, command: true })).toMatchObject({ text: '"id" "900719925474099312345"' })
    expect(processJson({ action: 'stream', text: 'a=1 b=2' })).toMatchObject({
      fields: [{ field: 'a', value: '1' }, { field: 'b', value: '2' }],
    })
  })

  it('取消、超时均终止 Worker 且不残留定时器', async () => {
    vi.useFakeTimers()
    const terminate = vi.fn()
    vi.stubGlobal('Worker', class { terminate = terminate; postMessage() {} })
    const controller = new AbortController()
    const job = { action: 'search' as const, keyword: 'x', rows: ['x'] }
    const pending = runJsonWorker(job, controller.signal)
    controller.abort()
    expect(await pending).toBeNull()
    const timed = runJsonWorker(job)
    vi.advanceTimersByTime(8000)
    expect(await timed).toMatchObject({ action: 'error' })
    expect(terminate).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
