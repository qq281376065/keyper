/* 开发工具箱第一版公共处理内核：纯函数，不依赖 React / DOM（除 XML / Markdown 视图使用 DOMParser） */

/* ==========================================================================
 * Base64 / 十六进制 / 字符编码
 * ========================================================================== */

export type DevCharset = 'utf-8' | 'utf-16le' | 'latin1' | 'gbk'
export type DevBytesFormat = 'base64' | 'hex'

export function bytesToBase64(bytes: Uint8Array): string {
  // 必须是 3 的倍数，否则分段 btoa 会在中间插入 = 填充并破坏后续编码
  const CH = 32766
  let out = ''
  for (let i = 0; i < bytes.length; i += CH) {
    const chunk = bytes.subarray(i, i + CH)
    let str = ''
    for (let j = 0; j < chunk.length; j++) str += String.fromCharCode(chunk[j])
    out += btoa(str)
  }
  return out
}

export function base64ToBytes(input: string): Uint8Array {
  const raw = input.replace(/[\s\r\n]/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const s = raw.replace(/=+$/, '')
  if (!s) return new Uint8Array()
  if (!/^[A-Za-z0-9+/]+$/.test(s)) throw new Error('badBase64')
  let padded = s
  while (padded.length % 4) padded += '='
  if (padded.length % 4 !== 0) throw new Error('badBase64')
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16)
  return out
}

export function hexToBytes(input: string): Uint8Array {
  const s = input.replace(/[^0-9a-fA-F]/g, '')
  if (!s || s.length % 2 !== 0) throw new Error('badHex')
  const out = new Uint8Array(s.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16)
  return out
}

function encodeTextBytes(text: string, charset: DevCharset): Uint8Array {
  if (charset === 'utf-8') return new TextEncoder().encode(text)
  if (charset === 'latin1') {
    const out = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
    return out
  }
  if (charset === 'utf-16le') {
    const out = new Uint8Array(text.length * 2)
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      out[i * 2] = code & 0xff
      out[i * 2 + 1] = code >> 8
    }
    return out
  }
  throw new Error('gbkEncode')
}

function decodeTextBytes(bytes: Uint8Array, charset: DevCharset): string {
  if (charset === 'latin1') {
    let out = ''
    const CH = 0x8000
    for (let i = 0; i < bytes.length; i += CH) {
      out += String.fromCharCode(...bytes.subarray(i, i + CH))
    }
    return out
  }
  if (charset === 'utf-16le') {
    let out = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8))
    }
    return out
  }
  const label = charset === 'gbk' ? 'gbk' : 'utf-8'
  return new TextDecoder(label).decode(bytes)
}

export interface Base64Options {
  mode: 'encode' | 'decode' | 'auto'
  format: DevBytesFormat
  charset: DevCharset
  wrap: 0 | 64 | 76
  urlSafe: boolean
  noPadding: boolean
  ignoreWhitespace: boolean
}

export type Base64Result =
  | { ok: true; out: string; bytesIn: number; bytesOut: number; mode: 'encode' | 'decode' }
  | { ok: false; error: string }

function wrapText(text: string, size: number): string {
  if (!size) return text
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size))
  return chunks.join('\n')
}

function encodeBytes(bytes: Uint8Array, opt: Base64Options): string {
  if (opt.format === 'hex') return wrapText(bytesToHex(bytes), opt.wrap)
  let out = bytesToBase64(bytes)
  if (opt.urlSafe) out = out.replace(/\+/g, '-').replace(/\//g, '_')
  if (opt.noPadding) out = out.replace(/=+$/, '')
  return wrapText(out, opt.wrap)
}

function decodeBytes(text: string, opt: Base64Options): Uint8Array {
  if (opt.format === 'hex') {
    const cleaned = opt.ignoreWhitespace ? text.replace(/\s/g, '') : text.replace(/[\r\n]/g, '').trim()
    return hexToBytes(cleaned)
  }
  const src = opt.ignoreWhitespace ? text : text.replace(/[\r\n]/g, '').trim()
  return base64ToBytes(src)
}

export function runBase64(text: string, opt: Base64Options): Base64Result {
  const raw = text
  if (!raw.trim()) return { ok: false, error: 'empty' }
  let mode = opt.mode
  if (mode === 'auto') {
    let looksDecodable = false
    try {
      if (opt.format === 'hex') {
        const hex = raw.replace(/\s/g, '')
        looksDecodable = hex.length >= 2 && hex.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(hex)
      } else if (opt.format === 'base64') {
        const clean = raw.replace(/\s/g, '')
        looksDecodable = clean.length >= 4 && /^[A-Za-z0-9+/=\-_]+$/.test(clean)
      }
    } catch {
      looksDecodable = false
    }
    mode = looksDecodable ? 'decode' : 'encode'
  }
  try {
    if (mode === 'encode') {
      const bytes = encodeTextBytes(raw, opt.charset)
      const out = encodeBytes(bytes, opt)
      return { ok: true, out, bytesIn: bytes.length, bytesOut: out.length, mode }
    }
    const bytes = decodeBytes(raw, opt)
    const out = decodeTextBytes(bytes, opt.charset)
    return { ok: true, out, bytesIn: raw.length, bytesOut: bytes.length, mode }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'failed'
    return { ok: false, error: msg }
  }
}

/* ==========================================================================
 * 进制转换（2–36，任意精度）
 * ========================================================================== */

export const RADIX_BASES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 20, 24, 32, 36] as const
const RADIX_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const RADIX_PREFIX: Record<number, string> = { 2: '0b', 8: '0o', 16: '0x' }

export interface RadixOptions {
  upper: boolean
  prefix: boolean
  group: boolean
}

export type RadixResult =
  | { ok: true; out: string; lines: number; bits: number }
  | { ok: false; line: number; char: string; base: number }

function formatBaseInt(value: bigint, base: number, opt: RadixOptions): string {
  if (value === 0n) return opt.prefix ? (RADIX_PREFIX[base] ?? '') + '0' : '0'
  let n = value < 0n ? -value : value
  let out = ''
  const bigBase = BigInt(base)
  while (n > 0n) {
    const digit = Number(n % bigBase)
    out = RADIX_DIGITS[digit] + out
    n /= bigBase
  }
  if (opt.upper) out = out.toUpperCase()
  if (opt.group) {
    const size = base === 10 ? 3 : 4
    const chunks: string[] = []
    for (let i = out.length; i > 0; i -= size) chunks.unshift(out.slice(Math.max(0, i - size), i))
    out = chunks.join(' ')
  }
  if (opt.prefix) out = (RADIX_PREFIX[base] ?? '') + out
  return (value < 0n ? '-' : '') + out
}

export function convertRadix(
  text: string,
  from: number,
  to: number,
  opt: RadixOptions,
): RadixResult {
  const lines = text.split(/\r?\n/)
  const outLines: string[] = []
  let bits = 0
  let lineNo = 0
  for (const original of lines) {
    lineNo++
    let s = original.trim()
    if (!s) continue
    s = s.replace(/[\s_]/g, '')
    let negative = false
    if (s.startsWith('-')) {
      negative = true
      s = s.slice(1)
    } else if (s.startsWith('+')) {
      s = s.slice(1)
    }
    if (from === 16 && /^0x/i.test(s)) s = s.slice(2)
    else if (from === 2 && /^0b/i.test(s)) s = s.slice(2)
    else if (from === 8 && /^0o/i.test(s)) s = s.slice(2)
    if (!s) {
      return { ok: false, line: lineNo, char: '', base: from }
    }
    let value = 0n
    const bigBase = BigInt(from)
    for (const ch of s.toLowerCase()) {
      const d = RADIX_DIGITS.indexOf(ch)
      if (d < 0 || d >= from) return { ok: false, line: lineNo, char: ch, base: from }
      value = value * bigBase + BigInt(d)
    }
    if (negative) value = -value
    const abs = value < 0n ? -value : value
    const lineBits = abs === 0n ? 0 : abs.toString(2).length
    if (lineBits > bits) bits = lineBits
    outLines.push(formatBaseInt(value, to, opt))
  }
  if (!outLines.length) return { ok: true, out: '', lines: 0, bits: 0 }
  return { ok: true, out: outLines.join('\n'), lines: outLines.length, bits }
}

/* ==========================================================================
 * 图片 MIME 识别
 * ========================================================================== */

export function detectImageMime(bytes: Uint8Array): string {
  const b = bytes
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'image/x-icon'
  if (b.length >= 5 && b[0] === 0x3c && b[1] === 0x73 && b[2] === 0x76 && b[3] === 0x67) return 'image/svg+xml'
  if (b.length >= 5 && b[0] === 0x3c && b[1] === 0x3f && b[2] === 0x78 && b[3] === 0x6d && b[4] === 0x6c) {
    return 'image/svg+xml'
  }
  return ''
}

export function imageExt(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp',
    'image/x-icon': 'ico',
    'image/svg+xml': 'svg',
  }
  return map[mime] || 'png'
}

/* ==========================================================================
 * CSV ⇄ JSON
 * ========================================================================== */

export type CsvNest = 'flat' | 'json' | 'string'

export interface CsvJsonOptions {
  dir: 'c2j' | 'j2c'
  text: string
  sep: string
  header: boolean
  nest: CsvNest
  indent: number
}

export type CsvJsonResult =
  | { ok: true; out: string; n: number; m: number }
  | { ok: false; err: 'empty' | 'badSep' | 'noData' | 'badJson' | 'badType' | 'fail'; msg?: string }

