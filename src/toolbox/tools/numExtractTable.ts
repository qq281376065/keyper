export type TableSortMode = 'none' | 'asc' | 'desc'

export interface ExtractedTable {
  headers: string[]
  rows: string[][]
}

export type FieldExtractOutcome =
  | {
      ok: true
      list: string[]
      table: ExtractedTable | null
      total: number
      fields: string[]
      missing: string[]
    }
  | {
      ok: false
      error: 'format' | 'empty' | 'missing'
      missing: string[]
    }

export function compareNumericStrings(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

/** 解析字段输入：英文逗号分隔，自动去空白并去重 */
export function parseFieldNames(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of raw.split(/[,，]/)) {
    const name = part.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
}

function readPath(item: unknown, path: string[]): { found: boolean; value: unknown } {
  let current: unknown = item
  for (const key of path) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return { found: false, value: undefined }
    }
    if (!Object.prototype.hasOwnProperty.call(current, key)) {
      return { found: false, value: undefined }
    }
    current = (current as Record<string, unknown>)[key]
  }
  return { found: true, value: current }
}

function readField(item: unknown, field: string): { found: boolean; value: unknown } {
  const direct = readPath(item, [field])
  if (direct.found) return direct
  if (!field.includes('.')) return direct
  const path = field
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean)
  return path.length > 1 ? readPath(item, path) : direct
}

function cellToText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function uniqueList(list: string[]): string[] {
  const seen = new Set<string>()
  return list.filter((item) => {
    if (seen.has(item)) return false
    seen.add(item)
    return true
  })
}

const LOOSE_PAIR_RE =
  /(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([A-Za-z_$][\w$.-]*|[^\s,，;；:={}\[\]"']+))\s*(?:=>|[:=：])\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^,，;；\n}]+))/g

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function countFieldHits(records: unknown[], fields: string[]): number {
  let hits = 0
  for (const field of fields) {
    if (records.some((item) => readField(item, field).found)) hits++
  }
  return hits
}

function collectNestedArrays(value: unknown, out: unknown[][], depth = 0): void {
  if (depth > 8) return
  if (Array.isArray(value)) {
    out.push(value)
    for (const item of value) {
      if (isPlainObject(item) || Array.isArray(item)) collectNestedArrays(item, out, depth + 1)
    }
    return
  }
  if (isPlainObject(value)) {
    for (const child of Object.values(value)) collectNestedArrays(child, out, depth + 1)
  }
}

/** 从已解析 JSON 值定位记录集合：支持数组、包装对象（如 { list: [...] }）及单对象 */
function selectRecordsFromValue(parsed: unknown, fields: string[]): unknown[] | null {
  if (Array.isArray(parsed)) return parsed
  if (!isPlainObject(parsed)) return null
  if (Object.keys(parsed).length === 0) return []

  const arrays: unknown[][] = []
  collectNestedArrays(parsed, arrays)
  if (arrays.length === 0) return [parsed]

  const rootHits = countFieldHits([parsed], fields)
  let best: unknown[] | null = null
  let bestHits = -1
  let bestObjects = -1
  for (const arr of arrays) {
    const objectCount = arr.filter(isPlainObject).length
    if (arr.length > 0 && objectCount === 0) continue
    const hits = countFieldHits(arr, fields)
    if (
      best === null ||
      hits > bestHits ||
      (hits === bestHits && objectCount > bestObjects) ||
      (hits === bestHits && objectCount === bestObjects && arr.length > best.length)
    ) {
      best = arr
      bestHits = hits
      bestObjects = objectCount
    }
  }
  if (!best) return [parsed]
  if (bestHits > 0 && bestHits >= rootHits) return best
  if (rootHits === 0 && best.length === 0) return best
  if (rootHits === 0 && bestHits === 0 && bestObjects > 0) return best
  return [parsed]
}

/** JSON Lines / NDJSON：逐行解析对象或数组 */
function parseJsonLines(text: string): unknown[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return null
  const records: unknown[] = []
  for (const line of lines) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line.replace(/,\s*$/, ''))
    } catch {
      return null
    }
    if (Array.isArray(parsed)) records.push(...parsed)
    else if (isPlainObject(parsed)) records.push(parsed)
    else return null
  }
  return records
}

function findBalancedEnd(text: string, start: number): number {
  const stack: string[] = []
  let quote: string | null = null
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '{') stack.push('}')
    else if (ch === '[') stack.push(']')
    else if (ch === '}' || ch === ']') {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) return -1
      stack.pop()
      if (stack.length === 0) return i
    }
  }
  return -1
}

