/**
 * 值 → 文本 / 命令 的纯函数（复制键值、复制命令共用）。
 *
 * 键栏的右键菜单与收藏页的右键菜单需要同一套口径：两处复制出来的内容必须
 * 完全一致，否则同一条命令在两个入口给出不同结果。抽成纯函数后也可直接单测。
 */
import type { ZsetEntry } from '@shared/types'
import { formatZsetEntriesText, quoteRedisCliArg } from '@/utils/valueTransfer'

/** 判断是否为结构化 zset 记录数组 */
function isZsetEntries(value: unknown[]): value is ZsetEntry[] {
  return value.length > 0 && value.every((item) => item && typeof item === 'object' && 'member' in item)
}

/** 把各类值序列化为可粘贴文本 */
export function valueAsText(value: unknown, type: string): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    // zset 的结构化记录只在展示/导出时组装为 "member :: score"
    if (type === 'zset' && isZsetEntries(value)) return formatZsetEntriesText(value)
    // stream 的 id :: fields 原样保留分隔符
    return value.join('\n')
  }
  if (typeof value === 'object') {
    if (type === 'hash') {
      return Object.entries(value as Record<string, string>)
        .map(([field, val]) => `${field}=${val}`)
        .join('\n')
    }
    return JSON.stringify(value, null, 2)
  }
  return String(value)
}

/**
 * 按键类型生成对应的读取命令。
 * 只生成**读取类**命令（不生成删除等高危命令，避免误粘贴执行）。
 * type 未知时退化为 TYPE + TTL：只查元信息，不会误改数据。
 */
export function buildRedisCommand(key: string, type: string | null): string {
  const name = /[\s"'\\]/.test(key) ? quoteRedisCliArg(key) : key
  const byType: Record<string, string> = {
    string: `GET ${name}`,
    hash: `HGETALL ${name}`,
    list: `LRANGE ${name} 0 -1`,
    set: `SMEMBERS ${name}`,
    zset: `ZRANGE ${name} 0 -1 WITHSCORES`,
    stream: `XRANGE ${name} - +`,
  }
  return `${(type ? byType[type] : undefined) ?? `TYPE ${name}`}\nTTL ${name}`
}