export function csvParse(text: string, sep: string): string[][] {
  let src = text
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQ = false
  let i = 0
  while (i < src.length) {
    const ch = src.charAt(i)
    if (inQ) {
      if (ch === '"') {
        if (src.charAt(i + 1) === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQ = false
        i++
        continue
      }
      cell += ch
      i++
      continue
    }
    if (ch === '"' && cell === '') {
      inQ = true
      i++
      continue
    }
    if (src.slice(i, i + sep.length) === sep) {
      row.push(cell)
      cell = ''
      i += sep.length
      continue
    }
    if (ch === '\r') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i += src.charAt(i + 1) === '\n' ? 2 : 1
      continue
    }
    if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
      continue
    }
    cell += ch
    i++
  }
  row.push(cell)
  rows.push(row)
  return rows
}

export function csvCell(value: unknown, sep: string): string {
  const s = value === null || value === undefined ? '' : String(value)
  if (s.includes('"') || s.includes(sep) || /[\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

function cjValue(v: unknown, nest: CsvNest): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (nest === 'string') return String(v)
  return JSON.stringify(v)
}

function flattenObj(src: Record<string, unknown>, prefix: string, out: Record<string, unknown>) {
  for (const k of Object.keys(src)) {
    const v = src[k]
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenObj(v as Record<string, unknown>, path, out)
    } else {
      out[path] = v
    }
  }
  return out
}

function cjRows(data: unknown, nest: CsvNest): { keys: string[]; rows: string[][]; wide: boolean } | null {
  let list: unknown[]
  if (Array.isArray(data)) list = data
  else if (data && typeof data === 'object') list = [data]
  else return null

  const keys: string[] = []
  const rows: string[][] = []
  const allArrays = list.length > 0 && list.every((x) => Array.isArray(x))
  if (allArrays) {
    let width = 0
    for (const r of list as unknown[][]) width = Math.max(width, r.length)
    for (let i = 0; i < width; i++) keys.push(`c${i + 1}`)
    for (const r of list as unknown[][]) {
      const row: string[] = []
      for (let i = 0; i < width; i++) row.push(cjValue(r[i], nest))
      rows.push(row)
    }
    return { keys, rows, wide: true }
  }

  const norm = list.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { value: item } as Record<string, unknown>
    return nest === 'flat'
      ? flattenObj(item as Record<string, unknown>, '', {})
      : (item as Record<string, unknown>)
  })
  for (const o of norm) {
    for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k)
  }
  for (const o of norm) {
    rows.push(keys.map((k) => cjValue(o[k], nest)))
  }
  return { keys, rows, wide: false }
}

export function runCsvJson(opt: CsvJsonOptions): CsvJsonResult {
  const text = opt.text ?? ''
  if (!text.replace(/\s/g, '')) return { ok: false, err: 'empty' }
  const sep = opt.sep || ''
  if (!sep) return { ok: false, err: 'badSep' }
  const indent = opt.indent || 0
  try {
    if (opt.dir === 'c2j') {
      const rows = csvParse(text, sep).filter((r) => r.length > 1 || r[0] !== '')
      if (!rows.length) return { ok: false, err: 'noData' }
      let keys: string[]
      let dataRows: string[][]
      if (opt.header) {
        keys = rows[0]
        dataRows = rows.slice(1)
      } else {
        let w = 0
        for (const r of rows) w = Math.max(w, r.length)
        keys = []
        for (let i = 0; i < w; i++) keys.push(`c${i + 1}`)
        dataRows = rows
      }
      const arr = dataRows.map((r) => {
        const o: Record<string, string> = {}
        keys.forEach((k, idx) => {
          o[k] = r[idx] === undefined ? '' : r[idx]
        })
        return o
      })
      return { ok: true, out: JSON.stringify(arr, null, indent), n: arr.length, m: keys.length }
    }
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch (e) {
      return { ok: false, err: 'badJson', msg: e instanceof Error ? e.message : String(e) }
    }
    const shape = cjRows(data, opt.nest)
    if (!shape) return { ok: false, err: 'badType' }
    if (!shape.rows.length) return { ok: false, err: 'noData' }
    const lines: string[] = []
    if (opt.header !== false && !shape.wide && shape.keys.length) {
      lines.push(shape.keys.map((k) => csvCell(k, sep)).join(sep))
    }
    for (const r of shape.rows) lines.push(r.map((c) => csvCell(c, sep)).join(sep))
    return { ok: true, out: lines.join('\n'), n: shape.rows.length, m: shape.keys.length }
  } catch {
    return { ok: false, err: 'fail' }
  }
}

/* ==========================================================================
 * PHP var_dump / 数组字面量 ⇄ JSON
 * ========================================================================== */

export class PhpParseError extends Error {
  line: number
  col?: number
  constructor(line: number, message: string, col?: number) {
    super(message)
    this.line = line
    this.col = col
  }
}

/** 保留输入顺序的 PHP 数组/对象容器，同时避免 __proto__ 等特殊键污染原型。 */
export class PhpMap {
  entries: Array<[string | number, unknown]>
  kind: 'array' | 'object'
  className?: string
  constructor(
    entries: Array<[string | number, unknown]>,
    opt?: { kind?: 'array' | 'object'; className?: string },
  ) {
    this.entries = entries
    this.kind = opt?.kind ?? 'array'
    this.className = opt?.className
  }
}

/** 超出 JS 安全整数范围的 PHP 整数，序列化为 JSON 时保持为原始数字文本。 */
export class PhpBigInt {
  raw: string
  constructor(raw: string) {
    this.raw = raw
  }
}

export type PhpWarning =
  | { code: 'object'; name: string }
  | { code: 'nonFinite'; value: string }
  | { code: 'bigInt' }
  | { code: 'recursion' }
  | { code: 'resource'; detail?: string }
  | { code: 'reference' }

export interface PhpParseOptions {
  /** 解析过程中的非致命告警（大整数、INF/NAN、对象类型、引用等） */
  warnings?: PhpWarning[]
}

export function isPhpMap(value: unknown): value is PhpMap {
  return value instanceof PhpMap
}

export function isPhpBigInt(value: unknown): value is PhpBigInt {
  return value instanceof PhpBigInt
}

function phpUnescape(str: string): string {
  return str.replace(/\\([\\"'nrtvef0])/g, (_m, c: string) => {
    if (c === 'n') return '\n'
    if (c === 'r') return '\r'
    if (c === 't') return '\t'
    if (c === 'v') return '\v'
    if (c === 'e') return '\x1b'
    if (c === 'f') return '\f'
    if (c === '0') return '\0'
    if (c === '\\') return '\\'
    if (c === '"') return '"'
    return c
  })
}

function phpDecodeDoubleQuoted(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch !== '\\' || i + 1 >= raw.length) {
      out += ch
      continue
    }
    const nx = raw[++i]
    if (nx === 'n') out += '\n'
    else if (nx === 'r') out += '\r'
    else if (nx === 't') out += '\t'
    else if (nx === 'v') out += '\v'
    else if (nx === 'e') out += '\x1b'
    else if (nx === 'f') out += '\f'
    else if (nx === '\\') out += '\\'
    else if (nx === '"') out += '"'
    else if (nx === '$') out += '$'
    else if (nx === 'x') {
      const hex = /^[0-9a-fA-F]{1,2}/.exec(raw.slice(i + 1))
      if (hex) {
        out += String.fromCharCode(parseInt(hex[0], 16))
        i += hex[0].length
      } else out += '\\x'
    } else if (nx === 'u' && raw[i + 1] === '{') {
      const end = raw.indexOf('}', i + 2)
      const hex = end > i + 2 ? raw.slice(i + 2, end) : ''
      if (/^[0-9a-fA-F]+$/.test(hex)) {
        try {
          out += String.fromCodePoint(parseInt(hex, 16))
          i = end
        } catch {
          out += '\\u{' + hex + '}'
          i = end
        }
      } else out += '\\u'
    } else if (nx >= '0' && nx <= '7') {
      const oct = /^[0-7]{1,3}/.exec(raw.slice(i))
      const digits = oct ? oct[0] : nx
      out += String.fromCharCode(parseInt(digits, 8))
      i += digits.length - 1
    } else {
      out += '\\' + nx
    }
  }
  return out
}

