import { isLosslessNumber, parse } from 'lossless-json'
import type {
  CompareFieldDiff,
  CompareJsonDiff,
  CompareLineRow,
  CompareMetaDiff,
  CompareResult,
  CompareSnapshot,
  CompareUnknownReason,
  CompareValueKind,
} from './types'

/**
 * 同引擎只读对比（R06）的纯逻辑。
 *
 * 主进程、Mock 与渲染层共用同一份判定：
 *  - 文本按原文精确比较；JSON 仅在顶层为对象/数组且可解析时按语义比较，
 *    借助 lossless-json 保留数字原文，避免超出安全整数范围的数字被舍入成相同；
 *  - 结果未知（读取失败、内容不完整、不支持的类型、TTL 未知）不能判成相同；
 *  - 只要存在已确认差异就判为不同，同时保留未知原因供界面展示。
 */

export const COMPARE_JSON_DIFF_MAX = 200
const MAX_JSON_PREVIEW_CHARS = 180
const MAX_LINE_DIFF_LINES = 300
const MAX_LINE_DIFF_ROWS = 400

type JsonNode =
  | { type: 'object'; entries: Map<string, JsonNode> }
  | { type: 'array'; items: JsonNode[] }
  | { type: 'string'; value: string }
  | { type: 'number'; raw: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'null' }

function toJsonNode(value: unknown, depth = 0): JsonNode {
  if (depth > 200) throw new Error('json too deep')
  if (value === null) return { type: 'null' }
  if (isLosslessNumber(value)) return { type: 'number', raw: value.toString() }
  if (typeof value === 'string') return { type: 'string', value }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return { type: 'number', raw: String(value) }
  }
  if (typeof value === 'boolean') return { type: 'boolean', value }
  if (Array.isArray(value)) {
    return { type: 'array', items: value.map((item) => toJsonNode(item, depth + 1)) }
  }
  if (typeof value === 'object') {
    const entries = new Map<string, JsonNode>()
    for (const key of Object.keys(value as Record<string, unknown>)) {
      entries.set(key, toJsonNode((value as Record<string, unknown>)[key], depth + 1))
    }
    return { type: 'object', entries }
  }
  throw new Error('unsupported json value')
}

function parseJsonContainer(text: string): JsonNode | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    const node = toJsonNode(parse(trimmed))
    return node.type === 'object' || node.type === 'array' ? node : null
  } catch {
    return null
  }
}

/** 顶层是对象或数组且为合法 JSON 时返回 true（标量仍按普通文本处理） */
export function isJsonContainerText(text: string): boolean {
  return parseJsonContainer(text) !== null
}

/** 按快照来源推断文本形态：对象/数组 JSON 记为 json，否则为普通文本 */
export function classifyCompareText(text: string, memcached = false): CompareValueKind {
  if (parseJsonContainer(text)) return memcached ? 'memcached-json' : 'json'
  return memcached ? 'memcached-text' : 'string'
}

