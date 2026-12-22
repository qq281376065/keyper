import { describe, expect, it } from 'vitest'
import {
  formatDateTimeDisplay,
  formatDateTimeValue,
  monthCells,
  parseDateTimeValue,
  shiftMonth,
} from '@/utils/dateTimePicker'

describe('dateTimePicker helpers', () => {
  it('解析与格式化 date / datetime，并校验闰年与非法日期', () => {
    expect(parseDateTimeValue('2026-12-22', 'date')).toEqual({
      year: 2026,
      month: 12,
      day: 22,
      hour: 0,
      minute: 0,
      second: 0,
    })
    expect(parseDateTimeValue('2026-12-22T09:05:07')).toEqual({
      year: 2026,
      month: 12,
      day: 22,
      hour: 9,
      minute: 5,
      second: 7,
    })
    expect(parseDateTimeValue('2026-12-22 09:05')).toMatchObject({ hour: 9, minute: 5, second: 0 })
    expect(parseDateTimeValue('2026-02-30')).toBeNull()
    expect(parseDateTimeValue('2026-13-01')).toBeNull()
    expect(parseDateTimeValue('2026-12-22T24:00:00')).toBeNull()
    expect(parseDateTimeValue('2024-02-29', 'date')).not.toBeNull()

    const parts = { year: 2026, month: 12, day: 22, hour: 9, minute: 5, second: 7 }
    expect(formatDateTimeValue(parts, 'datetime', true)).toBe('2026-12-22T09:05:07')
    expect(formatDateTimeValue(parts, 'datetime', false)).toBe('2026-12-22T09:05')
    expect(formatDateTimeValue(parts, 'date', true)).toBe('2026-12-22')
    expect(formatDateTimeDisplay(parts, 'datetime', true)).toBe('2026-12-22 09:05:07')
    expect(formatDateTimeDisplay(parts, 'date', true)).toBe('2026-12-22')
  })

  it('月份切换跨年，月历固定 42 格且周一起始', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 })
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 })
    expect(shiftMonth({ year: 2026, month: 6 }, -14)).toEqual({ year: 2025, month: 4 })

    const cells = monthCells(2026, 12)
    expect(cells).toHaveLength(42)
    expect(cells[0]).toEqual({ year: 2026, month: 11, day: 30, outside: true })
    expect(cells.filter((cell) => !cell.outside)).toHaveLength(31)
    expect(cells[41]).toEqual({ year: 2027, month: 1, day: 10, outside: true })
  })
})