import { describe, expect, it } from 'vitest'
import { createLogMatcher, formatLogTimestamp } from '@shared/log-query'
import type { LogEntry } from '@shared/types'
import { buildTimeline } from '@/utils/logTimeline'

const read: LogEntry = {
  timestamp: new Date(2026, 5, 8, 9, 2, 3, 7).getTime(),
  action: '命令', engine: 'redis', connectionId: 'dev', connectionName: 'DEV 2',
  detail: 'GET cache:flushdb', ok: true, result: 'value', costMs: 0,
}
const write: LogEntry = { ...read, action: '修改成员', detail: 'items · a → score 10', costMs: 120 }
const failed: LogEntry = {
  ...read, timestamp: read.timestamp + 3600000, engine: 'memcached', connectionName: 'DEV 10',
  action: '清空数据', detail: 'flush_all', ok: false, result: 'Timeout', costMs: undefined,
}
const records = [read, failed, write]

describe('操作日志时间轴', () => {
  it('按本地小时分组，保留毫秒与同一时刻的原始次序', () => {
    expect(formatLogTimestamp(read.timestamp)).toBe('2026-06-08 09:02:03.007')
    const timeline = buildTimeline(records, 'all', 'time-desc', 'zh-CN')
    expect(timeline.rows.map(row => row.index)).toEqual([1, 0, 2])
    expect(timeline.rows[0].time).toBe('10:02:03.007')
    expect(timeline.hours).toEqual(new Map([['09:00', 2], ['10:00', 1]]))
    expect(buildTimeline(records, 'all', 'time-asc', 'en').rows.map(row => row.index)).toEqual([0, 2, 1])
  })

  it('变更包含删除，失败独立计数，小时标题仅统计筛选后可见的记录', () => {
    const timeline = buildTimeline(records, 'changes', 'time-desc', 'zh-CN')
    expect(timeline.counts).toEqual({ all: 3, changes: 2, deletes: 1, failed: 1 })
    expect(timeline.rows.map(row => row.tone)).toEqual(['delete', 'write'])
    expect(timeline.hours.get('09:00')).toBe(1)
    expect(timeline.failures).toBe(1)
    expect(buildTimeline(records, 'failed', 'time-desc', 'en').rows[0].entry).toBe(failed)
  })

  it('按命令头判别删除，键名命中清库关键词不应触发', () => {
    const logs = [read, { ...read, detail: 'FLUSHDB ASYNC' }, { ...read, detail: 'SET test 1' }]
    expect(buildTimeline(logs, 'deletes', 'time-desc', 'en').rows.map(row => row.index)).toEqual([1])
    expect(buildTimeline(logs, 'changes', 'time-desc', 'en').rows.map(row => row.index)).toEqual([1, 2])
  })

  it('耗时为零排在有效值内，缺失耗时始终置底，非时间排序隐藏小时', () => {
    const asc = buildTimeline(records, 'all', 'cost-asc', 'en')
    expect(asc.rows.map(row => row.index)).toEqual([0, 2, 1])
    expect(asc.hours.size).toBe(0)
    expect(buildTimeline(records, 'all', 'cost-desc', 'en').rows.map(row => row.index)).toEqual([2, 0, 1])
    expect(buildTimeline(records, 'all', 'connection-asc', 'en').rows.map(row => row.index)).toEqual([0, 2, 1])
  })

  it('按模块与连接精确过滤，关键词覆盖操作、命令、结果、时间和状态', () => {
    for (const keyword of ['清空', '  FLUSH_ALL ', 'out', 'Memcached', 'dev 10', '10:02:03.007', 'FAIL']) {
      expect(records.filter(createLogMatcher({ keyword }))).toEqual([failed])
    }
    expect(records.filter(createLogMatcher({ connection: 'DEV 10', engine: 'redis' }))).toEqual([])
    expect(records.filter(createLogMatcher({ connection: 'DEV 2', keyword: 'OK' }))).toEqual([read, write])
  })
})
