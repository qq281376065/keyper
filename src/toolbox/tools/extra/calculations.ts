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