export function parseVarDump(text: string, opt?: PhpParseOptions): unknown {
  const src = text.replace(/\r\n?/g, '\n')
  const warnings = opt?.warnings
  let i = 0
  const posAt = (pos: number) => {
    const before = src.slice(0, pos)
    const nl = before.lastIndexOf('\n')
    return { line: before.split('\n').length, col: pos - nl }
  }
  const fail = (msg: string, pos = i): never => {
    const { line, col } = posAt(pos)
    throw new PhpParseError(line, msg, col)
  }
  const skipWs = () => {
    while (i < src.length && /\s/.test(src[i])) i++
  }
  const readQuoted = (): string => {
    const quote = src[i]
    if (quote !== '"' && quote !== "'") fail('期望字符串')
    i++
    let raw = ''
    while (i < src.length) {
      const ch = src[i++]
      if (ch === '\\' && i < src.length) {
        raw += ch + src[i++]
        continue
      }
      if (ch === quote) {
        return quote === '"' ? phpDecodeDoubleQuoted(raw) : raw.replace(/\\([\\'])/g, '$1')
      }
      raw += ch
    }
    return fail('字符串未闭合')
  }
  const decodeDumpString = (raw: string): string => {
    // var_dump 外层字符串用双引号包裹，反斜杠/双引号按 PHP 双引号规则还原；
    // 真实换行在 var_dump 中通常原样输出，这里直接保留。
    return phpDecodeDoubleQuoted(raw.replace(/\n/g, '\\n'))
  }
  const parseDumpString = (): string => {
    const m = /^string\(\s*\d+\s*\)\s*/.exec(src.slice(i))
    if (!m) fail('string 格式不正确')
    i += m![0].length
    if (src[i] !== '"') fail('string 后缺少引号')
    i++
    let raw = ''
    while (i < src.length) {
      const ch = src[i++]
      if (ch === '\\' && i < src.length) {
        const nx = src[i]
        if (nx === '"' || nx === '\\') {
          raw += ch + nx
          i++
          continue
        }
        raw += ch
        continue
      }
      if (ch === '"') return decodeDumpString(raw)
      raw += ch
    }
    return fail('字符串未闭合')
  }
  const normalizeKey = (key: string | number): string | number => {
    if (typeof key === 'number') return key
    if (/^-?(?:0|[1-9]\d*)$/.test(key)) {
      const n = Number(key)
      if (Number.isSafeInteger(n)) return n
    }
    return key
  }
  const pushWarning = (w: PhpWarning) => {
    if (warnings) warnings.push(w)
  }
  const finishArray = (entries: Array<[string | number, unknown]>, kind: 'array' | 'object' = 'array', className?: string) => {
    if (kind === 'array' && entries.every(([k], idx) => typeof k === 'number' && k === idx)) {
      return entries.map(([, v]) => v)
    }
    return new PhpMap(entries, { kind, className })
  }
  const parseArrayBody = (kind: 'array' | 'object', className?: string): unknown => {
    const entries: Array<[string | number, unknown]> = []
    const indexByKey = new Map<string, number>()
    for (;;) {
      skipWs()
      if (i >= src.length) fail(kind === 'array' ? '数组未闭合（缺少 }）' : '对象未闭合（缺少 }）')
      if (src[i] === '}') {
        i++
        break
      }
      if (src[i] !== '[') fail('期望 [key] => 行')
      i++
      let rawKey: string | number
      if (src[i] === '"' || src[i] === "'") {
        rawKey = readQuoted()
      } else {
        const km = /^-?\d+/.exec(src.slice(i))
        if (!km) fail('无法识别数组键')
        rawKey = parseInt(km![0], 10)
        i += km![0].length
      }
      // 处理 var_dump 私有/受保护属性后缀：["foo":"Class":private]=>
      while (i < src.length && src[i] !== ']') i++
      if (src[i] !== ']') fail('数组键缺少 ]')
      i++
      skipWs()
      if (!src.startsWith('=>', i)) fail('数组键后缺少 =>')
      i += 2
      const key = normalizeKey(rawKey)
      const value = parseValue()
      const keyId = typeof key + ':' + String(key)
      const existed = indexByKey.get(keyId)
      if (existed !== undefined) entries[existed] = [key, value]
      else {
        indexByKey.set(keyId, entries.length)
        entries.push([key, value])
      }
    }
    if (kind === 'object') {
      pushWarning({ code: 'object', name: className || 'stdClass' })
      return finishArray(entries, 'object', className)
    }
    return finishArray(entries)
  }
  const parseValue = (): unknown => {
    skipWs()
    while (src[i] === '&') {
      i++
      pushWarning({ code: 'reference' })
      skipWs()
    }
    if (i >= src.length) fail('输入在值的位置结束（缺少值或 }）')
    if (src.startsWith('array', i)) {
      const m = /^array\(\s*(\d+)\s*\)\s*\{/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        return parseArrayBody('array')
      }
    }
    if (src.startsWith('object', i)) {
      const m = /^object\(([^)]*)\)#\d+\s*\(\s*\d+\s*\)\s*\{/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        pushWarning({ code: 'object', name: m[1] || 'stdClass' })
        return parseArrayBody('object', m[1])
      }
    }
    if (src.startsWith('int', i)) {
      const m = /^int\(\s*(-?\d+)\s*\)/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        const raw = m[1]
        const n = Number(raw)
        if (!Number.isSafeInteger(n)) {
          pushWarning({ code: 'bigInt' })
          return new PhpBigInt(raw)
        }
        return n
      }
    }
    if (src.startsWith('float', i)) {
      const m = /^float\(\s*([^)]*?)\s*\)/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        const raw = m[1].trim().toUpperCase()
        if (raw === 'INF' || raw === 'NAN' || raw === '-INF') {
          if (raw === 'NAN') return NaN
          return raw === '-INF' ? -Infinity : Infinity
        }
        const n = Number(m[1])
        if (!Number.isNaN(n)) return n
        fail(`无法识别的 float 值：${m[1]}`)
      }
    }
    if (src.startsWith('bool', i)) {
      const m = /^bool\((true|false)\)/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        return m[1] === 'true'
      }
    }
    if (/^NULL\b/i.test(src.slice(i))) {
      i += 4
      return null
    }
    if (src.startsWith('string', i)) return parseDumpString()
    if (src[i] === '*' || src.startsWith('*RECURSION*', i)) {
      const m = /^\*RECURSION\*/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        pushWarning({ code: 'recursion' })
        return '*RECURSION*'
      }
    }
    if (src.startsWith('resource', i)) {
      const m = /^resource\(\d+\) of type \(([^)]*)\)/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        pushWarning({ code: 'resource', detail: m[1] })
        return `resource(${m[1]})`
      }
    }
    if (src.startsWith('enum', i)) {
      const m = /^enum\(([^)]*)\)/.exec(src.slice(i))
      if (m) {
        i += m[0].length
        return m[1]
      }
    }
    return fail(`无法识别的 PHP var_dump 值：${src.slice(i, i + 40).replace(/\s+/g, ' ')}`)
  }
  skipWs()
  if (i >= src.length) fail('输入为空', 0)
  const result = parseValue()
  skipWs()
  if (i < src.length) fail(`解析完成后仍有多余内容：${src.slice(i, i + 40).replace(/\s+/g, ' ')}`)
  return result
}

