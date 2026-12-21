// @vitest-environment jsdom
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { KeyValue, ZsetEntry } from '@shared/types'
import { VALUE_PAGE_MAX, VALUE_STRING_WHOLE_MAX_BYTES } from '@shared/limits'
import { buildLineView } from '@/hooks/valueEditor/shared'
import { resolveTransferValue } from '@/hooks/valueEditor/transfer'
import { mockApi } from '@/api/mock'
import {
  checkFullExportable,
  countValueRecords,
  evaluateLoadedValue,
  evaluateWholeValue,
  exportFileName,
  formatZsetEntriesText,
  formatZsetEntryLine,
  quoteRedisCliArg,
  zsetEntriesOf,
  zsetEntryAsCommand,
} from '@/utils/valueTransfer'
import { buildRedisCommand, valueAsText } from '@/utils/valueText'

/* @/i18n → @/services/settings → @/api 会拉入 mock，先补齐构建期注入的全局变量 */
vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

function zsetValue(entries: ZsetEntry[], extra: Partial<KeyValue> = {}): KeyValue {
  return {
    key: 'test:zset',
    type: 'zset',
    ttl: -1,
    value: entries,
    length: entries.length,
    nextCursor: null,
    order: 'desc',
    ...extra,
  }
}

const SPECIAL_MEMBERS = ['team', 'team::42', ' team ', '', '中文', 'quote"x', 'line\nbreak']

describe('第一阶段 R01 · ZSet 结构化读写纯逻辑', () => {
  it('成员与分数原样保留，只有展示/导出时才组装文本', () => {
    const entries: ZsetEntry[] = SPECIAL_MEMBERS.map((member, index) => ({
      member,
      score: String(100 + index),
      rank: index + 1,
    }))
    const value = zsetValue(entries)

    const parsed = zsetEntriesOf(value)
    expect(parsed.map((item) => item.member)).toEqual(SPECIAL_MEMBERS)
    expect(parsed[1].member).toBe('team::42')
    expect(parsed[2].member).toBe(' team ')
    expect(parsed[3].member).toBe('')

    const view = buildLineView(value, '', null, true)
    expect(view.rows).toHaveLength(SPECIAL_MEMBERS.length)
    expect(view.rows.map((row) => row.left).sort()).toEqual([...SPECIAL_MEMBERS].sort())
    expect(view.rows.find((row) => row.left === 'team::42')?.text).toBe('101')
    expect(view.rows.find((row) => row.left === ' team ')?.left).toBe(' team ')
    expect(view.rows.find((row) => row.left === '')?.memberMissing).toBe(false)

    const text = formatZsetEntriesText(entries)
    expect(text.split('\n')[0]).toBe('team :: 100')
    expect(text).toContain('team::42 :: 101')
    // 完整文本包含每条记录（含引号/中文/换行成员），换行成员不能被过滤或截断
    for (const entry of entries) {
      expect(text).toContain(formatZsetEntryLine(entry))
      if (entry.member.includes('\n')) expect(text).toContain(`\n${entry.member} `)
    }
    // 含换行成员时文本行数多于记录数，统计口径必须按记录数
    expect(text.split('\n').length).toBeGreaterThan(entries.length)
    expect(countValueRecords(value)).toBe(entries.length)
  })

  it('空成员与缺失成员区分，无法无损解码的成员保留只读标记', () => {
    const value = zsetValue([
      { member: '', score: '1', rank: 1 },
      { member: '', score: '2', rank: 2, memberMissing: true },
      { member: 'bad\uFFFD', score: '3', rank: 3, memberLossy: true },
    ])
    const view = buildLineView(value, '', null, true)
    const rows = view.rows
    const emptyRow = rows.find((row) => row.text === '1')
    const missingRow = rows.find((row) => row.text === '2')
    const lossyRow = rows.find((row) => row.text === '3')
    expect(emptyRow?.memberMissing).toBe(false)
    expect(missingRow?.memberMissing).toBe(true)
    expect(lossyRow?.memberLossy).toBe(true)
    // 无 readOnly 标记时 rank 缺失也必须明确为 null，而不是拿位置顶替
    const unknown = buildLineView(zsetValue([{ member: 'x', score: '1' }]), '', null, true)
    expect(unknown.rows[0].rank).toBeNull()
  })

  it('ZADD 命令按 redis-cli 规则转义键名与成员（空格/引号/换行/空成员）', () => {
    expect(quoteRedisCliArg('a b')).toBe('"a b"')
    expect(quoteRedisCliArg('say "hi"')).toBe('"say \\"hi\\""')
    expect(quoteRedisCliArg('a\nb')).toBe('"a\\nb"')
    expect(quoteRedisCliArg('')).toBe('""')

    const key = 'my "key"\nline'
    const entry: ZsetEntry = { member: ' team "A"\n2 ', score: '1.2345678901234567' }
    const cmd = zsetEntryAsCommand(key, entry)
    expect(cmd).toContain('ZADD "my \\"key\\"\\nline" 1.2345678901234567 " team \\"A\\"\\n2 "')
    expect(formatZsetEntryLine(entry)).toBe(' team "A"\n2  :: 1.2345678901234567')
  })

  it('键列表/收藏夹 valueAsText 支持结构化 zset，不再输出 [object Object]', () => {
    const text = valueAsText(
      [
        { member: 'team::42', score: '1' },
        { member: '', score: '2' },
      ],
      'zset',
    )
    expect(text).toBe('team::42 :: 1\n :: 2')
    expect(buildRedisCommand('a "b"\nc', 'zset')).toBe(
      'ZRANGE "a \\"b\\"\\nc" 0 -1 WITHSCORES\nTTL "a \\"b\\"\\nc"',
    )
  })
})

