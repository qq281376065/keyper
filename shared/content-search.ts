import { CONTENT_SEARCH_SNIPPET_RADIUS } from './limits'

/**
 * 把用户输入的前缀转成字面量 SCAN MATCH 模式。
 * Redis glob 的 * ? [ ] \ 需要转义，否则用户输入 PARTY:[ 等会被当成模式语法。
 */
export function escapeGlobLiteral(text: string): string {
  return text.replace(/[\\*?[\]]/g, '\\$&')
}

export function buildPrefixPattern(prefix: string): string {
  const trimmed = prefix.trim()
  return trimmed ? `${escapeGlobLiteral(trimmed)}*` : '*'
}

export function keywordIndex(text: string, keywordLower: string): number {
  if (!keywordLower) return -1
  return text.toLowerCase().indexOf(keywordLower)
}

export function matchesKeyword(text: string, keywordLower: string): boolean {
  return keywordIndex(text, keywordLower) >= 0
}

/**
 * 提取关键字附近的一行片段：压缩空白、裁掉无关首尾并加省略号。
 * 前后各保留 radius 个字符（含关键字本身）。未命中返回 null。
 */
export function buildContentSnippet(
  text: string,
  keyword: string,
  radius: number = CONTENT_SEARCH_SNIPPET_RADIUS,
): string | null {
  const keywordLower = keyword.toLowerCase()
  const raw = String(text ?? '')
  const idx = keywordIndex(raw, keywordLower)
  if (idx < 0) return null
  const start = Math.max(0, idx - radius)
  const end = Math.min(raw.length, idx + keyword.length + radius)
  const body = raw.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${body}${end < raw.length ? '…' : ''}`
}