/** 解析 PHP 数组字面量（array(...) / [...]，支持 'k' => v、嵌套、注释与数字字面量） */
export function parsePhpArrayLiteral(text: string, opt?: PhpParseOptions): unknown {
  const src = text.replace(/\r\n?/g, '\n')
  const warnings = opt?.warnings
  let i = 0
  const posAt = (pos: number) => {
    const before = src.slice(0, pos)
    const nl = before.lastIndexOf('\n')
    return { line: before.split('\n').length, col: pos - nl }
  }
  const fail = (msg: string, pos = i): never => {
    const { line, col } = posAt(pos)
    throw new PhpParseError(line, msg, col)
  }
  const pushWarning = (w: PhpWarning) => {
    if (warnings) warnings.push(w)
  }
  const skipWs = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++
      if (src.startsWith('//', i) || src[i] === '#') {
        while (i < src.length && src[i] !== '\n') i++
        continue
      }
      if (src.startsWith('/*', i)) {
        const end = src.indexOf('*/', i + 2)
        if (end < 0) fail('块注释未闭合')
        i = end + 2
        continue
      }
      break
    }
  }
  const parseString = (): string => {
    const quote = src[i++]
    let raw = ''
    while (i < src.length) {
      const ch = src[i++]
      if (ch === '\\' && i < src.length) {
        const nx = src[i]
        if (quote === "'") {
          if (nx === "'" || nx === '\\') {
            raw += nx
            i++
          } else {
            raw += '\\' + nx
            i++
          }
          continue
        }
        // 双引号：保留转义序列，交给统一解码器处理 \n \xNN \u{...} \123 等
        raw += ch + nx
        i++
        continue
      }
      if (ch === quote) {
        return quote === '"' ? phpDecodeDoubleQuoted(raw) : raw
      }
      raw += ch
    }
    return fail('字符串未闭合')
  }
  const normalizeKey = (value: unknown): string | number => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail('数组键不能是非有限数字')
      return Math.trunc(value)
    }
    if (typeof value === 'boolean') return value ? 1 : 0
    if (value === null) return ''
    if (typeof value === 'string') {
      if (/^-?(?:0|[1-9]\d*)$/.test(value)) {
        const n = Number(value)
        if (Number.isSafeInteger(n)) return n
        return value
      }
      return value
    }
    if (value instanceof PhpBigInt) return value.raw
    return fail('数组键只能是整数或字符串')
  }
  const parseNumber = (): unknown => {
    const start = i
    let sign = ''
    if (src[i] === '+' || src[i] === '-') {
      sign = src[i]
      i++
    }
    const rest = src.slice(i)
    if (/^(?:INF|NAN)\b/i.test(rest)) {
      const word = /^(?:INF|NAN)\b/i.exec(rest)![0].toUpperCase()
      i += word.length
      const value = word === 'NAN' ? 'NAN' : sign === '-' ? '-INF' : 'INF'
      if (value === 'NAN') return NaN
      return value === '-INF' ? -Infinity : Infinity
    }
    const patterns: Array<{ re: RegExp; base: 'hex' | 'bin' | 'oct' | 'dec' | 'float' }> = [
      { re: /^0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*/, base: 'hex' },
      { re: /^0[bB][01](?:_?[01])*/, base: 'bin' },
      { re: /^0[oO][0-7](?:_?[0-7])*/, base: 'oct' },
      { re: /^(?:(?:\d(?:_?\d)*)\.(?:\d(?:_?\d)*)?|\.(?:\d(?:_?\d)*))(?:[eE][+-]?\d(?:_?\d)*)?/, base: 'float' },
      { re: /^\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)/, base: 'float' },
      { re: /^0[0-7_]+(?![89])/, base: 'oct' },
      { re: /^\d(?:_?\d)*/, base: 'dec' },
    ]
    let matched: { text: string; base: string } | null = null
    for (const p of patterns) {
      const m = p.re.exec(rest)
      if (m) {
        matched = { text: m[0], base: p.base }
        break
      }
    }
    if (!matched) fail('无法识别的数字字面量', start)
    const clean = matched!.text.replace(/_/g, '')
    i += matched!.text.length
    if (matched!.base === 'float') {
      return Number(sign + clean)
    }
    try {
      if (matched!.base === 'dec') {
        const big = BigInt(sign + clean)
        if (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)) {
          return Number(big)
        }
        pushWarning({ code: 'bigInt' })
        return new PhpBigInt(big.toString())
      }
      if (matched!.base === 'oct' && !/^0[oO]/.test(clean)) {
        const digits = clean.replace(/^0+/, '') || '0'
        const baseBig = BigInt('0o' + digits)
        const big = sign === '-' ? -baseBig : baseBig
        if (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)) {
          return Number(big)
        }
        pushWarning({ code: 'bigInt' })
        return new PhpBigInt(big.toString())
      }
      const prefix = matched!.base === 'hex' ? '0x' : matched!.base === 'bin' ? '0b' : '0o'
      const digits = clean.replace(/^0[xXbBoO]/, '')
      const baseBig = BigInt(prefix + digits)
      const big = sign === '-' ? -baseBig : baseBig
      if (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)) {
        return Number(big)
      }
      pushWarning({ code: 'bigInt' })
      return new PhpBigInt(big.toString())
    } catch {
      fail('数字字面量超出范围或格式错误', start)
    }
  }
  const parseValue = (): unknown => {
    skipWs()
    if (i >= src.length) fail('输入在值的位置结束')
    const ch = src[i]
    if (ch === "'" || ch === '"') return parseString()
    if (ch === '$') fail('不支持 PHP 变量或表达式（如 $foo）')
    if (src.startsWith('(object)', i)) {
      i += 8
      skipWs()
      pushWarning({ code: 'object', name: 'stdClass' })
      const inner = parseValue()
      if (Array.isArray(inner)) {
        return new PhpMap(
          inner.map((v, idx) => [idx, v] as [number, unknown]),
          { kind: 'object' },
        )
      }
      if (inner instanceof PhpMap) return new PhpMap(inner.entries, { kind: 'object', className: inner.className })
      return inner
    }
    if (src.startsWith('array', i) && !/^[A-Za-z0-9_]/.test(src[i + 5] || '')) {
      const save = i
      i += 5
      skipWs()
      if (src[i] === '(') {
        i++
        return parseArrayBody(')', 'array')
      }
      i = save
    }
    if (ch === '[') {
      i++
      return parseArrayBody(']', 'array')
    }
    const word = /^(true|false|null|TRUE|FALSE|NULL|INF|NAN)\b/.exec(src.slice(i))
    if (word) {
      const w = word[0].toLowerCase()
      if (w === 'true') {
        i += word[0].length
        return true
      }
      if (w === 'false') {
        i += word[0].length
        return false
      }
      if (w === 'null') {
        i += word[0].length
        return null
      }
      if (w === 'inf') {
        i += word[0].length
        return Infinity
      }
      if (w === 'nan') {
        i += word[0].length
        return NaN
      }
    }
    if (/^[+\-.\d]/.test(ch)) return parseNumber()
    const fn = /^[A-Za-z_\\][\w\\]*\s*\(/.exec(src.slice(i))
    if (fn) fail(`不支持函数调用：${fn[0].trim()}`)
    return fail('无法识别的 PHP 字面量')
  }
  const parseArrayBody = (close: string, kind: 'array' | 'object'): unknown => {
    const entries: Array<[string | number, unknown]> = []
    const indexByKey = new Map<string, number>()
    let auto = 0
    const setEntry = (key: string | number, value: unknown) => {
      const id = typeof key + ':' + String(key)
      const existed = indexByKey.get(id)
      if (existed !== undefined) entries[existed] = [key, value]
      else {
        indexByKey.set(id, entries.length)
        entries.push([key, value])
      }
    }
    const nextAutoKey = () => {
      while (indexByKey.has('number:' + auto)) auto++
      return auto++
    }
    skipWs()
    if (src[i] === close) {
      i++
      return kind === 'object' ? new PhpMap([], { kind: 'object' }) : []
    }
    for (;;) {
      const firstVal = parseValue()
      skipWs()
      if (src.startsWith('=>', i)) {
        i += 2
        const key = normalizeKey(firstVal)
        if (typeof key === 'number' && key >= auto) auto = key + 1
        const val = parseValue()
        setEntry(key, val)
      } else {
        setEntry(nextAutoKey(), firstVal)
      }
      skipWs()
      if (src[i] === ',') {
        i++
        skipWs()
        if (src[i] === close) {
          i++
          break
        }
        continue
      }
      if (src[i] === close) {
        i++
        break
      }
      fail(`期望 , 或 ${close}`)
    }
    if (kind === 'object') return new PhpMap(entries, { kind: 'object' })
    if (entries.every(([k], idx) => typeof k === 'number' && k === idx)) {
      return entries.map(([, v]) => v)
    }
    return new PhpMap(entries)
  }

  skipWs()
  if (src.startsWith('<?php', i)) {
    i += 5
    skipWs()
  }
  if (/^return\b/.test(src.slice(i))) {
    i += 6
    skipWs()
  }
  const val = parseValue()
  skipWs()
  if (src[i] === ';') {
    i++
    skipWs()
  }
  if (src.startsWith('?>', i)) i += 2
  skipWs()
  if (i < src.length) fail('字面量后有多余内容')
  return val
}

export type PhpSyntax = 'long' | 'short' | 'export'

export interface PhpLiteralOptions {
  syntax: PhpSyntax
  pretty: boolean
  /** JSON → PHP 时是否把对象输出为 (object) array(...) */
  object?: boolean
}

/** 返回容器条目（保持顺序）：PhpMap / 数组 / 普通对象；标量返回 null。 */
export function phpEntries(value: unknown): Array<[string | number, unknown]> | null {
  if (value instanceof PhpBigInt) return null
  if (value instanceof PhpMap) return value.entries
  if (Array.isArray(value)) return value.map((v, idx) => [idx, v] as [number, unknown])
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>).map((key) => [
      key,
      (value as Record<string, unknown>)[key],
    ])
  }
  return null
}

export function phpTypeOf(value: unknown): 'list' | 'assoc' | 'object' | 'scalar' {
  if (value instanceof PhpBigInt) return 'scalar'
  if (value instanceof PhpMap) {
    if (value.kind === 'object') return 'object'
    if (value.entries.every(([k], idx) => typeof k === 'number' && k === idx)) return 'list'
    return 'assoc'
  }
  if (Array.isArray(value)) return 'list'
  if (value && typeof value === 'object') return 'object'
  return 'scalar'
}

export interface PhpStats {
  kind: 'list' | 'assoc' | 'object' | 'scalar'
  elements: number
  topKeys: number
  depth: number
}

export function phpValueStats(value: unknown): PhpStats {
  const kind = phpTypeOf(value)
  let elements = 0
  const walk = (v: unknown): number => {
    const entries = phpEntries(v)
    if (!entries) return 1
    elements += entries.length
    if (!entries.length) return 1
    let maxChild = 0
    for (const [, child] of entries) {
      maxChild = Math.max(maxChild, walk(child))
    }
    return 1 + maxChild
  }
  const depth = walk(value)
  const topKeys = phpEntries(value)?.length ?? 0
  return { kind, elements, topKeys, depth }
}

function phpQuoteString(input: string): string {
  const str = String(input)
  const hasControl = /[\x00-\x1f\x7f]/.test(str)
  if (hasControl) {
    let out = '"'
    for (const ch of str) {
      const code = ch.codePointAt(0) ?? 0
      if (ch === '\\') out += '\\\\'
      else if (ch === '"') out += '\\"'
      else if (ch === '$') out += '\\$'
      else if (ch === '\n') out += '\\n'
      else if (ch === '\r') out += '\\r'
      else if (ch === '\t') out += '\\t'
      else if (ch === '\v') out += '\\v'
      else if (ch === '\x1b') out += '\\e'
      else if (ch === '\f') out += '\\f'
      else if (code < 0x20 || code === 0x7f) out += '\\x' + code.toString(16).padStart(2, '0')
      else out += ch
    }
    return out + '"'
  }
  return "'" + str.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
}

export function phpLiteral(val: unknown, opt: PhpLiteralOptions): string {
  const style = opt.syntax
  const isExport = style === 'export'
  const pretty = opt.pretty
  const ind = isExport ? 2 : 4
  const OPEN = style === 'short' ? '[' : isExport ? 'array (' : 'array('
  const CLOSE = style === 'short' ? ']' : ')'
  const keyNums = isExport

  const keyOf = (k: string | number) =>
    typeof k === 'number' || /^-?\d+$/.test(String(k)) ? String(k) : phpQuoteString(String(k))
  const scalar = (v: unknown): string => {
    if (v instanceof PhpBigInt) return v.raw
    if (v === null) return 'null'
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return 'NAN'
      if (v === Infinity) return 'INF'
      if (v === -Infinity) return '-INF'
      return String(v)
    }
    return phpQuoteString(String(v))
  }

  const walk = (v: unknown, depth: number): string => {
    if (v instanceof PhpBigInt) return v.raw
    if (v === null || typeof v !== 'object') return scalar(v)
    const map = v instanceof PhpMap ? v : null
    const isList = !map && Array.isArray(v)
    const isObject = (map && map.kind === 'object') || (!map && !Array.isArray(v) && !!opt.object)
    const entries: Array<[string | number, unknown]> = map
      ? map.entries
      : isList
        ? (v as unknown[]).map((x, idx) => [idx, x])
        : Object.keys(v as Record<string, unknown>).map((k) => [k, (v as Record<string, unknown>)[k]])
    const pairs = entries.map(([k, child]) => {
      if (isList) return (keyNums ? `${k} => ` : '') + walk(child, depth + 1)
      return `${keyOf(k)} => ${walk(child, depth + 1)}`
    })
    const open = (isObject ? '(object) ' : '') + OPEN
    if (!pairs.length) return open + CLOSE
    const pad = ' '.repeat(ind * depth)
    const padIn = ' '.repeat(ind * (depth + 1))
    if (!pretty) return open + pairs.join(', ') + CLOSE
    const inline = pairs.join(', ')
    const hasNested = pairs.some((p) => p.includes('\n'))
    if (!isExport && !hasNested && inline.length <= 58) return open + inline + CLOSE
    return `${open}\n${pairs.map((p) => `${padIn}${p},`).join('\n')}\n${pad}${CLOSE}`
  }
  return walk(val, 0)
}

