import { VALUE_PAGE_MAX, VALUE_STRING_WHOLE_MAX_BYTES } from '@shared/limits'
import type { KeyValue, ZsetEntry } from '@shared/types'
import { utf8Bytes } from '@/utils/format'

/**
 * 第一阶段 R03 的复制/导出纯逻辑。
 *
 * 这里只做「数量、范围、完整性」判定与文本组装，方便单测覆盖
 * 完整 / 部分 / 失败 / 取消 四种结果；UI 与 store 共用同一口径。
 */
export type TransferScope = 'all' | 'loaded'
export type TransferAction = 'copy' | 'export'

export type TransferReason =
  | 'loaded-scope'
  | 'limit'
  | 'truncated'
  | 'incomplete-cursor'
  | 'count-mismatch'

export type TransferOutcome =
  | { status: 'complete'; count: number; total: number }
  | { status: 'partial'; count: number; total: number | null; reason: TransferReason }
  | { status: 'failed'; error: string }
  | { status: 'cancelled'; reason?: 'stale' | 'dialog' }

/** store.readWholeValue 的统一返回：完整 / 部分 / 失败 / 取消（切换键或库） */
export type WholeReadResult =
  | { status: 'complete'; value: KeyValue; count: number; total: number }
  | { status: 'partial'; value: KeyValue; count: number; total: number; reason: TransferReason }
  | { status: 'failed'; error: string }
  | { status: 'cancelled'; reason: 'stale' }

/** 统计值区实际持有的记录数（集合按元素计，不按文本行计） */
export function countValueRecords(value: KeyValue | null | undefined): number {
  if (!value) return 0
  const raw = value.value
  if (raw == null) return 0
  if (typeof raw === 'string') return raw.length > 0 ? 1 : 0
  if (Array.isArray(raw)) return raw.length
  return Object.keys(raw).length
}

/** zset 的结构化记录列表；兼容旧版文本行仅用于异常数据回退展示 */
export function zsetEntriesOf(value: KeyValue | null | undefined): ZsetEntry[] {
  if (!value || value.type !== 'zset' || !Array.isArray(value.value)) return []
  return value.value.map((item) => {
    if (item && typeof item === 'object') {
      const raw = item as Partial<ZsetEntry>
      const missing = raw.memberMissing === true || typeof raw.member !== 'string'
      return {
        ...raw,
        member: typeof raw.member === 'string' ? raw.member : '',
        score: typeof raw.score === 'string' ? raw.score : String(raw.score ?? ''),
        ...(missing ? { memberMissing: true } : {}),
      }
    }
    const text = String(item)
    const index = text.indexOf('::')
    return {
      member: index < 0 ? text.trim() : text.slice(0, index).trim(),
      score: index < 0 ? '' : text.slice(index + 2).trim(),
    }
  })
}

/** 展示 / 导出时才组装的 zset 文本行 */
export function formatZsetEntryLine(entry: ZsetEntry): string {
  return `${entry.member} :: ${entry.score}`
}

export function formatZsetEntriesText(entries: ZsetEntry[]): string {
  return entries.map(formatZsetEntryLine).join('\n')
}

/** 以双引号安全转义 redis-cli 参数：保留换行、引号、空格与空字符串 */
export function quoteRedisCliArg(value: string): string {
  let out = '"'
  for (const char of value) {
    if (char === '\\') out += '\\\\'
    else if (char === '"') out += '\\"'
    else if (char === '\n') out += '\\n'
    else if (char === '\r') out += '\\r'
    else if (char === '\t') out += '\\t'
    else out += char
  }
  return `${out}"`
}

export function zsetEntryAsCommand(key: string, entry: ZsetEntry): string {
  return `ZADD ${quoteRedisCliArg(key)} ${entry.score} ${quoteRedisCliArg(entry.member)}`
}

export function safeExportBaseName(key: string): string {
  return (key || 'value').replace(/[\\/:*?"<>|\r\n]/g, '_')
}

/** 导出全部前检查：超过现有读取上限时明确禁用完整导出 */
export function checkFullExportable(value: KeyValue | null | undefined): {
  allowed: boolean
  reason?: 'limit'
} {
  if (!value) return { allowed: true }
  if (value.type === 'string') {
    const totalBytes = value.length ?? (typeof value.value === 'string' ? utf8Bytes(value.value) : 0)
    return totalBytes > VALUE_STRING_WHOLE_MAX_BYTES ? { allowed: false, reason: 'limit' } : { allowed: true }
  }
  const total = value.length ?? countValueRecords(value)
  return total > VALUE_PAGE_MAX ? { allowed: false, reason: 'limit' } : { allowed: true }
}

export function exportFileName(
  key: string,
  outcome: Pick<
    Extract<TransferOutcome, { status: 'complete' | 'partial' }>,
    'status' | 'count'
  > & { total?: number | null },
  ext = 'txt',
): string {
  const base = safeExportBaseName(key)
  if (outcome.status !== 'partial') return `${base}.${ext}`
  const totalPart = outcome.total == null ? '' : `-of-${outcome.total}`
  return `${base}.partial-${outcome.count}${totalPart}.${ext}`
}

/** 校验「补读全部」返回的数据是否真的完整 */
export function evaluateWholeValue(
  snapshot: { key: string; type: string; knownTotal?: number; loadedCount: number },
  data: KeyValue,
): TransferOutcome {
  if (data.type !== snapshot.type || data.key !== snapshot.key) {
    return { status: 'failed', error: 'type-changed' }
  }
  const count = countValueRecords(data)
  const total = data.length ?? snapshot.knownTotal ?? count
  if (data.truncated) {
    return { status: 'partial', count, total, reason: 'truncated' }
  }
  if (data.nextCursor != null) {
    return { status: 'partial', count, total, reason: 'incomplete-cursor' }
  }
  if (data.length != null && count !== data.length) {
    return { status: 'partial', count, total, reason: 'count-mismatch' }
  }
  if (snapshot.knownTotal != null && count < snapshot.knownTotal) {
    return { status: 'partial', count, total, reason: 'count-mismatch' }
  }
  return { status: 'complete', count, total }
}

/** 把 evaluateWholeValue 的判定转成 store 返回结构 */
export function toWholeReadResult(data: KeyValue, outcome: TransferOutcome): WholeReadResult {
  if (outcome.status === 'complete') {
    return { status: 'complete', value: data, count: outcome.count, total: outcome.total }
  }
  if (outcome.status === 'partial') {
    return {
      status: 'partial',
      value: data,
      count: outcome.count,
      total: outcome.total ?? outcome.count,
      reason: outcome.reason,
    }
  }
  if (outcome.status === 'failed') return { status: 'failed', error: outcome.error }
  return { status: 'cancelled', reason: 'stale' }
}

/** 仅使用当前已加载内容时，判断它是否恰好等于完整集合 */
export function evaluateLoadedValue(value: KeyValue): Extract<TransferOutcome, { status: 'complete' | 'partial' }> {
  const count = countValueRecords(value)
  const total = value.type === 'string' ? count : (value.length ?? count)
  if (value.truncated) {
    return { status: 'partial', count, total, reason: 'truncated' }
  }
  if (value.nextCursor != null || (value.type !== 'string' && total > count)) {
    return { status: 'partial', count, total, reason: 'loaded-scope' }
  }
  return { status: 'complete', count, total }
}