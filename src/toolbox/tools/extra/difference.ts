import { diffArrays, diffChars } from 'diff'
import { parse, stringify, isLosslessNumber, compareLosslessNumber } from 'lossless-json'

type Part = { value: string; added: boolean; removed: boolean }
export type ChangeRow = {
  kind: 'add' | 'drop' | 'change' | 'equal'
  a?: string
  b?: string
  lineA?: number
  lineB?: number
  path?: string
  parts?: Part[]
}

export function compareLines(a: string, b: string, ignore: boolean): ChangeRow[] | null {
  const lines = (s: string) => (s ? s.split(/\r?\n/) : [])
  const left = lines(a),
    right = lines(b)
  if (left.length + right.length > 20000) return null
  const norm = (line: string) => (ignore ? line.replace(/\s/g, '') : line)
  const changes = diffArrays(left.map(norm), right.map(norm), { timeout: 150, maxEditLength: 3000 })
  if (!changes) return null
  const rows: ChangeRow[] = []
  let i = 0,
    j = 0,
    budget = 50000
  for (let k = 0; k < changes.length; k++) {
    const c = changes[k]
    if (!c.added && !c.removed) {
      for (let n = 0; n < c.count; n++)
        rows.push({ kind: 'equal', a: left[i], b: right[j], lineA: ++i, lineB: ++j })
      continue
    }
    const removed = c.removed ? c.count : 0
    const added = c.added ? c.count : changes[k + 1]?.added ? changes[++k].count : 0
    for (let n = 0; n < Math.max(removed, added); n++) {
      const x = n < removed ? left[i] : undefined,
        y = n < added ? right[j] : undefined
      const row: ChangeRow = {
        kind: x === undefined ? 'add' : y === undefined ? 'drop' : 'change',
        a: x,
        b: y,
        lineA: x === undefined ? undefined : ++i,
        lineB: y === undefined ? undefined : ++j,
      }
      if (x && y && (budget -= x.length + y.length) > 0) {
        row.parts = diffChars(x, y, { maxEditLength: 150 })
      }
      rows.push(row)
    }
  }
  return rows
}

function isContainer(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !isLosslessNumber(value)
}
export function compareJson(a: string, b: string): ChangeRow[] {
  const rows: ChangeRow[] = []
  function walk(x: unknown, y: unknown, path: string) {
    if (x === y) return
    if (isLosslessNumber(x) && isLosslessNumber(y) && compareLosslessNumber(x, y) === 0) return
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
    const oldValue = stringify(x),
      newValue = stringify(y)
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