/** 把解析结果序列化为 JSON，保留 PhpMap 的键顺序，并把大整数/非有限数字按约定处理。 */
export function phpValueToJson(value: unknown, pretty = true, opt?: PhpParseOptions): string {
  const warnings = opt?.warnings
  const pushWarning = (w: PhpWarning) => {
    if (warnings) warnings.push(w)
  }
  const indent = (depth: number) => '  '.repeat(depth)
  const serialize = (v: unknown, depth: number): string => {
    if (v instanceof PhpBigInt) return v.raw
    if (v === null || v === undefined) return 'null'
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        const label = Number.isNaN(v) ? 'NAN' : v === Infinity ? 'INF' : '-INF'
        pushWarning({ code: 'nonFinite', value: label })
        return 'null'
      }
      return String(v)
    }
    if (typeof v === 'string') return JSON.stringify(v)
    const entries = phpEntries(v)
    if (!entries) return JSON.stringify(String(v))
    const isArray = Array.isArray(v)
    if (!entries.length) return isArray ? '[]' : '{}'
    if (isArray) {
      const items = entries.map(([, child]) => serialize(child, depth + 1))
      if (!pretty) return '[' + items.join(',') + ']'
      return '[\n' + items.map((s) => indent(depth + 1) + s).join(',\n') + '\n' + indent(depth) + ']'
    }
    const pairs = entries.map(([k, child]) => {
      const key = JSON.stringify(String(k))
      const sep = pretty ? ': ' : ':'
      const body = serialize(child, depth + 1)
      return (pretty ? indent(depth + 1) : '') + key + sep + body
    })
    if (!pretty) return '{' + pairs.join(',') + '}'
    return '{\n' + pairs.join(',\n') + '\n' + indent(depth) + '}'
  }
  return serialize(value, 0)
}

/* ==========================================================================
 * JWT
 * ========================================================================== */

export interface JwtParsed {
  empty?: boolean
  invalid?: 'short' | 'many'
  parts?: string[]
  header?: unknown
  payload?: Record<string, unknown>
  headerErr?: boolean
  payloadErr?: boolean
}

function b64UrlText(seg: string): string | null {
  try {
    const s = seg.replace(/-/g, '+').replace(/_/g, '/').trim()
    if (!s) return null
    const bytes = base64ToBytes(s)
    return new TextDecoder('utf-8').decode(bytes)
  } catch {
    return null
  }
}

export function parseJwt(raw: string): JwtParsed {
  let s = (raw ?? '').trim()
  if (!s) return { empty: true }
  s = s.replace(/^Bearer\s+/i, '').trim()
  if (!s) return { empty: true }
  const parts = s.split('.')
  if (parts.length !== 3) return { invalid: parts.length < 3 ? 'short' : 'many', parts }
  const res: JwtParsed = { parts }
  const h = b64UrlText(parts[0])
  if (h) {
    try {
      const val = JSON.parse(h)
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        res.header = val
      } else {
        res.headerErr = true
      }
    } catch {
      res.headerErr = true
    }
  } else {
    res.headerErr = true
  }
  const p = b64UrlText(parts[1])
  if (p) {
    try {
      const val = JSON.parse(p)
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        res.payload = val as Record<string, unknown>
      } else {
        res.payloadErr = true
      }
    } catch {
      res.payloadErr = true
    }
  } else {
    res.payloadErr = true
  }
  return res
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 简单 JSON 语法着色（先转义 & < >，保证安全） */
export function highlightJsonHtml(json: string): string {
  const escaped = escapeHtml(json)
  return escaped.replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (m, str: string | undefined, colon: string | undefined) => {
      if (str) {
        return colon
          ? `<span class="tk-dt-j-key">${str}</span>${colon}`
          : `<span class="tk-dt-j-str">${str}</span>`
      }
      if (m === 'true' || m === 'false') return `<span class="tk-dt-j-bool">${m}</span>`
      if (m === 'null') return `<span class="tk-dt-j-null">${m}</span>`
      return `<span class="tk-dt-j-num">${m}</span>`
    },
  )
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/* SQL 解析 / 格式化 / 校验 / 分析已迁移至 ./sql.ts */

/* ==========================================================================
 * XML 格式化 / 压缩
 * ========================================================================== */

export type XmlResult =
  | { ok: true; out: string }
  | { ok: false; line: number; col?: number; message: string }

export type XmlValidateResult =
  | { ok: true }
  | { ok: false; line: number; col?: number; message: string }

interface XmlToken {
  type: 'open' | 'close' | 'self' | 'text' | 'comment' | 'cdata' | 'pi' | 'decl'
  value: string
  name?: string
  pos: number
  line: number
  col: number
}

function parseDomXmlError(err: Element): { line: number; col?: number; message: string } {
  const raw = (err.textContent || 'XML parse error').replace(/\s+/g, ' ').trim()
  const clean = (s: string) => s.replace(/Below is a rendering.*$/i, '').replace(/\s+/g, ' ').trim()
  let m = raw.match(/error on line\s+(\d+)\s+at\s+column\s+(\d+):\s*(.*)$/i)
  if (!m) m = raw.match(/Line Number\s+(\d+),\s*Column\s+(\d+):?\s*(.*)$/i)
  if (!m) m = raw.match(/line\s+(\d+),\s*column\s+(\d+):?\s*(.*)$/i)
  if (m) {
    const msg = clean(m[3] || '')
    return {
      line: parseInt(m[1], 10),
      col: parseInt(m[2], 10),
      message: msg || 'XML parse error',
    }
  }
  return { line: 0, message: clean(raw) || 'XML parse error' }
}

export function validateXml(src: string): XmlValidateResult {
  if (!src.trim()) return { ok: false, line: 1, col: 1, message: 'XML 内容为空' }
  if (typeof DOMParser === 'undefined') {
    const tok = tokenizeXml(src)
    if (!tok.ok) return tok
    const stack: string[] = []
    for (const t of tok.tokens) {
      if (t.type === 'open') stack.push(t.name || '')
      else if (t.type === 'close') {
        const expected = stack.pop()
        if (!expected) return { ok: false, line: t.line, col: t.col, message: `多余的结束标签 </${t.name}>` }
        if (expected !== t.name) {
          return { ok: false, line: t.line, col: t.col, message: `标签不匹配：<${expected}> 与 </${t.name}>` }
        }
      } else if (t.type === 'self') {
        // self-closing tag is balanced on its own
      }
    }
    if (stack.length) return { ok: false, line: 1, col: 1, message: `标签未闭合：<${stack[stack.length - 1]}>` }
    return { ok: true }
  }
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(src, 'application/xml')
    const perr = doc.querySelector('parsererror')
    if (perr) return { ok: false, ...parseDomXmlError(perr) }
    if (!doc.documentElement) return { ok: false, line: 1, col: 1, message: '没有根元素' }
    return { ok: true }
  } catch (e) {
    return { ok: false, line: 0, message: e instanceof Error ? e.message : String(e) }
  }
}

type XmlTokenFail = { ok: false; line: number; col?: number; message: string }

