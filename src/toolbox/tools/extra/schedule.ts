import { Cron } from 'croner'
import cronstrue from 'cronstrue'
import 'cronstrue/locales/zh_CN'
import 'cronstrue/locales/zh_TW'

const FIELD_RANGES: Array<[number, number]> = [
  [0, 59], // second
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week
]

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

function parseAtom(token: string, min: number, max: number, names: string[] | null): number | null {
  const upper = token.toUpperCase()
  if (names) {
    const idx = names.indexOf(upper)
    if (idx >= 0) {
      const value = idx + (names === MONTH_NAMES ? 1 : 0)
      return value >= min && value <= max ? value : null
    }
  }
  if (!/^\d+$/.test(token)) return null
  const value = Number(token)
  return value >= min && value <= max ? value : null
}

function fieldValid(raw: string, rangeIndex: number): boolean {
  const [min, max] = FIELD_RANGES[rangeIndex]
  const names = rangeIndex === 4 ? MONTH_NAMES : rangeIndex === 5 ? DOW_NAMES : null
  for (const part of raw.split(',')) {
    if (!part) return false
    const [base, step, extra] = part.split('/')
    if (extra !== undefined) return false
    if (step !== undefined) {
      const stepNumber = /^\d+$/.test(step) ? Number(step) : 0
      if (!/^\d+$/.test(step) || stepNumber < 1 || stepNumber > max - min + 1) return false
    }
    if (base === '*') continue
    if (base.includes('-')) {
      const [from, to, more] = base.split('-')
      if (more !== undefined) return false
      const start = parseAtom(from, min, max, names)
      const end = parseAtom(to, min, max, names)
      if (start === null || end === null || start > end) return false
    } else if (parseAtom(base, min, max, names) === null) {
      return false
    }
  }
  return true
}

/**
 * 返回出错字段在 6 段规范顺序（秒 分 时 日 月 周）中的下标；无法判断时返回 null。
 * 5 段式缺少秒字段，所以下标从 1 开始。
 */
export function cronFieldErrorIndex(expression: string): number | null {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5 && fields.length !== 6) return null
  const offset = fields.length === 6 ? 0 : 1
  for (let i = 0; i < fields.length; i++) {
    if (!/^[A-Za-z0-9*,/-]+$/.test(fields[i])) return i + offset
    if (!fieldValid(fields[i], i + offset)) return i + offset
  }
  return null
}

export interface SchedulePlan {
  description: string
  dates: Date[]
  timezone: string | null
}

export function schedule(
  expression: string,
  locale: string,
  from: Date,
  timeZone?: string,
  count = 10,
): SchedulePlan | null {
  const pattern = expression.trim().replace(/\s+/g, ' ')
  if (
    pattern.length > 200 ||
    ![5, 6].includes(pattern.split(' ').length) ||
    !/^[a-zA-Z0-9 *,/-]+$/.test(pattern)
  )
    return null
  try {
    const timer = new Cron(pattern, {
      paused: true,
      legacyMode: true,
      ...(timeZone ? { timezone: timeZone } : {}),
    })
    const safeCount = Math.max(1, Math.min(100, Math.round(count)))
    const dates = timer.nextRuns(safeCount, from)
    if (!dates.length) return null
    const description = cronstrue.toString(pattern, {
      locale: locale.replace('-', '_'),
      use24HourTimeFormat: true,
    })
    return { description, dates, timezone: timeZone ?? null }
  } catch {
    return null
  }
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** 按指定时区格式化日期时间为 YYYY-MM-DD HH:mm:ss */
export function formatZoned(ms: number, timeZone: string, withSeconds = true): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms))
    const map: Record<string, string> = {}
    for (const part of parts) if (part.type !== 'literal') map[part.type] = part.value
    const date = `${map.year}-${map.month}-${map.day}`
    const time = withSeconds
      ? `${map.hour}:${map.minute}:${map.second}`
      : `${map.hour}:${map.minute}`
    return `${date} ${time}`
  } catch {
    return ''
  }
}

/** 时区偏移标签，例如 UTC+8 / UTC-05:00 */
export function timeZoneOffsetLabel(ms: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date(ms))
    const name = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
    if (!name) return ''
    return name.replace(/^GMT/i, 'UTC').replace(/^UTC$/, 'UTC+0')
  } catch {
    return ''
  }
}

/** 毫秒倒计时，例如 01:02:03 或 2d 01:02:03 */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return '00:00:00'
  const totalSeconds = Math.floor(ms / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const clock = [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':')
  return days > 0 ? `${days}d ${clock}` : clock
}

/** 组装 crontab 行（5 段式 + 命令）；6 段式保持原样（含秒，取决于 cron 实现） */
export function crontabLine(expression: string, command: string): string {
  return `${expression.trim()} ${command.trim()}`.trim()
}