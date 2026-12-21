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

/** 仅用 Hash 字段名排除常见的编号、金额或时长。ZSet 的键名无法说明分数或成员的单位。 */
const NON_TIME = /(?:^|[^a-z])(?:ids?|uid|sku|phone|mobile|number|count|total|amount|price|balance|size|duration|ttl|rank|points|code)(?:[^a-z]|$)|编号|編號|订单号|訂單號|金额|金額|价格|價格|计数|計數|数量|數量|手机号|手機號|时长|時長/

export function isNonTimeField(name: string): boolean {
  const words = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
  return NON_TIME.test(words)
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
