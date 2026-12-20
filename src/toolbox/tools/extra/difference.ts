import { diffArrays, diffChars } from 'diff'
import { parse, stringify, isLosslessNumber, compareLosslessNumber } from 'lossless-json'

export type DiffPart = { value: string; added: boolean; removed: boolean }
export type ChangeRow = {
  kind: 'add' | 'drop' | 'change' | 'equal'
  a?: string
  b?: string
  lineA?: number
  lineB?: number
  path?: string
  parts?: DiffPart[]
}

export interface LineDiffOptions {
  /** 忽略所有空白字符（兼容旧版布尔参数） */
  ignoreSpace?: boolean
  ignoreCase?: boolean
  ignoreBlank?: boolean
}

function normalizeLineOptions(value: boolean | LineDiffOptions): Required<LineDiffOptions> {
  if (typeof value === 'boolean') {
    return { ignoreSpace: value, ignoreCase: false, ignoreBlank: false }
  }
  return {
    ignoreSpace: !!value.ignoreSpace,
    ignoreCase: !!value.ignoreCase,
    ignoreBlank: !!value.ignoreBlank,
  }
}

export function compareLines(
  a: string,
  b: string,
  ignoreOrOptions: boolean | LineDiffOptions = false,
): ChangeRow[] | null {
  const options = normalizeLineOptions(ignoreOrOptions)
  type Entry = { text: string; no: number }
  const split = (s: string): Entry[] => {
    if (!s) return []
    const list = s.split(/\r?\n/).map((text, i) => ({ text, no: i + 1 }))
    return options.ignoreBlank ? list.filter((entry) => entry.text.trim() !== '') : list
  }
  const left = split(a)
  const right = split(b)
  if (left.length + right.length > 20000) return null
  const norm = (line: string) => {
    let value = line
    if (options.ignoreSpace) value = value.replace(/\s/g, '')
    if (options.ignoreCase) value = value.toLowerCase()
    return value
  }
  const changes = diffArrays(
    left.map((entry) => norm(entry.text)),
    right.map((entry) => norm(entry.text)),
    { timeout: 150, maxEditLength: 3000 },
  )
  if (!changes) return null
  const rows: ChangeRow[] = []
  let i = 0
  let j = 0
  let budget = 50000
  for (let k = 0; k < changes.length; k++) {
    const c = changes[k]
    if (!c.added && !c.removed) {
      for (let n = 0; n < c.count; n++) {
        const l = left[i++]
        const r = right[j++]
        rows.push({ kind: 'equal', a: l.text, b: r.text, lineA: l.no, lineB: r.no })
      }
      continue
    }
    const removed = c.removed ? c.count : 0
    const added = c.added ? c.count : changes[k + 1]?.added ? changes[++k].count : 0
    for (let n = 0; n < Math.max(removed, added); n++) {
      const x = n < removed ? left[i++] : undefined
      const y = n < added ? right[j++] : undefined
      const row: ChangeRow = {
        kind: x === undefined ? 'add' : y === undefined ? 'drop' : 'change',
        a: x?.text,
        b: y?.text,
        lineA: x?.no,
        lineB: y?.no,
      }
      if (x && y && (budget -= x.text.length + y.text.length) > 0) {
        row.parts = diffChars(x.text, y.text, { maxEditLength: 150 })
      }
      rows.push(row)
    }
  }
  return rows
}

export function diffCounts(rows: ChangeRow[]): { add: number; drop: number; change: number } {
  const counts = { add: 0, drop: 0, change: 0 }
  for (const row of rows) {
    if (row.kind === 'add') counts.add++
    else if (row.kind === 'drop') counts.drop++
    else if (row.kind === 'change') counts.change++
  }
  return counts
}

export interface UnifiedPatchOptions {
  context?: number
  leftLabel?: string
  rightLabel?: string
}

type HunkRange = { start: number; end: number }

/** 根据行级对比结果生成统一格式 Patch（可用于 git apply / patch） */
export function buildUnifiedPatch(
  rows: ChangeRow[],
  options: UnifiedPatchOptions = {},
): string {
  const context = Math.max(0, options.context ?? 3)
  const leftLabel = options.leftLabel ?? 'a'
  const rightLabel = options.rightLabel ?? 'b'
  const changed: number[] = []
  for (let i = 0; i < rows.length; i++) if (rows[i].kind !== 'equal') changed.push(i)
  if (!changed.length) return ''

  const ranges: HunkRange[] = []
  for (const index of changed) {
    const start = Math.max(0, index - context)
    const end = Math.min(rows.length - 1, index + context)
    const last = ranges[ranges.length - 1]
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end)
    else ranges.push({ start, end })
  }

  const preOld: number[] = new Array(rows.length + 1)
  const preNew: number[] = new Array(rows.length + 1)
  let oldNo = 1
  let newNo = 1
  for (let i = 0; i < rows.length; i++) {
    preOld[i] = oldNo
    preNew[i] = newNo
    const row = rows[i]
    if (row.kind === 'equal' || row.kind === 'drop' || row.kind === 'change') oldNo++
    if (row.kind === 'equal' || row.kind === 'add' || row.kind === 'change') newNo++
  }
  preOld[rows.length] = oldNo
  preNew[rows.length] = newNo

  const out: string[] = [`--- ${leftLabel}`, `+++ ${rightLabel}`]
  for (const range of ranges) {
    let oldCount = 0
    let newCount = 0
    for (let i = range.start; i <= range.end; i++) {
      const kind = rows[i].kind
      if (kind === 'equal' || kind === 'drop' || kind === 'change') oldCount++
      if (kind === 'equal' || kind === 'add' || kind === 'change') newCount++
    }
    const oldStart = oldCount === 0 ? Math.max(0, preOld[range.start] - 1) : preOld[range.start]
    const newStart = newCount === 0 ? Math.max(0, preNew[range.start] - 1) : preNew[range.start]
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)
    for (let i = range.start; i <= range.end; i++) {
      const row = rows[i]
      if (row.kind === 'equal') out.push(' ' + (row.a ?? ''))
      else if (row.kind === 'drop') out.push('-' + (row.a ?? ''))
      else if (row.kind === 'add') out.push('+' + (row.b ?? ''))
      else {
        out.push('-' + (row.a ?? ''))
        out.push('+' + (row.b ?? ''))
      }
    }
  }
  return out.join('\n')
}

