/**
 * JSON 美化。
 * 仅在文本确实是合法 JSON 时返回缩进后的结果，否则原样返回并标记 ok=false，
 * 避免把普通字符串误格式化成不可读的样子。
 */
export function prettyJson(text: string, indent: number | '\t' = 2): { ok: boolean; text: string } {
  const trimmed = text.trim()
  const looksLikeJson =
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  if (!looksLikeJson) return { ok: false, text }

  try {
    // 只验证语法，绝不把 JS 数值写回。仅替换字符串外的空白，保留重复字段、
    // 原始数字（含指数、负零）、转义、字段顺序及 __proto__。
    JSON.parse(trimmed)
    const unit = indent === '\t' ? indent : ' '.repeat(Math.max(0, Math.min(10, indent)))
    // 顺序扫描，跳过完整字符串。超长字符串用重复分组正则匹配会耗尽回溯栈。
    let output = ''
    let depth = 0
    const line = () => unit ? '\n' + unit.repeat(depth) : ''
    for (let i = 0; i < trimmed.length;) {
      const ch = trimmed[i++]!
      if (ch <= ' ') continue
      if (ch === '"') {
        const start = i - 1
        while (i < trimmed.length) {
          const code = trimmed.charCodeAt(i++)
          if (code === 34) break
          if (code === 92) i++
        }
        output += trimmed.slice(start, i)
      } else if (ch === '{' || ch === '[') {
        output += ch
        while (trimmed[i]! <= ' ') i++
        if (trimmed[i] === '}' || trimmed[i] === ']') output += trimmed[i++]
        else { depth++; output += line() }
      } else if (ch === '}' || ch === ']') {
        depth--
        output += line() + ch
      } else if (ch === ',') output += ',' + line()
      else if (ch === ':') output += unit ? ': ' : ':'
      else output += ch
      if (output.length > 64 * 1024 * 1024) return { ok: false, text }
    }
    return { ok: true, text: output }
  } catch {
    return { ok: false, text }
  }
}