describe('第一阶段 R01 · 模拟接口逐一核对特殊成员操作参数', () => {
  const key = 'ranking:hot:2026-10-16'
  const added = new Set<string>()

  async function cleanup(): Promise<void> {
    for (const member of added) {
      await mockApi.redis.delZsetMember('mock', key, member)
    }
    added.clear()
  }

  afterAll(async () => {
    await cleanup()
  })

  it('新增/改名/改分/删除只影响精确目标，空成员与高精度分数原样保存', async () => {
    const highPrecision = '1.234567890123456789'
    for (let i = 0; i < SPECIAL_MEMBERS.length; i++) {
      const member = SPECIAL_MEMBERS[i]
      const score = i === 1 ? highPrecision : String(i + 1)
      const res = await mockApi.redis.addZsetMember('mock', key, member, score)
      expect(res.ok).toBe(true)
      if (res.ok) expect(res.data.ok).toBe(true)
      added.add(member)
    }

    const loaded = await mockApi.redis.value('mock', key, { limit: 500 })
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    const entries = zsetEntriesOf(loaded.data)
    for (const member of SPECIAL_MEMBERS) {
      expect(entries.some((entry) => entry.member === member)).toBe(true)
    }
    const high = entries.find((entry) => entry.member === 'team::42')
    expect(high?.score).toBe(highPrecision)

    // 改名：带空白的成员改名后，原成员消失且只新增精确目标
    const renameTarget = ' renamed "x" '
    const renamed = await mockApi.redis.setZsetMember(
      'mock',
      key,
      ' team ',
      renameTarget,
      '7.0000000000000001',
    )
    expect(renamed.ok && renamed.data.ok).toBe(true)
    added.delete(' team ')
    added.add(renameTarget)

    // 改分：空成员改分（空字符串是合法成员，不能被 trim 成"非空校验"）
    const updateEmpty = await mockApi.redis.setZsetMember('mock', key, '', '', '9')
    expect(updateEmpty.ok && updateEmpty.data.ok).toBe(true)

    const after = await mockApi.redis.value('mock', key, { limit: 500 })
    expect(after.ok).toBe(true)
    if (after.ok) {
      const list = zsetEntriesOf(after.data)
      expect(list.some((entry) => entry.member === ' team ')).toBe(false)
      expect(list.find((entry) => entry.member === renameTarget)?.score).toBe('7.0000000000000001')
      expect(list.find((entry) => entry.member === '')?.score).toBe('9')
      // 同时存在 team 与 team::42，改名/改分不能误伤 team
      expect(list.find((entry) => entry.member === 'team')?.score).toBe('1')
      expect(list.find((entry) => entry.member === 'team::42')?.score).toBe(highPrecision)
    }

    // 删除精确匹配含换行成员；与 team、team::42 互不影响
    const removed = await mockApi.redis.delZsetMember('mock', key, 'line\nbreak')
    expect(removed.ok && removed.data.ok).toBe(true)
    added.delete('line\nbreak')

    const finalRes = await mockApi.redis.value('mock', key, { limit: 500 })
    if (finalRes.ok) {
      const list = zsetEntriesOf(finalRes.data)
      expect(list.some((entry) => entry.member === 'line\nbreak')).toBe(false)
      expect(list.some((entry) => entry.member === 'team')).toBe(true)
      expect(list.some((entry) => entry.member === 'team::42')).toBe(true)
    }

    // 空成员删除
    const removeEmpty = await mockApi.redis.delZsetMember('mock', key, '')
    expect(removeEmpty.ok && removeEmpty.data.ok).toBe(true)
    added.delete('')

    await cleanup()
  })
})