export interface JsonDiffOptions {
  /** 数组按指定属性匹配（如 id、name）；留空时按索引比较 */
  arrayKey?: string
}

function isContainer(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !isLosslessNumber(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return isContainer(value) && !Array.isArray(value)
}

function stringifyValue(value: unknown): string {
  const out = stringify(value)
  return out === undefined ? 'undefined' : out
}

export function compareJson(a: string, b: string, options: JsonDiffOptions = {}): ChangeRow[] {
  const rows: ChangeRow[] = []
  const arrayKey = options.arrayKey?.trim() || ''

  function keyedIndex(list: unknown[]): Map<string, unknown> | null {
    if (!arrayKey) return null
    const map = new Map<string, unknown>()
    for (const item of list) {
      if (!isPlainObject(item) || !Object.hasOwn(item, arrayKey)) return null
      const rawKey = item[arrayKey]
      if (isContainer(rawKey)) return null
      const token = rawKey === null ? 'null' : rawKey === undefined ? 'undefined' : stringifyValue(rawKey)
      if (map.has(token)) return null
      map.set(token, item)
    }
    return map
  }

  function walk(x: unknown, y: unknown, path: string) {
    if (x === y) return
    if (isLosslessNumber(x) && isLosslessNumber(y) && compareLosslessNumber(x, y) === 0) return
    if (Array.isArray(x) && Array.isArray(y) && arrayKey) {
      const leftMap = keyedIndex(x)
      const rightMap = keyedIndex(y)
      if (leftMap && rightMap) {
        const keys = [...new Set([...leftMap.keys(), ...rightMap.keys()])]
        for (const key of keys) {
          const itemPath = `${path}[${arrayKey}=${key}]`
          if (!rightMap.has(key)) {
            rows.push({ kind: 'drop', path: itemPath, a: stringifyValue(leftMap.get(key)) })
          } else if (!leftMap.has(key)) {
            rows.push({ kind: 'add', path: itemPath, b: stringifyValue(rightMap.get(key)) })
          } else {
            walk(leftMap.get(key), rightMap.get(key), itemPath)
          }
        }
        return
      }
    }
    if (isContainer(x) && isContainer(y) && Array.isArray(x) === Array.isArray(y)) {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        const part = Array.isArray(x)
          ? '[' + key + ']'
          : /^[A-Za-z_$][\w$]*$/.test(key)
            ? '.' + key
            : '[' + JSON.stringify(key) + ']'
        walk(
          Object.hasOwn(x, key) ? x[key] : undefined,
          Object.hasOwn(y, key) ? y[key] : undefined,
          path + part,
        )
      }
      return
    }
    const oldValue = stringifyValue(x)
    const newValue = stringifyValue(y)
    if (oldValue !== newValue)
      rows.push({
        kind: x === undefined ? 'add' : y === undefined ? 'drop' : 'change',
        path,
        a: oldValue,
        b: newValue,
      })
  }

  walk(parse(a), parse(b), '$')
  return rows
}

export type JsonPatchOp = {
  op: 'add' | 'remove' | 'replace'
  path: string
  value?: unknown
}

function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1')
}

/** 生成 RFC 6902 JSON Patch（数组按索引处理，保证操作顺序合法） */
export function buildJsonPatch(a: string, b: string): JsonPatchOp[] {
  const ops: JsonPatchOp[] = []
  const sameValue = (x: unknown, y: unknown): boolean => {
    if (x === y) return true
    if (isLosslessNumber(x) && isLosslessNumber(y)) return compareLosslessNumber(x, y) === 0
    return false
  }

  function walk(x: unknown, y: unknown, path: string) {
    if (x === undefined) {
      ops.push({ op: 'add', path, value: y })
      return
    }
    if (y === undefined) {
      ops.push({ op: 'remove', path })
      return
    }
    if (sameValue(x, y)) return
    if (Array.isArray(x) && Array.isArray(y)) {
      const common = Math.min(x.length, y.length)
      for (let i = 0; i < common; i++) walk(x[i], y[i], `${path}/${i}`)
      for (let i = x.length - 1; i >= y.length; i--) ops.push({ op: 'remove', path: `${path}/${i}` })
      for (let i = x.length; i < y.length; i++) ops.push({ op: 'add', path: `${path}/${i}`, value: y[i] })
      return
    }
    if (isPlainObject(x) && isPlainObject(y)) {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        walk(
          Object.hasOwn(x, key) ? x[key] : undefined,
          Object.hasOwn(y, key) ? y[key] : undefined,
          `${path}/${escapePointerToken(key)}`,
        )
      }
      return
    }
    ops.push({ op: 'replace', path, value: y })
  }

  walk(parse(a), parse(b), '')
  return ops
}

export function stringifyJsonPatch(ops: JsonPatchOp[]): string {
  return stringify(ops, undefined, 2) ?? '[]'
}