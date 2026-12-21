// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { ZsetEntry } from '@shared/types'
import {
  ZSET_LOOKUP_NEIGHBORS_MAX,
  ZSET_QUERY_PAGE_MAX,
  ZSET_QUERY_PAGE_SIZE,
} from '@shared/limits'
import {
  computeZsetTimeBoundaries,
  epochBoundaryText,
  formatLocalDateTimeInput,
  formatZsetBoundNotation,
  isValidZsetNumericRange,
  isValidZsetScoreBound,
  localDayRange,
  lookupZsetEntries,
  parseLocalDateTimeInput,
  rangeZsetEntries,
} from '@/utils/zsetRange'

/* @/api/mock 加载时会读构建期注入的 __APP_VERSION__ */
vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

const { mockApi } = await import('@/api/mock')

function entries(pairs: Array<[string, string]>): ZsetEntry[] {
  return pairs.map(([member, score]) => ({ member, score }))
}

const SAMPLE: ZsetEntry[] = entries([
  ['a', '1'],
  ['b', '5'],
  ['c', '5'],
  ['d', '0'],
  [' team ', '3'],
  ['', '2'],
  ['line\nbreak', '2'],
])

describe('R04 · ZSet 内存查找与范围查询纯逻辑', () => {
  it('精确查找保留成员原文与零分；不存在时返回 missing 且不伪造 0 分', () => {
    const zero = lookupZsetEntries(SAMPLE, 'd')
    expect(zero).toMatchObject({ status: 'found', score: '0', rank: 7, total: 7 })

    const spaced = lookupZsetEntries(SAMPLE, ' team ')
    expect(spaced).toMatchObject({ status: 'found', score: '3' })
    expect(lookupZsetEntries(SAMPLE, 'team').status).toBe('missing')

    const empty = lookupZsetEntries(SAMPLE, '')
    expect(empty).toMatchObject({ status: 'found', score: '2' })

    const missing = lookupZsetEntries(SAMPLE, 'nobody')
    expect(missing).toEqual({ status: 'missing', score: null, rank: null, total: 7 })
  })

  it('全局降序排名为分数降序 + 同分成员逆字典序（与 ZREVRANK 一致）', () => {
    expect(lookupZsetEntries(SAMPLE, 'c')).toMatchObject({ rank: 1, score: '5' })
    expect(lookupZsetEntries(SAMPLE, 'b')).toMatchObject({ rank: 2, score: '5' })
    expect(lookupZsetEntries(SAMPLE, 'a')).toMatchObject({ rank: 6, score: '1' })
    expect(lookupZsetEntries(SAMPLE, 'd')).toMatchObject({ rank: 7, score: '0' })
  })

  it('附近成员按排名窗口截取并带全局排名，半径有上限', () => {
    const result = lookupZsetEntries(SAMPLE, ' team ', 1)
    expect(result.neighbors?.map((item) => [item.member, item.rank])).toEqual([
      ['b', 2],
      [' team ', 3],
      ['line\nbreak', 4],
    ])

    const clamped = lookupZsetEntries(
      entries(Array.from({ length: 60 }, (_, i) => [`m${String(i).padStart(2, '0')}`, String(i + 1)])),
      'm30',
      999,
    )
    expect(clamped.neighbors).toHaveLength(ZSET_LOOKUP_NEIGHBORS_MAX * 2 + 1)
    expect(clamped.neighbors?.[0].rank).toBe(clamped.rank! - ZSET_LOOKUP_NEIGHBORS_MAX)
  })

  it('范围查询支持上下限、包含/排除边界与 ±inf，结果按降序或升序排列', () => {
    const inclusive = rangeZsetEntries(SAMPLE, { min: '2', max: '5' })
    expect(inclusive.status).toBe('ok')
    expect(inclusive.total).toBe(5)
    expect(inclusive.entries.map((item) => item.member)).toEqual([
      'c',
      'b',
      ' team ',
      'line\nbreak',
      '',
    ])

    const exclusive = rangeZsetEntries(SAMPLE, {
      min: '2',
      max: '5',
      minInclusive: false,
      maxInclusive: false,
    })
    expect(exclusive.total).toBe(1)
    expect(exclusive.entries.map((item) => item.score)).toEqual(['3'])

    const all = rangeZsetEntries(SAMPLE, { min: '', max: '+inf' })
    expect(all.total).toBe(7)
    const asc = rangeZsetEntries(SAMPLE, { min: '-inf', max: '', order: 'asc' })
    expect(asc.entries.map((item) => item.member)).toEqual([
      'd',
      'a',
      '',
      'line\nbreak',
      ' team ',
      'b',
      'c',
    ])
    const emptyRange = rangeZsetEntries(SAMPLE, { min: '10', max: '20' })
    expect(emptyRange).toMatchObject({ status: 'ok', total: 0, entries: [] })
  })

  it('范围查询默认每页 100 条、上限 200 条，offset 超出总数返回空页', () => {
    const many = entries(Array.from({ length: 250 }, (_, i) => [`m${i}`, String(i)]))
    const first = rangeZsetEntries(many, { min: '', max: '' })
    expect(first.total).toBe(250)
    expect(first.entries).toHaveLength(ZSET_QUERY_PAGE_SIZE)

    const clamped = rangeZsetEntries(many, { min: '', max: '', limit: 999 })
    expect(clamped.entries).toHaveLength(ZSET_QUERY_PAGE_MAX)

    const beyond = rangeZsetEntries(many, { min: '', max: '', offset: 300, limit: 100 })
    expect(beyond.total).toBe(250)
    expect(beyond.entries).toEqual([])

    const invalid = rangeZsetEntries(many, { min: 'abc', max: '5' })
    expect(invalid.status).toBe('error')
  })

  it('分数边界与数值范围校验', () => {
    expect(isValidZsetScoreBound('')).toBe(true)
    expect(isValidZsetScoreBound('-inf')).toBe(true)
    expect(isValidZsetScoreBound('+inf')).toBe(true)
    expect(isValidZsetScoreBound('1.5')).toBe(true)
    expect(isValidZsetScoreBound('NaN')).toBe(false)
    expect(isValidZsetScoreBound('1e')).toBe(false)
    expect(isValidZsetNumericRange('2', '5')).toBe(true)
    expect(isValidZsetNumericRange('5', '2')).toBe(false)
    expect(isValidZsetNumericRange('-inf', '+inf')).toBe(true)
    expect(isValidZsetNumericRange('2', '-inf')).toBe(false)
    expect(isValidZsetNumericRange('x', '5')).toBe(false)
    expect(formatZsetBoundNotation('', '', true, false)).toBe('[-inf, +inf)')
    expect(formatZsetBoundNotation('2', '5', false, true)).toBe('(2, 5]')
  })
})