describe('第一阶段 R02 · 全局排名与筛选分开', () => {
  function makeDesc1200(): KeyValue {
    const entries: ZsetEntry[] = []
    for (let score = 1200; score >= 1; score--) {
      entries.push({ member: `m:${score}`, score: String(score), rank: 1201 - score })
    }
    return zsetValue(entries)
  }

  function makeAsc1200(): KeyValue {
    const entries: ZsetEntry[] = []
    for (let score = 1; score <= 1200; score++) {
      entries.push({ member: `m:${score}`, score: String(score), rank: 1201 - score })
    }
    return zsetValue(entries, { order: 'asc' })
  }

  it('1,200 条降序榜首为 1,200，升序首行分数 1 且名次仍为 1,200', () => {
    const desc = buildLineView(makeDesc1200(), '', null, true)
    expect(desc.rows[0].text).toBe('1200')
    expect(desc.rows[0].rank).toBe(1)

    const asc = buildLineView(makeAsc1200(), '', 'value', true)
    expect(asc.rows[0].text).toBe('1')
    expect(asc.rows[0].rank).toBe(1200)
    expect(asc.rows[asc.rows.length - 1].text).toBe('1200')
    expect(asc.rows[asc.rows.length - 1].rank).toBe(1)
  })

  it('筛选、成员名排序都不得重新编号，筛选无结果不会伪造名次', () => {
    const value = makeDesc1200()
    const filtered = buildLineView(value, 'm:1179', null, true)
    expect(filtered.rows).toHaveLength(1)
    expect(filtered.rows[0].text).toBe('1179')
    expect(filtered.rows[0].rank).toBe(22) // 1201 - 1179
    expect(filtered.rows[0].position).toBe(1)

    const byMember = buildLineView(value, '', 'member', true)
    const row1179 = byMember.rows.find((row) => row.text === '1179')
    expect(row1179?.rank).toBe(22)

    const noMatch = buildLineView(value, '不存在的成员', null, true)
    expect(noMatch.rows).toHaveLength(0)
    expect(noMatch.total).toBe(1200)
  })

  it('同分跨页沿用服务端次序：名次连续且不重复', () => {
    const entries: ZsetEntry[] = []
    for (let i = 0; i < 600; i++) {
      entries.push({
        member: `tie:${String(i).padStart(3, '0')}`,
        score: '5',
        rank: 600 - i,
      })
    }
    const asc = buildLineView(zsetValue(entries, { order: 'asc' }), '', 'value', true)
    expect(asc.rows[0].left).toBe('tie:000')
    expect(asc.rows[0].rank).toBe(600)
    expect(asc.rows[599].rank).toBe(1)
    const ranks = new Set(asc.rows.map((row) => row.rank))
    expect(ranks.size).toBe(600)
  })
})