/** 文本中夹带的 JSON / 残缺 JSON 里的独立片段 */
function parseEmbeddedJson(text: string, fields: string[]): unknown[] | null {
  const records: unknown[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch !== '{' && ch !== '[') {
      i++
      continue
    }
    const end = findBalancedEnd(text, i)
    if (end < 0) {
      i++
      continue
    }
    let parsed: unknown
    let ok = false
    try {
      parsed = JSON.parse(text.slice(i, end + 1))
      ok = true
    } catch {
      /* 继续尝试内部片段 */
    }
    if (ok) {
      const picked = selectRecordsFromValue(parsed, fields)
      if (picked) records.push(...picked)
      i = end + 1
    } else {
      i++
    }
  }
  return records.length > 0 ? records : null
}

function unescapeLoose(raw: string): string {
  return raw
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(["'\\/])/g, '$1')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
}

function parseLoosePairs(content: string): Record<string, string> {
  const record: Record<string, string> = {}
  LOOSE_PAIR_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = LOOSE_PAIR_RE.exec(content))) {
    const keyRaw = match[1] ?? match[2] ?? match[3] ?? ''
    const valueRaw = match[4] ?? match[5] ?? match[6] ?? ''
    const key = unescapeLoose(keyRaw).trim()
    if (!key) continue
    const value =
      match[4] !== undefined || match[5] !== undefined
        ? unescapeLoose(valueRaw)
        : valueRaw.trim().replace(/,$/, '').trim()
    record[key] = value
  }
  return record
}

/** 非标准 JSON 的 JS / 对象字面量片段：提取最内层花括号对象 */
function parseLooseObjects(text: string): unknown[] | null {
  const records: Record<string, string>[] = []
  const stack: Array<{ start: number; hasChild: boolean }> = []
  let quote: string | null = null
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '{') {
      if (stack.length > 0) stack[stack.length - 1]!.hasChild = true
      stack.push({ start: i, hasChild: false })
    } else if (ch === '}') {
      const frame = stack.pop()
      if (frame && !frame.hasChild) {
        const record = parseLoosePairs(text.slice(frame.start + 1, i))
        if (Object.keys(record).length > 0) records.push(record)
      }
    }
  }
  return records.length > 0 ? records : null
}

/** 纯文本键值：每行 key: value / key=value / key => value，重复字段自动分记录 */
function parseKeyValueLines(text: string): unknown[] | null {
  const records: Record<string, string>[] = []
  let current: Record<string, string> = {}
  let sawPair = false
  const flush = () => {
    if (Object.keys(current).length > 0) {
      records.push(current)
      current = {}
    }
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      flush()
      continue
    }
    const pairs = parseLoosePairs(line)
    const entries = Object.entries(pairs)
    if (entries.length === 0) continue
    sawPair = true
    if (entries.some(([key]) => Object.prototype.hasOwnProperty.call(current, key))) flush()
    for (const [key, value] of entries) current[key] = value
  }
  flush()
  return sawPair && records.length > 0 ? records : null
}

