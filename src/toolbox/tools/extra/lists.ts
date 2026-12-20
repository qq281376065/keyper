export function setResults(a: string, b: string, trim: boolean, fold: boolean) {
  function index(s: string) {
    const items = new Map<string, string>()
    for (const line of s.split(/\r?\n/)) {
      const item = trim ? line.trim() : line
      const key = fold ? item.toLowerCase() : item
      if (item.trim() && !items.has(key)) items.set(key, item)
    }
    return items
  }
  const left = index(a),
    right = index(b)
  const both: string[] = [],
    onlyA: string[] = [],
    onlyB: string[] = []
  for (const [k, v] of left) (right.has(k) ? both : onlyA).push(v)
  for (const [k, v] of right) if (!left.has(k)) onlyB.push(v)
  return { both, all: [...left.values(), ...onlyB], onlyA, onlyB, xor: [...onlyA, ...onlyB] }
}

export const defaults = {
  trim: true,
  unique: true,
  blanks: true,
  order: 'keep',
  prefix: '',
  suffix: '',
  input: '\\n',
  output: '\\n',
}
const unescapeSep = (s: string) =>
  s.replace(/\\([ntr\\])/g, (_, ch) => (ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : '\\'))
export function processLines(value: string, o: typeof defaults) {
  if (!value) return ''
  const sep = unescapeSep(o.input)
  let lines = value.split(sep || '\n', 100001)
  if (lines.length > 100000) return null
  if (o.trim) lines = lines.map((line) => line.trim())
  if (o.blanks) lines = lines.filter((line) => line.trim())
  if (o.unique) lines = Array.from(new Set(lines))
  if (o.order !== 'keep') {
    const cmp = new Intl.Collator(undefined, { numeric: true }).compare
    lines.sort(cmp)
    if (o.order === 'down') lines.reverse()
  }
  if (value.length + lines.length * (o.prefix.length + o.suffix.length + o.output.length) > 4000000)
    return null
  return lines.map((item) => o.prefix + item + o.suffix).join(unescapeSep(o.output))
}

export type KeySpec = {
  template: string
  start: string
  end: string
  pad: string
  first: string
  last: string
  ids: string
}
export function makeKeys(o: KeySpec) {
  const has = (key: string) => o.template.includes('{' + key + '}')
  if (!has('i') && !has('date') && !has('id')) return null
  let start = 0n,
    count = 1,
    pad = 0,
    first = 0,
    days = 1
  if (has('i')) {
    if (!/^\d{1,30}$/.test(o.start) || !/^\d{1,30}$/.test(o.end) || !/^\d{1,2}$/.test(o.pad)) return null
    start = BigInt(o.start)
    count = Number(BigInt(o.end) - start + 1n)
    pad = Number(o.pad)
    if (count < 1 || count > 10000 || pad > 30) return null
  }
  if (has('date')) {
    first = Date.parse(o.first + 'T00:00:00Z')
    days = (Date.parse(o.last + 'T00:00:00Z') - first) / 86400000 + 1
    if (!Number.isInteger(days) || days < 1 || days > 10000) return null
  }
  const ids = has('id')
    ? o.ids
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : ['']
  if (!ids.length || ids.length * count * days > 10000) return null
  const rows: string[] = []
  let length = 0
  for (let d = 0; d < days; d++) {
    const date = new Date(first + 86400000 * d).toISOString().slice(0, 10)
    for (const id of ids)
      for (let i = 0; i < count; i++) {
        const index = (start + BigInt(i)).toString().padStart(pad, '0')
        if (o.template.length * Math.max(id.length, index.length, 10) > 4000000) return null
        const key = o.template.replace(/\{(i|date|id)\}/g, (_, token) =>
          token === 'i' ? index : token === 'date' ? date : id,
        )
        length += key.length
        if (length > 4000000) return null
        rows.push(key)
      }
  }
  return rows
}