describe('第一阶段 R03 · 复制与导出完整性', () => {
  it('20,000 条允许完整导出，20,001 条明确禁用完整导出', () => {
    const make = (count: number): KeyValue =>
      zsetValue(
        Array.from({ length: count }, (_, i) => ({ member: `m:${i}`, score: String(i) })),
        { length: count },
      )
    expect(checkFullExportable(make(VALUE_PAGE_MAX)).allowed).toBe(true)
    expect(checkFullExportable(make(VALUE_PAGE_MAX + 1))).toEqual({
      allowed: false,
      reason: 'limit',
    })
  })

  it('字符串超过整读硬上限时明确禁用完整导出', () => {
    const big: KeyValue = {
      key: 'big',
      type: 'string',
      ttl: -1,
      length: VALUE_STRING_WHOLE_MAX_BYTES + 1,
      value: 'a',
      truncated: true,
      nextCursor: '1',
    }
    expect(checkFullExportable(big)).toEqual({ allowed: false, reason: 'limit' })
  })

  it('evaluateWholeValue 检查截断、未结束游标、类型变化与已知总数', () => {
    const entries = Array.from({ length: 501 }, (_, i) => ({
      member: `m:${i}`,
      score: String(i),
    }))
    const full = zsetValue(entries, { length: 501 })
    expect(evaluateWholeValue({ key: 'test:zset', type: 'zset', knownTotal: 501, loadedCount: 500 }, full))
      .toEqual({ status: 'complete', count: 501, total: 501 })

    // 补读只返回 500 条且游标未结束：只能算部分
    const incomplete = zsetValue(entries.slice(0, 500), {
      key: 'test:zset',
      length: 501,
      nextCursor: '500',
    })
    expect(
      evaluateWholeValue({ key: 'test:zset', type: 'zset', knownTotal: 501, loadedCount: 500 }, incomplete),
    ).toEqual({ status: 'partial', count: 500, total: 501, reason: 'incomplete-cursor' })

    // 空页但游标未结束
    const emptyPage = zsetValue([], { key: 'test:zset', length: 501, nextCursor: '500' })
    expect(
      evaluateWholeValue({ key: 'test:zset', type: 'zset', knownTotal: 501, loadedCount: 500 }, emptyPage),
    ).toMatchObject({ status: 'partial', reason: 'incomplete-cursor' })

    // 截断标记
    const truncated = { ...full, truncated: true }
    expect(
      evaluateWholeValue({ key: 'test:zset', type: 'zset', knownTotal: 501, loadedCount: 500 }, truncated),
    ).toMatchObject({ status: 'partial', reason: 'truncated' })

    // 已知总数不一致（例如 20,001 条只收到 20,000 条）
    const twentyK = zsetValue(
      Array.from({ length: 20000 }, (_, i) => ({ member: `m:${i}`, score: String(i) })),
      { length: 20001 },
    )
    expect(
      evaluateWholeValue(
        { key: 'test:zset', type: 'zset', knownTotal: 20001, loadedCount: 500 },
        twentyK,
      ),
    ).toMatchObject({ status: 'partial', reason: 'count-mismatch' })

    // 类型变化
    const changed: KeyValue = { ...full, key: 'test:zset', type: 'hash', value: { a: '1' }, length: 1 }
    expect(
      evaluateWholeValue({ key: 'test:zset', type: 'zset', knownTotal: 501, loadedCount: 500 }, changed),
    ).toEqual({ status: 'failed', error: 'type-changed' })
  })

  it('仅已加载范围与部分导出文件名标明范围', () => {
    const value = zsetValue(
      Array.from({ length: 500 }, (_, i) => ({ member: `m:${i}`, score: String(i) })),
      { key: 'ranking:hot', length: 501, nextCursor: '500' },
    )
    const loaded = evaluateLoadedValue(value)
    expect(loaded).toEqual({
      status: 'partial',
      count: 500,
      total: 501,
      reason: 'loaded-scope',
    })
    expect(exportFileName('ranking:hot', loaded)).toBe('ranking_hot.partial-500-of-501.txt')
    expect(
      exportFileName('ranking:hot', { status: 'complete', count: 501, total: 501 }),
    ).toBe('ranking_hot.txt')
  })

  it('补读失败/取消时不退回已加载首屏，也不返回可保存数据', async () => {
    const loaded = zsetValue(
      Array.from({ length: 500 }, (_, i) => ({ member: `m:${i}`, score: String(i) })),
      { length: 1200, nextCursor: '500' },
    )
    const failed = await resolveTransferValue(
      'all',
      () => loaded,
      async () => ({ status: 'failed', error: 'timeout' }),
    )
    expect(failed.outcome).toEqual({ status: 'failed', error: 'timeout' })
    expect(failed.value).toBeNull()

    const cancelled = await resolveTransferValue(
      'all',
      () => loaded,
      async () => ({ status: 'cancelled', reason: 'stale' }),
    )
    expect(cancelled.outcome.status).toBe('cancelled')
    expect(cancelled.value).toBeNull()

    const partial = await resolveTransferValue(
      'all',
      () => loaded,
      async () => ({
        status: 'partial',
        value: { ...loaded, value: loaded.value, nextCursor: null, length: 1200 },
        count: 500,
        total: 1200,
        reason: 'count-mismatch',
      }),
    )
    expect(partial.outcome).toMatchObject({ status: 'partial', count: 500, total: 1200 })
    expect(countValueRecords(partial.value!)).toBe(500)
  })
})