function tokenizeXml(src: string): { ok: true; tokens: XmlToken[] } | XmlTokenFail {
  const tokens: XmlToken[] = []
  let i = 0
  const lineAt = (pos: number) => src.slice(0, pos).split('\n').length
  const posAt = (pos: number) => {
    const before = src.slice(0, pos)
    const nl = before.lastIndexOf('\n')
    return { line: lineAt(pos), col: pos - nl }
  }
  const findTagEnd = (start: number) => {
    let q: string | null = null
    for (let j = start + 1; j < src.length; j++) {
      const ch = src[j]
      if (q) {
        if (ch === q) q = null
      } else if (ch === '"' || ch === "'") {
        q = ch
      } else if (ch === '>') {
        return j
      }
    }
    return -1
  }
  try {
    while (i < src.length) {
      const lt = src.indexOf('<', i)
      if (lt < 0) {
        const text = src.slice(i)
        if (text.trim()) tokens.push({ type: 'text', value: text, pos: i, ...posAt(i) })
        break
      }
      if (lt > i) {
        const text = src.slice(i, lt)
        if (text.trim()) tokens.push({ type: 'text', value: text, pos: i, ...posAt(i) })
      }
      if (src.startsWith('<!--', lt)) {
        const e = src.indexOf('-->', lt + 4)
        if (e < 0) return failRes(lt, '注释未闭合（缺少 -->）')
        tokens.push({ type: 'comment', value: src.slice(lt, e + 3), pos: lt, ...posAt(lt) })
        i = e + 3
        continue
      }
      if (src.startsWith('<![CDATA[', lt)) {
        const e = src.indexOf(']]>', lt + 9)
        if (e < 0) return failRes(lt, 'CDATA 未闭合（缺少 ]]>）')
        tokens.push({ type: 'cdata', value: src.slice(lt, e + 3), pos: lt, ...posAt(lt) })
        i = e + 3
        continue
      }
      if (src.startsWith('<?', lt)) {
        const e = src.indexOf('?>', lt + 2)
        if (e < 0) return failRes(lt, '处理指令未闭合（缺少 ?>）')
        tokens.push({ type: 'pi', value: src.slice(lt, e + 2), pos: lt, ...posAt(lt) })
        i = e + 2
        continue
      }
      if (src.startsWith('<!', lt)) {
        const e = findTagEnd(lt)
        if (e < 0) return failRes(lt, '声明未闭合（缺少 >）')
        tokens.push({ type: 'decl', value: src.slice(lt, e + 1), pos: lt, ...posAt(lt) })
        i = e + 1
        continue
      }
      const e = findTagEnd(lt)
      if (e < 0) return failRes(lt, '标签未闭合（缺少 >）')
      const raw = src.slice(lt, e + 1)
      const at = posAt(lt)
      if (raw.startsWith('</')) {
        const m = raw.match(/^<\/\s*([^\s>]+)\s*>$/)
        if (!m) return failRes(lt, `非法结束标签：${raw.slice(0, 40)}`)
        tokens.push({ type: 'close', value: raw, name: m[1], pos: lt, ...at })
      } else if (/\/\s*>$/.test(raw)) {
        const m = raw.match(/^<\s*([^\s/>]+)/)
        if (!m) return failRes(lt, `非法自闭合标签：${raw.slice(0, 40)}`)
        tokens.push({ type: 'self', value: raw, name: m[1], pos: lt, ...at })
      } else {
        const m = raw.match(/^<\s*([^\s/>]+)/)
        if (!m) return failRes(lt, `非法开始标签：${raw.slice(0, 40)}`)
        tokens.push({ type: 'open', value: raw, name: m[1], pos: lt, ...at })
      }
      i = e + 1
    }
    return { ok: true, tokens }
  } catch (e) {
    if (e && typeof e === 'object') return e as XmlTokenFail
    throw e
  }
  function failRes(pos: number, message: string): XmlTokenFail {
    const { line, col } = posAt(pos)
    return { ok: false, line, col, message }
  }
}

type XmlNodeType = 'root' | 'element' | 'text' | 'comment' | 'cdata' | 'pi' | 'decl'

interface XmlNode {
  type: XmlNodeType
  name?: string
  raw: string
  closeRaw?: string
  self?: boolean
  preserve?: boolean
  children: XmlNode[]
}

function buildXmlNodes(tokens: XmlToken[]): XmlNode {
  const root: XmlNode = { type: 'root', raw: '', children: [] }
  const stack: XmlNode[] = [root]
  for (const t of tokens) {
    const parent = stack[stack.length - 1]
    if (t.type === 'open') {
      const el: XmlNode = {
        type: 'element',
        name: t.name,
        raw: t.value.trim(),
        preserve: /xml:space\s*=\s*["']preserve["']/i.test(t.value),
        children: [],
      }
      parent.children.push(el)
      stack.push(el)
    } else if (t.type === 'close') {
      const cur = stack.length > 1 ? stack.pop() : undefined
      if (cur) cur.closeRaw = t.value.trim()
    } else if (t.type === 'self') {
      parent.children.push({
        type: 'element',
        name: t.name,
        raw: t.value.trim(),
        self: true,
        preserve: /xml:space\s*=\s*["']preserve["']/i.test(t.value),
        children: [],
      })
    } else {
      parent.children.push({ type: t.type, raw: t.value, children: [] })
    }
  }
  return root
}

function inlineXml(node: XmlNode): string {
  if (node.type === 'root') return node.children.map(inlineXml).join('')
  if (node.type === 'element') {
    if (node.self) return node.raw
    return node.raw + node.children.map(inlineXml).join('') + (node.closeRaw || `</${node.name}>`)
  }
  return node.raw
}

function isSignificantText(node: XmlNode): boolean {
  return node.type === 'text' && node.raw.trim().length > 0
}

export interface XmlFormatOptions {
  /** 开始标签超过该长度时把属性逐行排列；0 / 不传表示关闭 */
  attrWrap?: number
  sortAttrs?: boolean
  /** 把没有内容的 <tag></tag> 输出为 <tag/> */
  selfCloseEmpty?: boolean
}

interface XmlOpenParts {
  name: string
  attrs: string[]
  selfClose: boolean
}

function parseXmlOpenTag(raw: string): XmlOpenParts | null {
  const s = raw.trim()
  if (!s.startsWith('<')) return null
  const selfClose = /\/\s*>$/.test(s)
  const end = s.lastIndexOf('>')
  if (end < 0) return null
  let i = 1
  while (i < end && /\s/.test(s[i])) i++
  const nameStart = i
  while (i < end && !/[\s/>]/.test(s[i])) i++
  const name = s.slice(nameStart, i)
  if (!name) return null
  let body = s.slice(i, end)
  if (selfClose) body = body.replace(/\/\s*$/, '')
  const attrs: string[] = []
  let j = 0
  while (j < body.length) {
    while (j < body.length && /\s/.test(body[j])) j++
    if (j >= body.length) break
    const start = j
    let quote: string | null = null
    while (j < body.length) {
      const ch = body[j]
      if (quote) {
        if (ch === quote) quote = null
        j++
      } else if (ch === '"' || ch === "'") {
        quote = ch
        j++
      } else if (/\s/.test(ch)) {
        break
      } else {
        j++
      }
    }
    const token = body.slice(start, j).trim()
    if (token) attrs.push(token)
  }
  return { name, attrs, selfClose }
}

function formatXmlOpenTag(
  raw: string,
  depth: number,
  indentUnit: string,
  opt: XmlFormatOptions,
  forceSelf = false,
): string {
  const parts = parseXmlOpenTag(raw)
  if (!parts) return raw.trim()
  let attrs = parts.attrs
  if (opt.sortAttrs && attrs.length > 1) {
    attrs = [...attrs].sort((a, b) => {
      const an = a.split('=')[0].trim()
      const bn = b.split('=')[0].trim()
      return an.localeCompare(bn)
    })
  }
  const self = forceSelf || parts.selfClose
  const close = self ? '/>' : '>'
  if (!attrs.length) return `<${parts.name}${close}`
  const oneLine = `<${parts.name} ${attrs.join(' ')}${close}`
  const wrap = opt.attrWrap ?? 0
  if (wrap > 0 && oneLine.length > wrap) {
    const pad = indentUnit.repeat(Math.max(0, depth + 1))
    const body = attrs
      .map((attr, idx) => `${pad}${attr}${idx === attrs.length - 1 ? close : ''}`)
      .join('\n')
    return `<${parts.name}\n${body}`
  }
  return oneLine
}

export function formatXml(
  src: string,
  indentSize: number | 'tab' = 2,
  opt: XmlFormatOptions = {},
): XmlResult {
  if (!src.trim()) return { ok: true, out: '' }
  const valid = validateXml(src)
  if (!valid.ok) return valid
  const tok = tokenizeXml(src)
  if (!tok.ok) return tok
  if (!tok.tokens.length) return { ok: true, out: '' }
  const root = buildXmlNodes(tok.tokens)
  const lines: string[] = []
  const unit = indentSize === 'tab' ? '\t' : ' '.repeat(Math.max(1, indentSize))
  const pad = (depth: number) => unit.repeat(Math.max(0, depth))
  const pushLine = (depth: number, text: string) => {
    lines.push(pad(depth) + text)
  }

  const walk = (node: XmlNode, depth: number, inheritedPreserve: boolean) => {
    if (node.type === 'text') {
      const txt = node.raw.trim()
      if (txt) pushLine(depth, txt)
      return
    }
    if (node.type !== 'element') {
      const raw = node.raw.trim()
      if (!raw) return
      if (raw.includes('\n')) {
        lines.push(
          raw
            .split('\n')
            .map((line) => pad(depth) + line.trim())
            .join('\n'),
        )
      } else {
        pushLine(depth, raw)
      }
      return
    }

    const open = node.raw.trim()
    const close = (node.closeRaw || `</${node.name}>`).trim()
    if (node.self) {
      pushLine(depth, formatXmlOpenTag(open, depth, unit, opt))
      return
    }
    if (!node.children.length) {
      const openFmt = formatXmlOpenTag(open, depth, unit, opt, !!opt.selfCloseEmpty)
      pushLine(depth, opt.selfCloseEmpty ? openFmt : openFmt + close)
      return
    }

    const preserve = inheritedPreserve || !!node.preserve
    const hasElement = node.children.some((c) => c.type === 'element')
    const hasInlineText = node.children.some((c) => isSignificantText(c) || c.type === 'cdata')
    if (preserve || (hasElement && hasInlineText)) {
      pushLine(depth, inlineXml(node))
      return
    }

    if (!hasElement) {
      const inner = node.children.map((c) => c.raw).join('')
      const openFmt = formatXmlOpenTag(open, depth, unit, opt)
      if (!inner.trim()) {
        if (opt.selfCloseEmpty) pushLine(depth, formatXmlOpenTag(open, depth, unit, opt, true))
        else pushLine(depth, openFmt + close)
      } else {
        pushLine(depth, openFmt + inner.trim() + close)
      }
      return
    }

    pushLine(depth, formatXmlOpenTag(open, depth, unit, opt))
    for (const child of node.children) walk(child, depth + 1, preserve)
    pushLine(depth, close)
  }

  for (const child of root.children) walk(child, 0, false)
  const out = lines
    .join('\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
  return { ok: true, out }
}

function minifyXmlNode(node: XmlNode, inheritedPreserve: boolean): string {
  if (node.type === 'text') {
    if (inheritedPreserve) return node.raw
    const txt = node.raw.trim()
    return txt ? txt : ''
  }
  if (node.type === 'cdata' || node.type === 'comment' || node.type === 'pi' || node.type === 'decl') {
    return node.raw
  }
  if (node.type === 'root') return node.children.map((c) => minifyXmlNode(c, false)).join('')
  if (node.type !== 'element') return ''

  const open = node.raw.trim()
  if (node.self) return open
  const close = (node.closeRaw || `</${node.name}>`).trim()
  const preserve = inheritedPreserve || !!node.preserve
  if (preserve) return inlineXml(node)

  const hasElement = node.children.some((c) => c.type === 'element')
  const hasInlineText = node.children.some((c) => isSignificantText(c) || c.type === 'cdata')
  if (hasElement && hasInlineText) return inlineXml(node)
  if (!node.children.length) return open + close

  if (!hasElement) {
    const inner = node.children.map((c) => minifyXmlNode(c, false)).join('').trim()
    return open + inner + close
  }
  return open + node.children.map((c) => minifyXmlNode(c, false)).join('') + close
}

export function minifyXml(src: string): XmlResult {
  if (!src.trim()) return { ok: true, out: '' }
  const valid = validateXml(src)
  if (!valid.ok) return valid
  const tok = tokenizeXml(src)
  if (!tok.ok) return tok
  if (!tok.tokens.length) return { ok: true, out: '' }
  const root = buildXmlNodes(tok.tokens)
  return { ok: true, out: minifyXmlNode(root, false) }
}

export interface XmlToJsonOptions {
  attrMode?: 'prefix' | 'flat'
  textKey?: '#text' | '$text'
  arrayMode?: 'auto' | 'always'
  typeInference?: boolean
  cdataMode?: 'text' | 'marker'
}

function inferXmlScalar(raw: string): unknown {
  const s = raw.trim()
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  if (/^(?:true|false)$/i.test(s)) return s.toLowerCase() === 'true'
  if (/^null$/i.test(s)) return null
  return s
}

export function xmlToJson(
  src: string,
  options: XmlToJsonOptions = {},
): { ok: true; out: string } | { ok: false; line: number; col?: number; message: string } {
  const valid = validateXml(src)
  if (!valid.ok) return valid
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(src, 'application/xml')
    const err = doc.querySelector('parsererror')
    if (err) return { ok: false, ...parseDomXmlError(err) }
    const attrMode = options.attrMode ?? 'prefix'
    const textKey = options.textKey ?? '#text'
    const arrayMode = options.arrayMode ?? 'auto'
    const typeInference = !!options.typeInference
    const cdataMode = options.cdataMode ?? 'text'
    const attrKey = (name: string) => (attrMode === 'flat' ? name : `@_${name}`)
    const attrVal = (value: string) => (typeInference ? inferXmlScalar(value) : value)
    const nodeToVal = (node: Element): unknown => {
      const obj: Record<string, unknown> = {}
      for (const attr of Array.from(node.attributes)) {
        obj[attrKey(attr.name)] = attrVal(attr.value)
      }
      const childElements = Array.from(node.children)
      let textRaw = ''
      let cdataRaw = ''
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          textRaw += child.textContent || ''
        } else if (child.nodeType === 4) {
          const c = child.textContent || ''
          if (cdataMode === 'marker') cdataRaw += c
          else textRaw += c
        }
      }
      const text = textRaw.trim()
      if (!childElements.length) {
        if (cdataMode === 'marker' && cdataRaw) {
          obj['#cdata'] = cdataRaw
          if (text) obj[textKey] = typeInference ? inferXmlScalar(text) : text
          return obj
        }
        if (Object.keys(obj).length) {
          if (text) obj[textKey] = typeInference ? inferXmlScalar(text) : text
          return obj
        }
        return typeInference ? inferXmlScalar(text) : text
      }
      for (const child of childElements) {
        const val = nodeToVal(child)
        if (arrayMode === 'always') {
          if (child.tagName in obj) (obj[child.tagName] as unknown[]).push(val)
          else obj[child.tagName] = [val]
        } else if (child.tagName in obj) {
          const cur = obj[child.tagName]
          if (Array.isArray(cur)) cur.push(val)
          else obj[child.tagName] = [cur, val]
        } else {
          obj[child.tagName] = val
        }
      }
      if (text) obj[textKey] = typeInference ? inferXmlScalar(text) : text
      if (cdataMode === 'marker' && cdataRaw) obj['#cdata'] = cdataRaw
      return obj
    }
    if (!doc.documentElement) return { ok: false, line: 1, col: 1, message: '没有根元素' }
    return {
      ok: true,
      out: JSON.stringify({ [doc.documentElement.tagName]: nodeToVal(doc.documentElement) }, null, 2),
    }
  } catch (e) {
    return { ok: false, line: 0, message: e instanceof Error ? e.message : String(e) }
  }
}

