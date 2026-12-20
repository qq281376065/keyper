export const decimalUnits = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export const binaryUnits = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
function factor(unit: string) {
  const power = decimalUnits.indexOf(unit)
  if (power >= 0) return 1000n ** BigInt(power)
  return 1024n ** BigInt(binaryUnits.indexOf(unit))
}

// All denominators contain only factors of 2 and 5, so long division terminates.
export function capacity(value: string, unit: string, to: string) {
  if (!/^(?:\d{1,30}(?:\.\d{0,12})?|\.\d{1,12})$/.test(value.trim())) return null
  const [whole, fraction = ''] = value.trim().split('.')
  const numerator = BigInt(whole + fraction) * factor(unit)
  const denominator = 10n ** BigInt(fraction.length) * factor(to)
  let result = String(numerator / denominator)
  let remainder = numerator % denominator
  if (remainder) result += '.'
  while (remainder) {
    remainder *= 10n
    result += String(remainder / denominator)
    remainder %= denominator
  }
  return result
}

export function localDate(ms: number) {
  const date = new Date(ms)
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}

function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const map: Record<string, number> = {}
  for (const part of parts) if (part.type !== 'literal') map[part.type] = Number(part.value)
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour, map.minute, map.second)
  return asUtc - ms
}

/**
 * 将 datetime-local 字符串按指定 IANA 时区解释为时间戳（毫秒）。
 * 未传时区或时区非法时退回浏览器本地时区；不存在的本地时间（夏令时跳变）返回 NaN。
 */
export function parseZonedDateTime(value: string, timeZone?: string): number {
  if (!value) return NaN
  if (!timeZone) return Date.parse(value)
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
  } catch {
    return Date.parse(value)
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(value)
  if (!match) return NaN
  const [, ys, mos, ds, hs, mis, ss] = match
  const y = Number(ys)
  const mo = Number(mos)
  const d = Number(ds)
  const h = Number(hs)
  const mi = Number(mis)
  const s = ss === undefined ? 0 : Number(ss)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return NaN
  const wallUtc = Date.UTC(y, mo - 1, d, h, mi, s)
  const check = new Date(wallUtc)
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  )
    return NaN
  let guess = wallUtc
  for (let i = 0; i < 4; i++) {
    const offset = zoneOffsetMs(guess, timeZone)
    const next = wallUtc - offset
    if (next === guess) break
    guess = next
  }
  // 校验回读的本地时间与输入一致（排除夏令时缺口）
  const offset = zoneOffsetMs(guess, timeZone)
  const actual = new Date(guess + offset)
  if (
    actual.getUTCFullYear() !== y ||
    actual.getUTCMonth() !== mo - 1 ||
    actual.getUTCDate() !== d ||
    actual.getUTCHours() !== h ||
    actual.getUTCMinutes() !== mi ||
    actual.getUTCSeconds() !== s
  )
    return NaN
  return guess
}
export function expiry(now: number, deadline: number, key: string) {
  const ms = deadline - now
  if (
    !Number.isSafeInteger(ms) ||
    ms <= 0 ||
    deadline > 253402300799999 ||
    !key ||
    /[\x00-\x1f\x7f]/.test(key)
  )
    return null
  const target = JSON.stringify(key)
  const seconds = Math.ceil(ms / 1000)
  const commands: [string, string][] = [
    ['EXPIRE', 'EXPIRE ' + target + ' ' + seconds],
    ['PEXPIRE', 'PEXPIRE ' + target + ' ' + ms],
    ['EXPIREAT', 'EXPIREAT ' + target + ' ' + Math.ceil(deadline / 1000)],
    ['PEXPIREAT', 'PEXPIREAT ' + target + ' ' + deadline],
  ]
  return { ms, seconds, commands }
}
