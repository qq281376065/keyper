export function pad(n: number, len = 2): string {
  return String(n).padStart(len, '0')
}

export function localParts(ms: number) {
  const d = new Date(ms)
  return {
    y: d.getFullYear(),
    mo: d.getMonth() + 1,
    d: d.getDate(),
    h: d.getHours(),
    mi: d.getMinutes(),
    s: d.getSeconds(),
    dow: d.getDay(),
    offset: -d.getTimezoneOffset(),
  }
}

export function fmtLocal(ms: number): string {
  const p = localParts(ms)
  return `${p.y}-${pad(p.mo)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`
}

export function offsetText(offsetMin: number): string {
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** Redis 没有时间戳类型。只在名称也有时间语义时提示，避免把编号、金额或时长当成日期。 */
const NON_TIME = /(?:^|[^a-z])(?:ids?|uid|sku|phone|mobile|number|count|total|amount|price|balance|size|duration|ttl|rank|points|code)(?:[^a-z]|$)|编号|編號|订单号|訂單號|金额|金額|计数|計數|数量|數量|手机号|手機號|时长|時長/
const TIME_NAME = /(?:^|[^a-z])(?:timestamps?|time|ts|epoch|unix|datetime|date|expires?|expiry|expiration|deadline|ctime|mtime|atime|utime|scheduled|created|updated|deleted|modified|lastlogin|logintime|createtime|updatetime|expiretime)(?:[^a-z]|$)|(?:^|[^a-z])(?:login|logout|sent|ends?|starts?|run|paid|publish|seen|valid|refresh|access)_at(?:[^a-z]|$)|时间|時間|日期|到期|过期时刻|過期時刻/

export function hasTimeName(name: string): boolean {
  const words = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
  return !NON_TIME.test(words) && TIME_NAME.test(words)
}

const END_MS = Date.UTC(2100, 0, 1)

/** 完整的 10 位 Unix 秒或 13 位 Unix 毫秒；不 trim、不取整、不解析嵌套内容。 */
export function unixMillis(raw: string): number | null {
  if (raw.length !== 10 && raw.length !== 13) return null
  if (!/^[1-9][0-9]+$/.test(raw)) return null
  const ms = Number(raw) * (raw.length === 10 ? 1000 : 1)
  // 最小的 10 位秒和 13 位毫秒均落在 2001 年，已满足 2000 年下界。
  return ms < END_MS ? ms : null
}
