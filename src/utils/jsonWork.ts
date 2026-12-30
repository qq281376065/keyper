import { parse, stringify } from 'lossless-json'
import { buildJsonTree, type JsonTreeResult } from './jsonTree'
import { prettyJson } from './jsonText'

export const LARGE_TEXT = 256 * 1024

export interface StreamFields {
  action: 'stream'
  text: string | null
  fields: Array<{ field: string; value: string }> | null
}

export type JsonJob =
  | { action: 'stream'; text: string; command?: boolean }
  | { action: 'tree' | 'valueTree'; text: string; limit: number }
  | { action: 'format'; text: string; indent: number | '\t'; document?: boolean }
  | { action: 'search'; rows: string[]; keyword: string; sensitive?: boolean; regex?: boolean }

export type JsonReply =
  | StreamFields
  | { action: 'valueTree'; result: JsonTreeResult }
  | { action: 'tree'; data: unknown; count: number }
  | { action: 'format'; ok: boolean; text: string }
  | { action: 'search'; indices: number[] }
  | { action: 'error'; message: string }

export const DUPLICATE_JSON_KEYS = 'duplicate-json-keys'

// Electron 支持 JSON.parse 的 source 和 JSON.rawJSON。装箱字符串经 Worker
// 结构化克隆仍可与用户的普通字符串、对象区分，仅用于无法按原文往返的数字。
export function parseToolDocument(text: string): unknown {
  let keys = 0
  const data = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) keys += Object.keys(value).length
    if (typeof value === 'number' && context?.source && String(value) !== context.source) {
      return new String(context.source)
    }
    return value
  })
  // 每个对象字段恰有一个字符串外的冒号。比较字段总数也覆盖转义后同名及同值重复。
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ':') keys--
    else if (text[i] === '"') {
      while (++i < text.length && text[i] !== '"') {
        if (text.charCodeAt(i) === 92) i++
      }
    }
  }
  if (keys !== 0) throw new SyntaxError(DUPLICATE_JSON_KEYS)
  return data
}

export function stringifyToolDocument(value: unknown, indent?: number): string {
  const json = JSON as JSON & { rawJSON: (text: string) => unknown }
  return JSON.stringify(value, (_key, part: unknown) =>
    part instanceof String ? json.rawJSON(String(part)) : part, indent)
}

export function processJson(job: JsonJob): JsonReply {
  try {
    if (job.action === 'stream') {
      const raw = job.text.trim()
      const formatted = prettyJson(raw)
      let fields: StreamFields['fields'] = null
      if (formatted.ok && (raw.startsWith('{') || job.command)) {
        const obj = parse(raw) as Record<string, unknown>
        fields = Object.entries(obj).map(([field, value]) => ({
          field, value: typeof value === 'string' ? value : stringify(value) ?? '',
        }))
      } else if (!formatted.ok && !raw.startsWith('{')) {
        const pairs = raw.split(/\s+/)
        if (pairs.length > 1 && pairs.every(part => /^[^\s=]+=/.test(part))) {
          fields = pairs.map(part => {
            const eq = part.indexOf('=')
            return { field: part.slice(0, eq), value: part.slice(eq + 1) }
          })
        }
      }
      if (job.command) {
        const text = formatted.ok && fields ? fields.map(({ field, value }) =>
          [field, value].map(item => JSON.stringify(item)).join(' ')).join(' ') : job.text
        return { action: 'stream', text, fields: null }
      }
      return { action: 'stream', text: formatted.ok ? formatted.text : null, fields }
    }
    if (job.action === 'search') {
      const pattern = job.regex ? new RegExp(job.keyword, job.sensitive ? '' : 'i') : null
      const needle = job.sensitive ? job.keyword : job.keyword.toLowerCase()
      const indices: number[] = []
      job.rows.forEach((row, i) => {
        if (pattern ? pattern.test(row) : (job.sensitive ? row : row.toLowerCase()).includes(needle)) indices.push(i)
      })
      return { action: 'search', indices }
    }
    if (job.action === 'format') {
      const result = prettyJson(job.text, job.indent)
      if (job.document && !result.ok) {
        // 查看器还接受独立的字符串、数字和布尔值。校验但不改写原始字面量。
        const raw = job.text.trim()
        JSON.parse(raw)
        if (raw[0] !== '[' && raw[0] !== '{') return { action: 'format', ok: true, text: raw }
      }
      return { action: 'format', ok: result.ok, text: result.ok ? result.text : '' }
    }
    const data = JSON.parse(job.text)
    // 超限时不把整棵对象树复制回渲染进程。限制深度以保护查看器的递归建树。
    const limit = job.limit
    let count = 0
    function visit(value: unknown, depth: number): boolean {
      if (++count > limit || depth > 512) return false
      if (value && typeof value === 'object') {
        for (const key in value) {
          if (Object.hasOwn(value, key) && !visit((value as Record<string, unknown>)[key], depth + 1)) return false
        }
      }
      return true
    }
    if (!visit(data, 0)) return { action: 'tree', data: null, count: -1 }
    // 值区以原文重建无损数字，避免把 JSON.parse 的舍入结果当作真实数据展示。
    if (job.action === 'valueTree') return { action: 'valueTree', result: buildJsonTree(job.text) }
    return { action: 'tree', data: parseToolDocument(job.text), count }
  } catch (error) {
    return { action: 'error', message: error instanceof Error ? error.message : String(error) }
  }
}
