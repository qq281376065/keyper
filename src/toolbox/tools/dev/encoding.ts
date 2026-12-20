/* ==========================================================================
 * 编码转换引擎：URL 编解码 / Unicode (JS) 编解码 / JS 字符串转义与去转义。
 * 纯函数、零依赖，错误返回具体位置方便界面定位提示。
 * ========================================================================== */

export type EncodingMode = 'url' | 'unicode' | 'escape'
export type EncodingDirection = 'encode' | 'decode'

export type EncodingErrorKind =
  | 'urlEncodeFailed'
  | 'urlInvalidEscape'
  | 'urlInvalidUtf8'
  | 'unicodeInvalidEscape'
  | 'unicodeOutOfRange'
  | 'escapeInvalidUnicode'
  | 'escapeInvalidHex'

export interface EncodingError {
  kind: EncodingErrorKind
  /** 1-based character position in the source string */
  index: number
  /** Nearby text for invalid % escapes */
  around?: string
}

export type EncodingResult =
  | { ok: true; text: string }
  | { ok: false; error: EncodingError }

function urlEncode(text: string): EncodingResult {
  try {
    return { ok: true, text: encodeURIComponent(text) }
  } catch {
    return { ok: false, error: { kind: 'urlEncodeFailed', index: 1 } }
  }
}

function urlDecode(text: string): EncodingResult {
  let bad = -1
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === '%') {
      if (i + 2 >= text.length || !/^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
        bad = i
        break
      }
      i += 2
    }
  }
  if (bad >= 0) {
    return {
      ok: false,
      error: {
        kind: 'urlInvalidEscape',
        index: bad + 1,
        around: text.slice(Math.max(0, bad - 2), bad + 4),
      },
    }
  }
  try {
    return { ok: true, text: decodeURIComponent(text) }
  } catch {
    const firstPct = text.indexOf('%')
    return { ok: false, error: { kind: 'urlInvalidUtf8', index: firstPct + 1 } }
  }
}

function unicodeEncode(text: string): EncodingResult {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 128) {
      out += text[i]
      continue
    }
    const high = code.toString(16).padStart(4, '0')
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const lo = text.charCodeAt(i + 1)
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        out += `\\u${high}\\u${lo.toString(16).padStart(4, '0')}`
        i++
      } else {
        out += `\\u${high}`
      }
    } else {
      out += `\\u${high}`
    }
  }
  return { ok: true, text: out }
}

function unicodeDecode(text: string): EncodingResult {
  let out = ''
  let i = 0

  const parseCp = (slice: string): { cp: number; len: number } | -1 | null => {
    const m = slice.match(/^\\u\{([0-9a-fA-F]{1,6})\}|^\\u([0-9a-fA-F]{4})/)
    if (!m) return null
    const cp = m[1] ? parseInt(m[1], 16) : parseInt(m[2], 16)
    if (cp > 0x10ffff) return -1
    return { cp, len: m[0].length }
  }

  while (i < text.length) {
    if (text.charAt(i) === '\\' && text.charAt(i + 1) === 'u') {
      const parsed = parseCp(text.slice(i))
      if (parsed === null) {
        return { ok: false, error: { kind: 'unicodeInvalidEscape', index: i + 1 } }
      }
      if (parsed === -1) {
        return { ok: false, error: { kind: 'unicodeOutOfRange', index: i + 1 } }
      }
      let cp = parsed.cp
      let len = parsed.len
      if (cp >= 0xd800 && cp <= 0xdbff) {
        const next = parseCp(text.slice(i + len))
        if (next && next !== -1 && next.cp >= 0xdc00 && next.cp <= 0xdfff) {
          cp = 0x10000 + (cp - 0xd800) * 0x400 + (next.cp - 0xdc00)
          len += next.len
        }
      }
      out += String.fromCodePoint(cp)
      i += len
      continue
    }
    out += text.charAt(i)
    i++
  }
  return { ok: true, text: out }
}

function jsEscape(text: string): EncodingResult {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    const code = text.charCodeAt(i)
    if (ch === '\\') out += '\\\\'
    else if (ch === "'") out += "\\'"
    else if (ch === '"') out += '\\"'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += ch
  }
  return { ok: true, text: out }
}

const JS_SHORT_ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  "'": "'",
  '"': '"',
  '\\': '\\',
  '/': '/',
  0: '\0',
  b: '\b',
  f: '\f',
  v: '\v',
}

function jsUnescape(text: string): EncodingResult {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text.charAt(i) === '\\' && i + 1 < text.length) {
      const e = text.charAt(i + 1)
      if (JS_SHORT_ESCAPES[e] !== undefined) {
        out += JS_SHORT_ESCAPES[e]
        i += 2
        continue
      }
      if (e === 'u') {
        const hex = text.slice(i + 2, i + 6)
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16))
          i += 6
          continue
        }
        return { ok: false, error: { kind: 'escapeInvalidUnicode', index: i + 1 } }
      }
      if (e === 'x') {
        const hex = text.slice(i + 2, i + 4)
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16))
          i += 4
          continue
        }
        return { ok: false, error: { kind: 'escapeInvalidHex', index: i + 1 } }
      }
      out += text.charAt(i) + e
      i += 2
      continue
    }
    out += text.charAt(i)
    i++
  }
  return { ok: true, text: out }
}

export function runEncoding(
  mode: EncodingMode,
  direction: EncodingDirection,
  input: string,
): EncodingResult {
  if (input === '') return { ok: true, text: '' }
  if (mode === 'url') return direction === 'encode' ? urlEncode(input) : urlDecode(input)
  if (mode === 'unicode') return direction === 'encode' ? unicodeEncode(input) : unicodeDecode(input)
  return direction === 'encode' ? jsEscape(input) : jsUnescape(input)
}

/** UTF-8 字节长度（用于侧栏统计） */
export function utf8ByteLength(text: string): number {
  return text === '' ? 0 : new TextEncoder().encode(text).length
}