function buildFieldOutcome(
  records: unknown[],
  fields: string[],
  sort: TableSortMode,
  uniq: boolean,
): FieldExtractOutcome {
  const found = new Set<string>()
  const rows: string[][] = []
  for (const item of records) {
    const row = fields.map((field) => {
      const hit = readField(item, field)
      if (hit.found) found.add(field)
      return hit.found ? cellToText(hit.value) : ''
    })
    rows.push(row)
  }
  const missing = fields.filter((field) => !found.has(field))
  if (missing.length === fields.length) {
    return { ok: false, error: 'missing', missing }
  }

  if (fields.length === 1) {
    let list = rows.map((row) => row[0] ?? '')
    if (uniq) list = uniqueList(list)
    if (sort === 'asc') list = [...list].sort(compareNumericStrings)
    else if (sort === 'desc') list = [...list].sort((a, b) => compareNumericStrings(b, a))
    return { ok: true, list, table: null, total: records.length, fields, missing }
  }

  let finalRows = rows
  if (uniq) {
    const seen = new Set<string>()
    finalRows = rows.filter((row) => {
      const key = JSON.stringify(row)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  if (sort !== 'none') {
    const dir = sort === 'asc' ? 1 : -1
    finalRows = [...finalRows].sort(
      (a, b) => compareNumericStrings(a[0] ?? '', b[0] ?? '') * dir,
    )
  }
  return {
    ok: true,
    list: [],
    table: { headers: [...fields], rows: finalRows },
    total: records.length,
    fields,
    missing,
  }
}

/**
 * 从原文提取字段（支持 JSON 数组、包装对象、JSON Lines、
 * 夹带 JSON 的文本、JS 对象字面量及 key: value 键值文本）：
 * - 单字段：返回扁平 list，继续走 CSV / 列表展示；
 * - 多字段：返回 table（headers + rows），走表格展示。
 */
export function extractFieldsFromText(
  text: string,
  fields: string[],
  sort: TableSortMode,
  uniq: boolean,
): FieldExtractOutcome {
  const source = text.trim()
  if (!source) return { ok: false, error: 'empty', missing: [] }

  try {
    const parsed: unknown = JSON.parse(source)
    const records = selectRecordsFromValue(parsed, fields)
    if (records) {
      if (records.length === 0) return { ok: false, error: 'empty', missing: [] }
      return buildFieldOutcome(records, fields, sort, uniq)
    }
  } catch {
    /* 非标准 JSON，继续尝试宽松解析 */
  }

  const candidates: unknown[][] = []
  const jsonLines = parseJsonLines(source)
  if (jsonLines) candidates.push(jsonLines)
  const embedded = parseEmbeddedJson(source, fields)
  if (embedded) candidates.push(embedded)
  const looseObjects = parseLooseObjects(source)
  if (looseObjects) candidates.push(looseObjects)
  const keyValue = parseKeyValueLines(source)
  if (keyValue) candidates.push(keyValue)

  if (candidates.length === 0) return { ok: false, error: 'format', missing: [] }
  let best = candidates[0]!
  let bestHits = countFieldHits(best, fields)
  for (const candidate of candidates.slice(1)) {
    const hits = countFieldHits(candidate, fields)
    if (hits > bestHits || (hits === bestHits && candidate.length > best.length)) {
      best = candidate
      bestHits = hits
    }
  }
  if (best.length === 0) return { ok: false, error: 'empty', missing: [] }
  return buildFieldOutcome(best, fields, sort, uniq)
}

/** 兼容旧调用名 */
export const extractFieldsFromJson = extractFieldsFromText

/** 复制 / 导出 TXT 使用制表符分隔，粘贴进表格软件可直接分列 */
export function tableToTsv(table: ExtractedTable): string {
  const rows = [table.headers, ...table.rows]
  return rows
    .map((row) =>
      row
        .map((cell) => cell.replace(/\t/g, ' ').replace(/\r?\n/g, ' '))
        .join('\t'),
    )
    .join('\n')
}

function csvCell(cell: string): string {
  if (/[",\r\n]/.test(cell)) return `"${cell.replace(/"/g, '""')}"`
  return cell
}

export function tableToCsv(table: ExtractedTable): string {
  return [table.headers, ...table.rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\n')
}

function xmlEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function excelSafeCell(value: string): string {
  return value.length > 32767 ? `${value.slice(0, 32765)}…` : value
}

function columnName(index: number): string {
  let n = index + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function displayWidth(value: string): number {
  let width = 0
  for (const ch of value) width += ch.charCodeAt(0) > 255 ? 2 : 1
  return width
}

function buildSheetXml(table: ExtractedTable): string {
  const colCount = table.headers.length
  const cols = Array.from({ length: colCount }, (_, index) => {
    let max = displayWidth(table.headers[index] ?? '')
    for (const row of table.rows) {
      max = Math.max(max, displayWidth(row[index] ?? ''))
    }
    const width = Math.min(45, Math.max(9, max + 2))
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
  }).join('')

  const buildRow = (values: string[], rowIndex: number, header: boolean): string => {
    const cells = table.headers
      .map((headerName, colIndex) => {
        const raw = header ? headerName : (values[colIndex] ?? '')
        const text = xmlEscape(excelSafeCell(raw))
        const ref = `${columnName(colIndex)}${rowIndex + 1}`
        return `<c r="${ref}" t="inlineStr"${header ? ' s="1"' : ''}><is><t xml:space="preserve">${text}</t></is></c>`
      })
      .join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }

  const rowsXml = [
    buildRow(table.headers, 0, true),
    ...table.rows.map((row, index) => buildRow(row, index + 1, false)),
  ].join('')

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  )
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  name: string
  data: Uint8Array
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** 无依赖生成 XLSX（ZIP Store 模式），避免为导出引入额外打包体积 */
function buildZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const now = new Date()
  const dosTime =
    (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)
  const dosDate =
    ((Math.max(1980, now.getFullYear()) - 1980) << 9) |
    ((now.getMonth() + 1) << 5) |
    now.getDate()

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    const crc = crc32(entry.data)

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true)
    lv.setUint16(8, 0, true)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, entry.data.length, true)
    lv.setUint32(22, entry.data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, entry.data.length, true)
    cv.setUint32(24, entry.data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)

    localParts.push(local, entry.data)
    centralParts.push(central)
    offset += local.length + entry.data.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  return concatBytes([...localParts, ...centralParts, eocd])
}

export function tableToXlsxBytes(table: ExtractedTable): Uint8Array {
  const encoder = new TextEncoder()
  const files: Array<{ name: string; text: string }> = [
    {
      name: '[Content_Types].xml',
      text:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      text:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      text:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>' +
        '</workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'xl/styles.xml',
      text:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      text: buildSheetXml(table),
    },
  ]

  return buildZip(
    files.map((file) => ({
      name: file.name,
      data: encoder.encode(file.text),
    })),
  )
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk)
    for (let j = 0; j < slice.length; j++) binary += String.fromCharCode(slice[j]!)
  }
  return btoa(binary)
}

export function tableToXlsxBase64(table: ExtractedTable): string {
  return bytesToBase64(tableToXlsxBytes(table))
}