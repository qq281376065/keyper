import { pad } from './timestamp'

/**
 * 公共日期时间选择器的纯逻辑：解析/格式化本地时间字符串、月份切换与月历网格。
 * 值格式沿用原生 datetime-local 约定（不带时区后缀），调用方无需改业务解析。
 */

export type DateTimeMode = 'date' | 'datetime'

export interface DateTimeParts {
  year: number
  /** 1-12 */
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export interface MonthView {
  year: number
  /** 1-12 */
  month: number
}

export interface MonthCell {
  year: number
  month: number
  day: number
  outside: boolean
}

export function datePartsFromDate(date: Date): DateTimeParts {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
  }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** 解析 date（YYYY-MM-DD）或 datetime（YYYY-MM-DDTHH:mm[:ss]）值；非法日期时间返回 null */
export function parseDateTimeValue(
  value: string,
  mode: DateTimeMode = 'datetime',
): DateTimeParts | null {
  const text = String(value ?? '').trim()
  if (mode === 'date') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
    if (!match) return null
    return validateParts(Number(match[1]), Number(match[2]), Number(match[3]), 0, 0, 0)
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text)
  if (!match) return null
  return validateParts(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] ?? '0'),
  )
}

function validateParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): DateTimeParts | null {
  if (year < 1000 || year > 9999) return null
  if (month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null
  }
  return { year, month, day, hour, minute, second }
}

export function formatDateTimeValue(
  parts: DateTimeParts,
  mode: DateTimeMode = 'datetime',
  withSeconds = true,
): string {
  const date = `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`
  if (mode === 'date') return date
  const time = `${pad(parts.hour)}:${pad(parts.minute)}${withSeconds ? `:${pad(parts.second)}` : ''}`
  return `${date}T${time}`
}

export function formatDateTimeDisplay(
  parts: DateTimeParts,
  mode: DateTimeMode = 'datetime',
  withSeconds = true,
): string {
  const date = `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`
  if (mode === 'date') return date
  return `${date} ${pad(parts.hour)}:${pad(parts.minute)}${withSeconds ? `:${pad(parts.second)}` : ''}`
}

export function shiftMonth(view: MonthView, delta: number): MonthView {
  const zeroBased = view.year * 12 + (view.month - 1) + delta
  const year = Math.floor(zeroBased / 12)
  const month = ((zeroBased % 12) + 12) % 12 + 1
  return { year, month }
}

/** 固定 42 格（6 行）的月历网格，周一起始；相邻月份以 outside 标记 */
export function monthCells(year: number, month: number): MonthCell[] {
  const first = new Date(year, month - 1, 1)
  const offset = (first.getDay() + 6) % 7
  const cells: MonthCell[] = []
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(year, month - 1, 1 - offset + index)
    const cellYear = date.getFullYear()
    const cellMonth = date.getMonth() + 1
    cells.push({
      year: cellYear,
      month: cellMonth,
      day: date.getDate(),
      outside: cellYear !== year || cellMonth !== month,
    })
  }
  return cells
}