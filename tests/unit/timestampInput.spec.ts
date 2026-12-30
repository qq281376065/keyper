import { describe, expect, it } from 'vitest'
import { formatTimeInput, isoLocal, parseLocalTime, unixForInput } from '@/toolbox/tools/timestampInput'

describe('工具箱时间精度', () => {
  it.each(['1700000000', '1700000000000', '1700000000123', '1700000000001'])('本地时间往返 %s', (input) => {
    const ms = input.length === 13 ? Number(input) : Number(input) * 1000
    const text = formatTimeInput(ms, input.length === 13)
    expect(unixForInput(parseLocalTime(text)!.getTime(), text)).toBe(input)
    expect(parseLocalTime(isoLocal(ms))?.getTime()).toBe(ms)
  })
  it('不同偏移和 UTC 表示同一时刻', () => {
    for (const format of [
      '2023-11-15T06:13:20.123+08:00', '2023-11-14T22:13:20.123Z', '2023-11-14T17:13:20.123-0500',
    ]) expect(parseLocalTime(format)?.getTime()).toBe(1700000000123)
    expect(parseLocalTime('2024/2/29 10:09:08.1')?.getMilliseconds()).toBe(100)
  })
  it('拒绝非法日期和偏移，不作隐式归一化', () => {
    for (const input of ['2026-02-29 10:00', '2026-01-01T24:00Z', '2026-01-01T01:00+24:00', '2026-01-01T10:00:00.0001']) {
      expect(parseLocalTime(input)).toBeNull()
    }
  })
})
