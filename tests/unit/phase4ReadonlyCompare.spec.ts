import { describe, expect, it } from 'vitest'
import {
  classifyCompareText,
  compareSnapshots,
  isJsonContainerText,
} from '@shared/compare'
import type { CompareSnapshot, CompareValueKind } from '@shared/types'

function snapshot(overrides: Partial<CompareSnapshot> = {}): CompareSnapshot {
  return {
    source: {
      connectionId: 'left',
      connectionName: '左库',
      engine: 'redis',
      readOnlyProtected: false,
      host: '127.0.0.1',
      port: 6379,
      db: 0,
    },
    key: 'demo:key',
    readAt: 1766300000000,
    status: 'found',
    dataType: 'string',
    valueKind: 'string',
    ttl: -1,
    completeness: 'complete',
    value: '',
    ...overrides,
  }
}

function redisText(
  value: string,
  overrides: Partial<CompareSnapshot> = {},
): CompareSnapshot {
  return snapshot({ valueKind: classifyCompareText(value), value, ...overrides })
}

function memcached(
  value: string,
  overrides: Partial<CompareSnapshot> = {},
): CompareSnapshot {
  return snapshot({
    dataType: 'memcached',
    valueKind: classifyCompareText(value, true),
    value,
    meta: { bytes: new TextEncoder().encode(value).length, flags: 0, ttlSupported: true },
    ...overrides,
  })
}