describe('R04 · 时间范围换算与本地时区', () => {
  it('datetime-local 解析拒绝非法日期时间，支持闰年', () => {
    expect(parseLocalDateTimeInput('2024-02-29T00:00:00')).toBeTypeOf('number')
    expect(parseLocalDateTimeInput('2026-02-29T00:00:00')).toBeNull()
    expect(parseLocalDateTimeInput('2026-13-01T00:00')).toBeNull()
    expect(parseLocalDateTimeInput('2026-04-31T00:00:00')).toBeNull()
    expect(parseLocalDateTimeInput('2026-01-01T24:00:00')).toBeNull()
    expect(parseLocalDateTimeInput('2026-01-01T00:60:00')).toBeNull()
    expect(parseLocalDateTimeInput('not-a-date')).toBeNull()
    expect(parseLocalDateTimeInput(formatLocalDateTimeInput(new Date(2026, 11, 21, 9, 8, 7).getTime())))
      .toBe(new Date(2026, 11, 21, 9, 8, 7, 0).getTime())
  })

  it('Unix 秒向下取整、毫秒原样', () => {
    expect(epochBoundaryText(1766276256123, 's')).toBe('1766276256')
    expect(epochBoundaryText(1766276256123, 'ms')).toBe('1766276256123')
    expect(epochBoundaryText(1999, 's')).toBe('1')
  })

  it('换算结果包含本地时区与实际数值边界，结束不晚于开始时报错', () => {
    const result = computeZsetTimeBoundaries('2026-12-21T00:00:00', '2026-12-22T00:00:00', 's')
    expect(result.ok).toBe(true)
    const start = new Date(2026, 11, 21, 0, 0, 0, 0).getTime()
    const end = new Date(2026, 11, 22, 0, 0, 0, 0).getTime()
    expect(result.startMs).toBe(start)
    expect(result.endMs).toBe(end)
    expect(result.startValue).toBe(String(Math.floor(start / 1000)))
    expect(result.endValue).toBe(String(Math.floor(end / 1000)))
    expect(result.timezoneLabel).toBe(result.timezoneStart)
    expect(result.timezoneStart).toMatch(/^(UTC)?[+-]\d{2}:\d{2}$/)

    expect(computeZsetTimeBoundaries('bad', '2026-12-22T00:00:00', 's')).toMatchObject({
      ok: false,
      error: 'parse',
    })
    expect(computeZsetTimeBoundaries('2026-12-22T00:00:00', '2026-12-21T00:00:00', 's')).toMatchObject({
      ok: false,
      error: 'order',
    })
    // 秒单位下同一秒内起止会被取整为同一边界，不能当作有效范围
    expect(computeZsetTimeBoundaries('2026-12-21T00:00:00', '2026-12-21T00:00:00.500', 's').ok).toBe(false)
  })

  it('本地“今天”在夏令时切换日为 23 小时 / 25 小时，且时区偏移随切换变化', () => {
    const previous = process.env.TZ
    try {
      process.env.TZ = 'America/New_York'
      const springDay = localDayRange(new Date(2026, 2, 8, 12, 0, 0))
      expect(springDay.endMs - springDay.startMs).toBe(23 * 3600 * 1000)
      expect(new Date(springDay.startMs).getHours()).toBe(0)
      expect(new Date(springDay.endMs).getHours()).toBe(0)

      const fallDay = localDayRange(new Date(2026, 10, 1, 12, 0, 0))
      expect(fallDay.endMs - fallDay.startMs).toBe(25 * 3600 * 1000)

      const springRange = computeZsetTimeBoundaries(
        formatLocalDateTimeInput(springDay.startMs),
        formatLocalDateTimeInput(springDay.endMs),
        's',
      )
      expect(springRange.ok).toBe(true)
      expect(springRange.timezoneStart).not.toBe(springRange.timezoneEnd)
      expect(springRange.timezoneLabel).toBe(`${springRange.timezoneStart} / ${springRange.timezoneEnd}`)
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })
})

describe('R04 · Mock 接口对齐真实语义', () => {
  it('精确查找与范围查询返回统一结构并区分键不存在/类型不符', async () => {
    const key = 'ranking:hot:2026-10-16'
    const found = await mockApi.redis.zsetLookup('mock', key, '8892', { neighborsRadius: 1 })
    expect(found.ok).toBe(true)
    if (found.ok) {
      expect(found.data).toMatchObject({
        status: 'found',
        key,
        member: '8892',
        score: '7310',
        rank: 3,
        total: 4,
      })
      expect(found.data.neighbors?.map((item) => item.rank)).toEqual([2, 3, 4])
      expect(found.data.readAt).toBeGreaterThan(0)
    }

    const missing = await mockApi.redis.zsetLookup('mock', key, 'missing')
    expect(missing.ok && missing.data).toMatchObject({ status: 'missing', score: null, rank: null })

    const wrongType = await mockApi.redis.zsetLookup('mock', 'online:users:sh', 'x')
    expect(wrongType.ok && wrongType.data).toMatchObject({ status: 'wrong-type' })

    const gone = await mockApi.redis.zsetLookup('mock', 'no:such:key', 'x')
    expect(gone.ok && gone.data).toMatchObject({ status: 'key-missing' })

    const range = await mockApi.redis.zsetRange('mock', key, {
      min: '6288',
      max: '9821',
      minInclusive: true,
      maxInclusive: false,
      order: 'desc',
      offset: 0,
      limit: 2,
    })
    expect(range.ok).toBe(true)
    if (range.ok) {
      expect(range.data).toMatchObject({ status: 'ok', total: 3, offset: 0, nextOffset: 2 })
      expect(range.data.entries.map((item) => item.member)).toEqual(['9013', '8892'])
    }
  })
})