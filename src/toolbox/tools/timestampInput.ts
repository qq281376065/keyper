import { fmtLocal, localParts, offsetText, pad } from '@/utils/timestamp'

/** 工具箱显式输入独立于数据库字段的时间戳推断。 */
export function parseLocalTime(text: string): Date | null {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(text.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second = '0', fraction = '', zone] = match
  const y = Number(year)
  const m = Number(month) - 1
  const d = Number(day)
  const h = Number(hour)
  const min = Number(minute)
  const sec = Number(second)
  const ms = Number(fraction.padEnd(3, '0'))
  // 显式时区先按 UTC 检查公历日期，避免本机夏令时影响其他时区。
  const date = new Date(0)
  date.setUTCFullYear(y, m, d)
  date.setUTCHours(h, min, sec, ms)
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d ||
    h > 23 || min > 59 || sec > 59) return null
  if (!zone) {
    date.setFullYear(y, m, d)
    date.setHours(h, min, sec, ms)
    if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d ||
      date.getHours() !== h || date.getMinutes() !== min) return null
    return date
  }
  if (zone.toUpperCase() === 'Z') return date
  const zh = Number(zone.slice(1, 3))
  const zm = Number(zone.slice(-2))
  if (zh > 23 || zm > 59) return null
  return new Date(date.getTime() - (zone[0] === '-' ? -1 : 1) * (zh * 60 + zm) * 60_000)
}

export function formatTimeInput(ms: number, precise = ms % 1000 !== 0): string {
  const text = fmtLocal(ms) + (precise ? '.' + pad(new Date(ms).getMilliseconds(), 3) : '')
  // 夏令时结束的重复小时，补上时区才能往返到同一时刻。
  if (parseLocalTime(text)?.getTime() !== ms) return text + offsetText(localParts(ms).offset).slice(3)
  return text
}

export function isoLocal(ms: number): string {
  const local = fmtLocal(ms).replace(' ', 'T')
  const fraction = ms % 1000 === 0 ? '' : '.' + pad(new Date(ms).getMilliseconds(), 3)
  return local + fraction + offsetText(localParts(ms).offset).slice(3)
}

/** 带小数秒时按毫秒输出，包括用户显式输入的 .000。 */
export function unixForInput(ms: number, text: string): string {
  return String(text.includes('.') || ms % 1000 !== 0 ? ms : Math.floor(ms / 1000))
}
