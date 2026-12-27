// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { KeyValue, ZsetEntry } from '@shared/types'
import { zsetDisplayStats } from '@/utils/zsetDisplay'

vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

function data(scores: string[], extra: Partial<KeyValue> = {}): KeyValue {
  return {
    type: 'zset', key: 'ranking', ttl: -1, length: scores.length,
    value: scores.map((score, i) => ({ member: '名' + i, score, rank: i + 1 })),
    ...extra,
  }
}

describe('ZSet 分数条', () => {
  it('使用完整集合的最大分数，保留原始精度、排名及字节统计', () => {
    const value = data(['2.75000', '2.1000000000000001', '0'])
    const snapshot = JSON.stringify(value)
    expect(zsetDisplayStats(value)).toEqual({ total: 3, loaded: 3, bytes: 12, max: 2.75, min: 0, scaleMax: 2.75 })
    expect(JSON.stringify(value)).toEqual(snapshot)
  })

  it('部分加载或缺失成员时不推断比例', () => {
    for (const partial of [{ nextCursor: '2' }, { length: 5 }, { truncated: true }]) {
      expect(zsetDisplayStats(data(['8', '5'], partial)).scaleMax).toBeNull()
    }
    for (const special of [{ memberLossy: true }, { memberMissing: true }]) {
      const value = data(['8', '5'])
      Object.assign((value.value as ZsetEntry[])[1], special)
      expect(zsetDisplayStats(value).scaleMax).toBeNull()
    }
  })

  it.each(['1797640205', '1797732823028', '-1', 'NaN', '+inf', '-Infinity', '', ' ', '2'])(
    '遇到时间值、负数、无效值或相同分数时隐藏整列比例 %s',
    score => expect(zsetDisplayStats(data(['2', score])).scaleMax).toBeNull(),
  )
})