function parseJsonErrorPos(src: string, message: string): { line?: number; col?: number } {
  const posMatch = /position\s+(\d+)/i.exec(message)
  if (posMatch) {
    const pos = Math.min(Number(posMatch[1]), src.length)
    const before = src.slice(0, pos)
    const nl = before.lastIndexOf('\n')
    return { line: before.split('\n').length, col: pos - nl }
  }
  const lc = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message)
  if (lc) return { line: Number(lc[1]), col: Number(lc[2]) }
  return {}
}

export interface JsonToXmlOptions {
  /** 显式指定根节点名；留空时单顶层键自动作为根节点，否则使用 root */
  rootName?: string
  indent?: number | 'tab'
}

function isXmlName(name: string): boolean {
  return /^[A-Za-z_][\w.:-]*$/.test(name)
}

function escapeXmlText(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeXmlAttr(raw: string): string {
  return escapeXmlText(raw)
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;')
}

function xmlCdata(raw: string): string {
  return `<![CDATA[${raw.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`
}

export function jsonToXml(src: string, opt: JsonToXmlOptions = {}): XmlResult {
  let data: unknown
  try {
    data = JSON.parse(src)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const { line, col } = parseJsonErrorPos(src, message)
    return { ok: false, line: line ?? 0, col, message }
  }
  const indentSize = opt.indent ?? 2
  const unit = indentSize === 'tab' ? '\t' : ' '.repeat(Math.max(1, indentSize))
  const pad = (depth: number) => unit.repeat(depth)
  const lines: string[] = []
  let error: string | null = null
  const attrPrefix = '@_'
  const scalarText = (v: unknown): string => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'string') return v
    if (typeof v === 'object') return JSON.stringify(v)
    return String(v)
  }
  const appendElement = (name: string, value: unknown, depth: number): void => {
    if (error) return
    if (!isXmlName(name)) {
      error = `JSON 键 "${name}" 不是合法的 XML 标签名`
      return
    }
    if (Array.isArray(value)) {
      if (!value.length) {
        lines.push(`${pad(depth)}<${name}/>`)
        return
      }
      for (const item of value) appendElement(name, item, depth)
      return
    }
    if (value === null || value === undefined) {
      lines.push(`${pad(depth)}<${name}/>`)
      return
    }
    if (typeof value !== 'object') {
      lines.push(`${pad(depth)}<${name}>${escapeXmlText(String(value))}</${name}>`)
      return
    }
    const obj = value as Record<string, unknown>
    const attrs: string[] = []
    let text = ''
    let cdata = ''
    const children: Array<[string, unknown]> = []
    for (const [key, val] of Object.entries(obj)) {
      if (key.startsWith(attrPrefix)) {
        const attrName = key.slice(attrPrefix.length)
        if (!isXmlName(attrName)) {
          error = `JSON 键 "${key}" 不是合法的 XML 属性名`
          return
        }
        attrs.push(`${attrName}="${escapeXmlAttr(scalarText(val))}"`)
      } else if (key === '#text' || key === '$text') {
        if (val !== null && val !== undefined) text += scalarText(val)
      } else if (key === '#cdata') {
        if (val !== null && val !== undefined) cdata += scalarText(val)
      } else {
        children.push([key, val])
      }
    }
    const open = `<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}`
    if (!children.length) {
      if (!text && !cdata) {
        lines.push(`${pad(depth)}${open}/>`)
        return
      }
      const inner = `${text ? escapeXmlText(text) : ''}${cdata ? xmlCdata(cdata) : ''}`
      lines.push(`${pad(depth)}${open}>${inner}</${name}>`)
      return
    }
    lines.push(`${pad(depth)}${open}>`)
    for (const [childName, childVal] of children) appendElement(childName, childVal, depth + 1)
    if (text) lines.push(`${pad(depth + 1)}${escapeXmlText(text)}`)
    if (cdata) lines.push(`${pad(depth + 1)}${xmlCdata(cdata)}`)
    lines.push(`${pad(depth)}</${name}>`)
  }

  let explicitRoot = (opt.rootName ?? '').trim()
  if (explicitRoot && !isXmlName(explicitRoot)) {
    return { ok: false, line: 0, message: `根节点名 "${explicitRoot}" 不是合法的 XML 名称` }
  }
  let rootName = explicitRoot
  let rootValue: unknown = data
  if (!rootName) {
    const keys =
      data && typeof data === 'object' && !Array.isArray(data)
        ? Object.keys(data as Record<string, unknown>)
        : []
    const single = keys.length === 1 ? keys[0] : ''
    if (
      single &&
      isXmlName(single) &&
      !single.startsWith(attrPrefix) &&
      single !== '#text' &&
      single !== '$text' &&
      single !== '#cdata'
    ) {
      rootName = single
      rootValue = (data as Record<string, unknown>)[single]
    } else {
      rootName = 'root'
    }
  }
  if (Array.isArray(rootValue)) {
    if (!rootValue.length) lines.push(`<${rootName}/>`)
    else {
      lines.push(`<${rootName}>`)
      for (const item of rootValue) appendElement('item', item, 1)
      lines.push(`</${rootName}>`)
    }
  } else {
    appendElement(rootName, rootValue, 0)
  }
  if (error) return { ok: false, line: 0, message: error }
  return { ok: true, out: lines.join('\n') }
}