describe('第四阶段 R06 · 只读对比纯逻辑', () => {
  it('文本完全相同且 TTL 均为永久 → same', () => {
    const result = compareSnapshots(
      redisText('hello'),
      redisText('hello', { source: { ...snapshot().source, connectionId: 'right' } }),
    )
    expect(result.verdict).toBe('same')
    expect(result.differences).toEqual([])
    expect(result.reasons).toEqual([])
    expect(result.valueMode).toBe('text')
    expect(result.ttlState).toBe('same')
  })

  it('文本不同 → different，并给出首差偏移与行级差异', () => {
    const result = compareSnapshots(
      redisText('line1\nline2\nline3'),
      redisText('line1\nlineX\nline3'),
    )
    expect(result.verdict).toBe('different')
    expect(result.differences).toContain('content')
    expect(result.text?.firstDiffAt).toBe(10)
    expect(result.lines?.some((row) => row.kind === 'changed' && row.left === 'line2')).toBe(true)
  })

  it('JSON 对象键顺序与空白不构成差异', () => {
    const left = redisText('{"b":2,"a":{"x":1,"y":[1,2]}}')
    const right = redisText('{\n  "a": { "y": [1, 2], "x": 1 },\n  "b": 2\n}')
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('same')
    expect(result.valueMode).toBe('json')
    expect(result.jsonSemantic).toBe(true)
  })

  it('JSON 大整数保留原文：超出安全整数范围也不能被判成相同', () => {
    const left = redisText('{"id":9007199254740992,"ok":true}')
    const right = redisText('{"id":9007199254740993,"ok":true}')
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('different')
    expect(result.jsonSemantic).toBe(true)
    expect(result.jsonDiffs).toEqual([
      {
        path: '$.id',
        state: 'changed',
        left: '9007199254740992',
        right: '9007199254740993',
      },
    ])
  })

  it('JSON 数组顺序、缺失字段与类型变化都给出路径级差异', () => {
    const left = redisText('{"list":[1,2,3],"onlyLeft":"a","value":"1"}')
    const right = redisText('{"list":[1,9],"onlyRight":"b","value":1}')
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('different')
    expect(result.jsonDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.list[1]', state: 'changed' }),
        expect.objectContaining({ path: '$.list[2]', state: 'only-left' }),
        expect.objectContaining({ path: '$.value', state: 'type-changed' }),
        expect.objectContaining({ path: '$.onlyLeft', state: 'only-left' }),
        expect.objectContaining({ path: '$.onlyRight', state: 'only-right' }),
      ]),
    )
  })

  it('非对象/数组的 JSON 标量按普通文本处理，坏 JSON 不误判为语义 JSON', () => {
    expect(isJsonContainerText('123')).toBe(false)
    expect(isJsonContainerText('{"a":1}')).toBe(true)
    expect(classifyCompareText('[1,2]')).toBe('json')
    expect(classifyCompareText('{bad json')).toBe('string')
    expect(classifyCompareText('{"a":1}', true)).toBe('memcached-json')
  })

  it('Hash 字段级差异：仅一侧存在、值不同与相同字段', () => {
    const left = snapshot({
      dataType: 'hash',
      valueKind: 'hash',
      value: { name: '林工', city: '长沙', onlyLeft: 'x', same: '1' },
      size: 4,
    })
    const right = snapshot({
      dataType: 'hash',
      valueKind: 'hash',
      value: { name: '张伟', city: '长沙', onlyRight: 'y', same: '1' },
      size: 4,
    })
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('different')
    expect(result.valueMode).toBe('hash')
    expect(result.differences).toContain('content')
    const byField = Object.fromEntries((result.fields ?? []).map((item) => [item.field, item]))
    expect(byField.name.state).toBe('changed')
    expect(byField.city.state).toBe('same')
    expect(byField.onlyLeft.state).toBe('only-left')
    expect(byField.onlyRight.state).toBe('only-right')
  })

  it('内容不完整时只做预览，绝不判成相同', () => {
    const partialLeft = redisText('abcdef', {
      completeness: 'partial',
      completenessReason: 'size-limit',
      size: 6,
    })
    const completeRight = redisText('abcdef')
    const result = compareSnapshots(partialLeft, completeRight)
    expect(result.verdict).toBe('unknown')
    expect(result.reasons).toContain('left-incomplete')
    expect(result.differences).not.toContain('content')

    const partialDifferent = redisText('abcXYZ', {
      completeness: 'partial',
      completenessReason: 'size-limit',
    })
    const result2 = compareSnapshots(partialDifferent, completeRight)
    expect(result2.verdict).toBe('unknown')
    expect(result2.text).toBeDefined()
  })

  it('Hash 部分加载即使已加载字段一致也不能判成相同', () => {
    const left = snapshot({
      dataType: 'hash',
      valueKind: 'hash',
      value: { a: '1' },
      size: 3000,
      completeness: 'partial',
      completenessReason: 'field-limit',
    })
    const right = snapshot({
      dataType: 'hash',
      valueKind: 'hash',
      value: { a: '1' },
      size: 1,
    })
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('unknown')
    expect(result.reasons).toContain('left-incomplete')
    expect(result.differences).not.toContain('content')
  })

  it('不支持的 Redis 类型 → unknown，并说明不支持原因', () => {
    const left = snapshot({
      dataType: 'list',
      valueKind: 'unsupported',
      value: null,
      completeness: 'unknown',
      completenessReason: 'unsupported-type',
      size: 3,
    })
    const right = snapshot({
      dataType: 'list',
      valueKind: 'unsupported',
      value: null,
      completeness: 'unknown',
      completenessReason: 'unsupported-type',
      size: 3,
    })
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('unknown')
    expect(result.reasons).toEqual(
      expect.arrayContaining(['left-unsupported', 'right-unsupported']),
    )
    expect(result.differences).toEqual([])
  })

  it('双方都不存在 → both-missing，不算相同；仅一侧不存在 → different(existence)', () => {
    const missing = snapshot({ status: 'missing', valueKind: undefined, value: null, dataType: undefined, ttl: undefined })
    const both = compareSnapshots(missing, { ...missing })
    expect(both.verdict).toBe('both-missing')
    expect(both.differences).toEqual([])

    const one = compareSnapshots(missing, redisText('x'))
    expect(one.verdict).toBe('different')
    expect(one.differences).toEqual(['existence'])
  })

  it('任一侧读取失败 → unknown，并带 error 原因，即使另一侧有内容', () => {
    const error = snapshot({
      status: 'error',
      error: 'timeout',
      valueKind: undefined,
      value: null,
      completeness: 'unknown',
      completenessReason: 'error',
      dataType: undefined,
      ttl: undefined,
    })
    const result = compareSnapshots(error, redisText('x'))
    expect(result.verdict).toBe('unknown')
    expect(result.reasons).toContain('left-error')

    const bothError = compareSnapshots(error, { ...error })
    expect(bothError.verdict).toBe('unknown')
    expect(bothError.reasons).toEqual(
      expect.arrayContaining(['left-error', 'right-error']),
    )
  })

  it('类型不同 → different(type)，即使 TTL 与大小也参与比较', () => {
    const stringSnap = redisText('{"a":1}')
    const hashSnap = snapshot({
      dataType: 'hash',
      valueKind: 'hash',
      value: { a: '1' },
      ttl: 30,
    })
    const result = compareSnapshots(stringSnap, hashSnap)
    expect(result.verdict).toBe('different')
    expect(result.differences).toEqual(expect.arrayContaining(['type', 'ttl']))
    expect(result.valueMode).toBe('none')
  })

  it('TTL 比较：永久/过期与剩余秒数不同都算差异；Memcached 旧服务端 TTL 未知时不能判相同', () => {
    const permanentDiff = compareSnapshots(redisText('x', { ttl: -1 }), redisText('x', { ttl: 60 }))
    expect(permanentDiff.verdict).toBe('different')
    expect(permanentDiff.differences).toContain('ttl')

    const secondsDiff = compareSnapshots(redisText('x', { ttl: 30 }), redisText('x', { ttl: 31 }))
    expect(secondsDiff.verdict).toBe('different')
    expect(secondsDiff.ttlState).toBe('different')

    const unknownTtl = compareSnapshots(
      memcached('same payload'),
      memcached('same payload', { ttl: undefined, meta: { bytes: 12, flags: 0, ttlSupported: false } }),
    )
    expect(unknownTtl.verdict).toBe('unknown')
    expect(unknownTtl.ttlState).toBe('unknown')
    expect(unknownTtl.reasons).toContain('right-ttl-unknown')
    expect(unknownTtl.differences).toEqual([])
  })

  it('Memcached flags / bytes 元数据差异纳入判定，同时保留 TTL 未知', () => {
    const left = memcached('{"a":1}', { ttl: 60, meta: { bytes: 7, flags: 0, ttlSupported: true } })
    const right = memcached('{"a":1}', { ttl: 60, meta: { bytes: 7, flags: 7, ttlSupported: true } })
    const result = compareSnapshots(left, right)
    expect(result.verdict).toBe('different')
    expect(result.differences).toEqual(['meta'])
    expect(result.metaDiffs).toEqual([{ key: 'flags', left: '0', right: '7' }])

    const bytesDiff = compareSnapshots(
      memcached('abc', { ttl: 10, meta: { bytes: 3, flags: 0, ttlSupported: true } }),
      memcached('abc', { ttl: 10, meta: { bytes: 4, flags: 0, ttlSupported: true } }),
    )
    expect(bytesDiff.verdict).toBe('different')
    expect(bytesDiff.metaDiffs).toEqual([{ key: 'bytes', left: '3', right: '4' }])
  })

  it('已确认差异与未知项并存时判 different，同时保留 unknown 原因', () => {
    const result = compareSnapshots(
      redisText('left-value', { ttl: -1 }),
      redisText('right-value', { ttl: undefined }),
    )
    expect(result.verdict).toBe('different')
    expect(result.differences).toContain('content')
    expect(result.reasons).toContain('right-ttl-unknown')
  })

  it('极大文本行数过多时不做行级展开，但文本比较结论仍然精确', () => {
    const left = Array.from({ length: 320 }, (_, i) => `line-${i}`).join('\n')
    const right = left.replace('line-310', 'line-X')
    const result = compareSnapshots(redisText(left), redisText(right))
    expect(result.verdict).toBe('different')
    expect(result.differences).toContain('content')
    expect(result.lines).toBeUndefined()
    expect(result.linesTruncated).toBe(true)
  })

  it('valueKind 类型占位防御：string 与 hash 形态冲突时按类型差异处理', () => {
    const cases: Array<[CompareValueKind, CompareValueKind]> = [
      ['string', 'hash'],
      ['hash', 'string'],
    ]
    for (const [a, b] of cases) {
      const left =
        a === 'hash'
          ? snapshot({ dataType: 'hash', valueKind: 'hash', value: { k: 'v' } })
          : redisText('v')
      const right =
        b === 'hash'
          ? snapshot({ dataType: 'hash', valueKind: 'hash', value: { k: 'v' } })
          : redisText('v')
      const result = compareSnapshots({ ...left, dataType: 'string' }, { ...right, dataType: 'string' })
      expect(result.verdict).toBe('different')
      expect(result.differences).toContain('type')
    }
  })
})