function canonicalJson(node: JsonNode): string {
  switch (node.type) {
    case 'null':
      return 'null'
    case 'boolean':
      return node.value ? 'true' : 'false'
    case 'number':
      return node.raw
    case 'string':
      return JSON.stringify(node.value)
    case 'array':
      return `[${node.items.map(canonicalJson).join(',')}]`
    case 'object': {
      const keys = [...node.entries.keys()].sort()
      return `{${keys
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(node.entries.get(key)!)}`)
        .join(',')}}`
    }
  }
}

function nodePreview(node: JsonNode): string {
  let text: string
  switch (node.type) {
    case 'null':
      text = 'null'
      break
    case 'boolean':
      text = node.value ? 'true' : 'false'
      break
    case 'number':
      text = node.raw
      break
    case 'string':
      text = JSON.stringify(node.value)
      break
    case 'array':
    case 'object':
      text = canonicalJson(node)
      break
  }
  if (text.length > MAX_JSON_PREVIEW_CHARS) {
    return `${text.slice(0, MAX_JSON_PREVIEW_CHARS - 1)}…`
  }
  return text
}

function jsonChildPath(parent: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return `${parent}.${key}`
  return `${parent}[${JSON.stringify(key)}]`
}

interface JsonDiffCollector {
  out: CompareJsonDiff[]
  truncated: boolean
}

function pushJsonDiff(collector: JsonDiffCollector, entry: CompareJsonDiff): void {
  if (collector.out.length >= COMPARE_JSON_DIFF_MAX) {
    collector.truncated = true
    return
  }
  collector.out.push(entry)
}

function diffJsonNodes(
  left: JsonNode,
  right: JsonNode,
  path: string,
  collector: JsonDiffCollector,
): void {
  if (left.type !== right.type) {
    pushJsonDiff(collector, {
      path,
      state: 'type-changed',
      left: nodePreview(left),
      right: nodePreview(right),
    })
    return
  }
  switch (left.type) {
    case 'null':
      return
    case 'boolean':
    case 'number':
    case 'string': {
      const a = canonicalJson(left)
      const b = canonicalJson(right)
      if (a !== b) {
        pushJsonDiff(collector, {
          path,
          state: 'changed',
          left: nodePreview(left),
          right: nodePreview(right),
        })
      }
      return
    }
    case 'array': {
      const r = right as Extract<JsonNode, { type: 'array' }>
      const total = Math.max(left.items.length, r.items.length)
      for (let i = 0; i < total; i++) {
        const child = `${path}[${i}]`
        const a = left.items[i]
        const b = r.items[i]
        if (a && b) {
          diffJsonNodes(a, b, child, collector)
        } else if (a) {
          pushJsonDiff(collector, {
            path: child,
            state: 'only-left',
            left: nodePreview(a),
          })
        } else if (b) {
          pushJsonDiff(collector, {
            path: child,
            state: 'only-right',
            right: nodePreview(b),
          })
        }
      }
      return
    }
    case 'object': {
      const r = right as Extract<JsonNode, { type: 'object' }>
      const keys = [...new Set([...left.entries.keys(), ...r.entries.keys()])].sort()
      for (const key of keys) {
        const child = jsonChildPath(path, key)
        const a = left.entries.get(key)
        const b = r.entries.get(key)
        if (a && b) {
          diffJsonNodes(a, b, child, collector)
        } else if (a) {
          pushJsonDiff(collector, {
            path: child,
            state: 'only-left',
            left: nodePreview(a),
          })
        } else if (b) {
          pushJsonDiff(collector, {
            path: child,
            state: 'only-right',
            right: nodePreview(b),
          })
        }
      }
      return
    }
  }
}

function firstDiffOffset(left: string, right: string): number {
  if (left === right) return -1
  const total = Math.min(left.length, right.length)
  for (let i = 0; i < total; i++) {
    if (left.charCodeAt(i) !== right.charCodeAt(i)) return i
  }
  return total
}

function splitDisplayLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/)
}

function buildLineRows(
  left: string,
  right: string,
): { lines?: CompareLineRow[]; truncated: boolean } {
  const a = splitDisplayLines(left)
  const b = splitDisplayLines(right)
  if (a.length > MAX_LINE_DIFF_LINES || b.length > MAX_LINE_DIFF_LINES) {
    return { truncated: true }
  }
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  type RawOp =
    | { kind: 'same'; leftNo: number; rightNo: number; left: string; right: string }
    | { kind: 'removed'; leftNo: number; left: string }
    | { kind: 'added'; rightNo: number; right: string }

  const ops: RawOp[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'same', leftNo: i + 1, rightNo: j + 1, left: a[i], right: b[j] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'removed', leftNo: i + 1, left: a[i] })
      i++
    } else {
      ops.push({ kind: 'added', rightNo: j + 1, right: b[j] })
      j++
    }
  }
  while (i < n) {
    ops.push({ kind: 'removed', leftNo: i + 1, left: a[i] })
    i++
  }
  while (j < m) {
    ops.push({ kind: 'added', rightNo: j + 1, right: b[j] })
    j++
  }

  const rows: CompareLineRow[] = []
  let removed: Array<{ no: number; text: string }> = []
  let added: Array<{ no: number; text: string }> = []
  let truncated = false
  const pushRow = (row: CompareLineRow): void => {
    if (rows.length >= MAX_LINE_DIFF_ROWS) {
      truncated = true
      return
    }
    rows.push(row)
  }
  const flush = (): void => {
    const paired = Math.min(removed.length, added.length)
    for (let k = 0; k < paired; k++) {
      pushRow({
        kind: 'changed',
        leftNo: removed[k].no,
        rightNo: added[k].no,
        left: removed[k].text,
        right: added[k].text,
      })
    }
    for (let k = paired; k < removed.length; k++) {
      pushRow({ kind: 'removed', leftNo: removed[k].no, left: removed[k].text })
    }
    for (let k = paired; k < added.length; k++) {
      pushRow({ kind: 'added', rightNo: added[k].no, right: added[k].text })
    }
    removed = []
    added = []
  }
  for (const op of ops) {
    if (op.kind === 'same') {
      flush()
      pushRow({ kind: 'same', leftNo: op.leftNo, rightNo: op.rightNo, left: op.left, right: op.right })
    } else if (op.kind === 'removed') {
      removed.push({ no: op.leftNo, text: op.left })
    } else {
      added.push({ no: op.rightNo, text: op.right })
    }
  }
  flush()
  return { lines: rows, truncated }
}

function isJsonKind(kind: CompareValueKind | undefined): boolean {
  return kind === 'json' || kind === 'memcached-json'
}

function contentFamily(kind: CompareValueKind | undefined): 'text' | 'hash' | 'unsupported' {
  if (kind === 'hash') return 'hash'
  if (
    kind === 'string' ||
    kind === 'json' ||
    kind === 'memcached-text' ||
    kind === 'memcached-json'
  ) {
    return 'text'
  }
  return 'unsupported'
}

function asHash(value: string | Record<string, string> | null): Record<string, string> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  return {}
}

function compareTtlState(
  leftTtl: number | undefined,
  rightTtl: number | undefined,
): 'same' | 'different' | 'unknown' {
  const known = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isFinite(value) && (value === -1 || value >= 0)
  if (!known(leftTtl) || !known(rightTtl)) return 'unknown'
  if (leftTtl === -1 && rightTtl === -1) return 'same'
  if (leftTtl === -1 || rightTtl === -1) return 'different'
  return leftTtl === rightTtl ? 'same' : 'different'
}

function compareHashRecords(
  left: Record<string, string>,
  right: Record<string, string>,
): { fields: CompareFieldDiff[]; different: boolean } {
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()
  let different = false
  const fields: CompareFieldDiff[] = keys.map((field) => {
    const hasLeft = Object.prototype.hasOwnProperty.call(left, field)
    const hasRight = Object.prototype.hasOwnProperty.call(right, field)
    if (hasLeft && hasRight) {
      if (left[field] === right[field]) {
        return { field, state: 'same', left: left[field], right: right[field] }
      }
      different = true
      return { field, state: 'changed', left: left[field], right: right[field] }
    }
    different = true
    if (hasLeft) return { field, state: 'only-left', left: left[field] }
    return { field, state: 'only-right', right: right[field] }
  })
  return { fields, different }
}

/**
 * 比较两份只读快照。
 *
 * 判定顺序：
 *  - 任一侧读取失败 → unknown（附 left-error / right-error）；
 *  - 双方都不存在 → both-missing（不算相同）；
 *  - 仅一侧不存在 → different（existence）；
 *  - 类型不同 / TTL 不同 / Memcached 元数据不同 → different；
 *  - 内容仅在双方完整时参与“已确认差异”判定；任一侧不完整时仍展示
 *    已加载部分的差异预览，但结论保持 unknown，绝不判成相同。
 */
export function compareSnapshots(left: CompareSnapshot, right: CompareSnapshot): CompareResult {
  const differences: CompareResult['differences'] = []
  const reasons: CompareUnknownReason[] = []
  const addDiff = (kind: CompareResult['differences'][number]): void => {
    if (!differences.includes(kind)) differences.push(kind)
  }
  const addReason = (reason: CompareUnknownReason): void => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }

  const finish = (
    verdict: CompareResult['verdict'],
    extra: Partial<CompareResult> = {},
  ): CompareResult => ({
    verdict,
    differences,
    reasons,
    valueMode: 'none',
    ttlState: 'not-applicable',
    ...extra,
  })

  if (left.status === 'error' || right.status === 'error') {
    if (left.status === 'error') addReason('left-error')
    if (right.status === 'error') addReason('right-error')
    return finish('unknown')
  }

  if (left.status === 'missing' && right.status === 'missing') {
    return finish('both-missing')
  }

  if (left.status === 'missing' || right.status === 'missing') {
    addDiff('existence')
    const found = left.status === 'found' ? left : right
    const prefix = left.status === 'found' ? 'left' : 'right'
    if (found.completeness === 'partial') addReason(`${prefix}-incomplete`)
    if (found.completeness === 'unknown') {
      if (found.valueKind === 'unsupported' || found.completenessReason === 'unsupported-type') {
        addReason(`${prefix}-unsupported`)
      } else {
        addReason(`${prefix}-incomplete`)
      }
    }
    return finish('different')
  }

  /* 双方都存在 */
  const leftType = left.dataType ?? ''
  const rightType = right.dataType ?? ''
  const typeMismatch = leftType !== rightType
  if (typeMismatch) addDiff('type')

  for (const [prefix, snap] of [
    ['left', left],
    ['right', right],
  ] as const) {
    if (snap.valueKind === 'unsupported' || snap.completenessReason === 'unsupported-type') {
      addReason(`${prefix}-unsupported`)
    } else if (snap.completeness === 'partial') {
      addReason(`${prefix}-incomplete`)
    } else if (snap.completeness === 'unknown') {
      addReason(`${prefix}-incomplete`)
    }
  }

  const leftFamily = contentFamily(left.valueKind)
  const rightFamily = contentFamily(right.valueKind)
  const contentComparable = !typeMismatch && leftFamily === rightFamily && leftFamily !== 'unsupported'
  if (!typeMismatch && leftFamily !== rightFamily) {
    /* 类型字段相同但内容形态冲突（理论上不出现）：保守判为类型差异 */
    addDiff('type')
  }

  let valueMode: CompareResult['valueMode'] = 'none'
  const extra: Partial<CompareResult> = {}
  const contentComplete = left.completeness === 'complete' && right.completeness === 'complete'

  if (contentComparable) {
    if (leftFamily === 'text') {
      const leftText = typeof left.value === 'string' ? left.value : ''
      const rightText = typeof right.value === 'string' ? right.value : ''
      let handledAsJson = false
      if (isJsonKind(left.valueKind) && isJsonKind(right.valueKind)) {
        const leftNode = parseJsonContainer(leftText)
        const rightNode = parseJsonContainer(rightText)
        if (leftNode && rightNode) {
          handledAsJson = true
          valueMode = 'json'
          extra.jsonSemantic = true
          if (canonicalJson(leftNode) !== canonicalJson(rightNode)) {
            const collector: JsonDiffCollector = { out: [], truncated: false }
            diffJsonNodes(leftNode, rightNode, '$', collector)
            extra.jsonDiffs = collector.out
            if (collector.truncated) extra.jsonDiffsTruncated = true
            if (contentComplete) addDiff('content')
          }
        }
      }
      if (!handledAsJson) {
        valueMode = 'text'
        const offset = firstDiffOffset(leftText, rightText)
        if (offset >= 0) {
          extra.text = {
            leftLength: leftText.length,
            rightLength: rightText.length,
            firstDiffAt: offset,
          }
          const lineResult = buildLineRows(leftText, rightText)
          if (lineResult.lines) extra.lines = lineResult.lines
          if (lineResult.truncated) extra.linesTruncated = true
          if (contentComplete) addDiff('content')
        }
      }
    } else if (leftFamily === 'hash') {
      valueMode = 'hash'
      const result = compareHashRecords(asHash(left.value), asHash(right.value))
      extra.fields = result.fields
      if (result.different && contentComplete) addDiff('content')
    }
  }

  /* 过期策略：两侧都已知才比较；TTL 未知时整体不能判成相同 */
  const ttlState = compareTtlState(left.ttl, right.ttl)
  if (ttlState === 'unknown') {
    if (left.ttl === undefined) addReason('left-ttl-unknown')
    if (right.ttl === undefined) addReason('right-ttl-unknown')
  } else if (ttlState === 'different') {
    addDiff('ttl')
  }

  /* Memcached 可读元数据：flags / 字节数独立比较（字节数可发现非法 UTF-8 解码后同文本不同原文） */
  const metaDiffs: CompareMetaDiff[] = []
  const pushMeta = (key: CompareMetaDiff['key'], a?: number, b?: number): void => {
    if (a === undefined || b === undefined) return
    if (a !== b) metaDiffs.push({ key, left: String(a), right: String(b) })
  }
  if (left.meta && right.meta) {
    pushMeta('flags', left.meta.flags, right.meta.flags)
    pushMeta('bytes', left.meta.bytes, right.meta.bytes)
  }
  if (metaDiffs.length) {
    extra.metaDiffs = metaDiffs
    addDiff('meta')
  }

  const verdict: CompareResult['verdict'] =
    differences.length > 0 ? 'different' : reasons.length > 0 ? 'unknown' : 'same'

  return finish(verdict, { valueMode, ttlState, ...extra })
}