export interface XmlTagPair {
  tag: string
  self: boolean
  role: 'open' | 'close' | 'self'
  openPos: number
  openLine: number
  openCol: number
  closePos?: number
  closeLine?: number
  closeCol?: number
}

/** 查找光标所在/紧邻标签的配对信息，用于输入框标签配对提示 */
export function findXmlTagPair(src: string, cursor: number): XmlTagPair | null {
  if (!src.trim()) return null
  const tok = tokenizeXml(src)
  if (!tok.ok) return null
  const tokens = tok.tokens
  const pairs = new Map<number, number>()
  const stack: number[] = []
  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx]
    if (t.type === 'open') stack.push(idx)
    else if (t.type === 'close') {
      const openIdx = stack.pop()
      if (openIdx !== undefined) {
        pairs.set(openIdx, idx)
        pairs.set(idx, openIdx)
      }
    } else if (t.type === 'self') {
      pairs.set(idx, idx)
    }
  }
  const isTag = (idx: number) => {
    const ty = tokens[idx].type
    return ty === 'open' || ty === 'close' || ty === 'self'
  }
  let hit = -1
  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx]
    if (isTag(idx) && cursor >= t.pos && cursor <= t.pos + t.value.length) {
      hit = idx
      break
    }
  }
  if (hit < 0) {
    for (let idx = 0; idx < tokens.length; idx++) {
      const t = tokens[idx]
      if (isTag(idx) && cursor === t.pos + t.value.length) {
        hit = idx
        break
      }
    }
  }
  if (hit < 0) return null
  const t = tokens[hit]
  if (t.type === 'self') {
    return {
      tag: t.name || '',
      self: true,
      role: 'self',
      openPos: t.pos,
      openLine: t.line,
      openCol: t.col,
    }
  }
  const other = pairs.get(hit)
  if (other === undefined) return null
  const open = t.type === 'open' ? t : tokens[other]
  const close = t.type === 'close' ? t : tokens[other]
  return {
    tag: open.name || close.name || '',
    self: false,
    role: t.type === 'open' ? 'open' : 'close',
    openPos: open.pos,
    openLine: open.line,
    openCol: open.col,
    closePos: close.pos,
    closeLine: close.line,
    closeCol: close.col,
  }
}

/* ==========================================================================
 * Markdown 渲染与大纲
 * ========================================================================== */

function mdEsc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function sanitizeHref(raw: string): string {
  const url = raw.trim()
  if (/^(https?:|mailto:|tel:|#|\/|\.{1,2}\/)/i.test(url)) return url
  return '#'
}

function sanitizeImgSrc(raw: string): string {
  const url = raw.trim()
  if (/^(https?:\/\/|data:image\/|\/|\.{1,2}\/)/i.test(url)) return url
  return ''
}

function mdInline(raw: string): string {
  const store: string[] = []
  const hold = (html: string) => {
    store.push(html)
    return `\u0000${store.length - 1}\u0000`
  }
  let s = mdEsc(raw)
  s = s.replace(/`([^`\n]+)`/g, (_m, code: string) => hold(`<code>${code}</code>`))
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_m, alt: string, url: string, title?: string) => {
    const src = sanitizeImgSrc(url)
    if (!src) return alt
    return hold(`<img src="${src}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy" />`)
  })
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_m, text: string, url: string, title?: string) => {
    const href = sanitizeHref(url)
    return hold(`<a href="${href}" target="_blank" rel="noreferrer noopener"${title ? ` title="${title}"` : ''}>${text}</a>`)
  })
  s = s.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_m, a?: string, b?: string) => `<strong>${a ?? b}</strong>`)
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
  s = s.replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>')
  s = s.replace(/  \n/g, '<br />\n')
  s = s.replace(/\u0000(\d+)\u0000/g, (_m, idx: string) => store[Number(idx)] ?? '')
  return s
}

function splitTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map((c) => c.trim())
}

export function extractMarkdownOutline(src: string): { level: number; text: string; index: number; line: number }[] {
  const out: { level: number; text: string; index: number; line: number }[] = []
  let inFence = false
  let idx = 0
  const lines = src.split(/\r?\n/)
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    const line = lines[lineNo]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (m) {
      out.push({ level: m[1].length, text: m[2].replace(/[*_`~]/g, ''), index: idx++, line: lineNo })
    }
  }
  return out
}

export function renderMarkdown(src: string, taskCounter: { n: number } = { n: 0 }): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  let headingIdx = 0
  const isBlank = (s: string) => !s.trim()
  const listRe = /^(\s*)([-*+])\s+(.*)$/
  const ordRe = /^(\s*)(\d+)\.\s+(.*)$/

  while (i < lines.length) {
    const line = lines[i]
    if (isBlank(line)) { i++; continue }

    const fence = line.match(/^\s*```([\w-]*)\s*$/)
    if (fence) {
      const lang = fence[1] || ''
      const code: string[] = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      out.push(`<pre class="tk-md-pre">${lang ? `<span class="tk-md-lang">${mdEsc(lang)}</span>` : ''}<code>${mdEsc(code.join('\n'))}</code></pre>`)
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const level = heading[1].length
      const rawText = heading[2]
      out.push(`<h${level} data-md-h="${headingIdx++}">${mdInline(rawText)}</h${level}>`)
      i++
      continue
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr />')
      i++
      continue
    }

    if (/^\s*>/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'), taskCounter)}</blockquote>`)
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const head = splitTableRow(line)
      const sep = splitTableRow(lines[i + 1])
      const aligns = sep.map((c) => {
        const left = c.startsWith(':')
        const right = c.endsWith(':')
        return left && right ? 'center' : right ? 'right' : 'left'
      })
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      const headHtml = head.map((c, idx) => `<th style="text-align:${aligns[idx] || 'left'}">${mdInline(c)}</th>`).join('')
      const bodyHtml = rows
        .map((r) => `<tr>${head.map((_, idx) => `<td style="text-align:${aligns[idx] || 'left'}">${mdInline(r[idx] ?? '')}</td>`).join('')}</tr>`)
        .join('')
      out.push(`<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`)
      continue
    }

    const firstList = listRe.exec(line) || ordRe.exec(line)
    if (firstList) {
      const ordered = !!ordRe.exec(line)
      const items: string[] = []
      while (i < lines.length) {
        const m = ordered ? ordRe.exec(lines[i]) : listRe.exec(lines[i])
        if (!m) break
        let content = m[3]
        const task = content.match(/^\[( |x|X)\]\s+(.*)$/)
        if (task) {
          const taskIndex = taskCounter.n++
          content = `<label class="tk-md-task"><input type="checkbox" data-md-task="${taskIndex}"${task[1] !== ' ' ? ' checked' : ''} /><span>${mdInline(task[2])}</span></label>`
        } else {
          content = mdInline(content)
        }
        items.push(`<li>${content}</li>`)
        i++
        if (i < lines.length && isBlank(lines[i])) {
          const nx = lines[i + 1] || ''
          if ((ordered ? ordRe : listRe).test(nx)) i++
          else break
        }
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
      continue
    }

    const para: string[] = []
    while (
      i < lines.length &&
      !isBlank(lines[i]) &&
      !/^\s*```/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i]) &&
      !listRe.test(lines[i]) &&
      !ordRe.test(lines[i])
    ) {
      para.push(lines[i])
      i++
    }
    if (para.length) out.push(`<p>${mdInline(para.join('\n'))}</p>`)
  }
  return out.join('\n')
}

/** 切换第 taskIndex 个 Markdown 任务项的勾选状态，返回新文本；找不到时返回 null */
export function toggleMarkdownTask(src: string, taskIndex: number): string | null {
  const lines = src.split('\n')
  let inFence = false
  let count = 0
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const contentLine = raw.replace(/^(?:\s*>\s?)+/, '')
    if (/^\s*```/.test(contentLine)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = raw.match(/^((?:\s*>\s?)*)(\s*)([-*+])(\s+)\[([ xX])\](\s+.*)?$/)
    if (!m) continue
    if (count === taskIndex) {
      const checked = m[5] === ' ' ? 'x' : ' '
      lines[i] = `${m[1]}${m[2]}${m[3]}${m[4]}[${checked}]${m[6] ?? ''}`
      return lines.join('\n')
    }
    count++
  }
  return null
}

export function markdownStats(src: string) {
  const chars = src.length
  const lines = src ? src.split(/\r?\n/).length : 0
  const words = (src.match(/[A-Za-z0-9]+|[\u4e00-\u9fff]/g) || []).length
  const headings = extractMarkdownOutline(src).length
  return { chars, lines, words, headings }
}

/* ==========================================================================
 * 下载辅助
 * ========================================================================== */

export function downloadTextFile(name: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}