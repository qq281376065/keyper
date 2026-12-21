import type { ZsetEntry, ZsetOrder, ZsetRangeQueryOptions } from '@shared/types'
import { ZSET_LOOKUP_NEIGHBORS_MAX } from '@shared/limits'
import { localParts, offsetText, pad } from './timestamp'

/**
 * ZSet 全局查询的纯逻辑：
 * 1) mock 预览与单测共用的内存查询（与真实 Redis 行为对齐：升序为分数+成员字典序，降序为整体逆序）；
 * 2) 时间范围换算（本地零点、Unix 秒/毫秒、本地时区展示）与边界输入校验。
 * 不依赖 React / window，可在主进程之外独立测试。
 */

/** mock 内模拟 Redis 升序：分数数值升序，同分按成员字典序升序 */
export function sortZsetEntriesAsc(entries: ZsetEntry[]): ZsetEntry[] {
  return [...entries].sort((a, b) => {
    const diff = Number(a.score) - Number(b.score)
    if (diff !== 0 && !Number.isNaN(diff)) return diff
    return a.member < b.member ? -1 : a.member > b.member ? 1 : 0
  })
}

export interface InMemoryZsetLookup {
  status: 'found' | 'missing'
  score: string | null
  rank: number | null
  total: number
  neighbors?: ZsetEntry[]
}

/** 内存精确查找：只按成员定位并算出全局降序排名，不改造/裁剪成员原文 */
export function lookupZsetEntries(
  entries: ZsetEntry[],
  member: string,
  neighborsRadius = 0,
): InMemoryZsetLookup {
  const total = entries.length
  const found = entries.find((entry) => entry.member === member)
  if (!found) return { status: 'missing', score: null, rank: null, total }
  const desc = [...sortZsetEntriesAsc(entries)].reverse()
  const index = desc.findIndex((entry) => entry.member === member)
  const rank = index + 1
  const radius = Math.min(
    Math.max(Math.floor(Number(neighborsRadius) || 0), 0),
    ZSET_LOOKUP_NEIGHBORS_MAX,
  )
  if (radius <= 0) {
    return { status: 'found', score: found.score, rank, total }
  }
  const start = Math.max(0, index - radius)
  const stop = Math.min(total - 1, index + radius)
  const neighbors = desc.slice(start, stop + 1).map((entry, offset) => ({
    ...entry,
    rank: start + offset + 1,
  }))
  return { status: 'found', score: found.score, rank, total, neighbors }
}

/** 校验单个分数边界输入：留空合法（表示不限），支持 -inf/+inf 与有限数字 */
export function isValidZsetScoreBound(raw: string): boolean {
  const text = String(raw ?? '').trim()
  if (!text) return true
  if (/^[+-]?inf$/i.test(text)) return true
  return Number.isFinite(Number(text))
}

/**
 * 普通数值范围校验：任一输入非法、或有限下限大于有限上限时返回 false。
 * 下界 -inf / 留空、上界 +inf / 留空均合法。
 */
export function isValidZsetNumericRange(min: string, max: string): boolean {
  if (!isValidZsetScoreBound(min) || !isValidZsetScoreBound(max)) return false
  const low = parseNumericBound(min, Number.NEGATIVE_INFINITY)
  const high = parseNumericBound(max, Number.POSITIVE_INFINITY)
  if (low === null || high === null) return false
  return low <= high
}

function passesMin(score: number, bound: number, inclusive: boolean): boolean {
  if (bound === Number.NEGATIVE_INFINITY) return true
  if (bound === Number.POSITIVE_INFINITY) return false
  return inclusive ? score >= bound : score > bound
}

function passesMax(score: number, bound: number, inclusive: boolean): boolean {
  if (bound === Number.POSITIVE_INFINITY) return true
  if (bound === Number.NEGATIVE_INFINITY) return false
  return inclusive ? score <= bound : score < bound
}

/** 解析边界字符串为数值；空字符串取 fallback；非法返回 null */
function parseNumericBound(raw: string, fallback: number): number | null {
  const text = String(raw ?? '').trim()
  if (!text) return fallback
  if (/^[+-]?inf$/i.test(text)) return text.startsWith('-') ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
  const numeric = Number(text)
  return Number.isFinite(numeric) ? numeric : null
}

export interface InMemoryZsetRange {
  status: 'ok' | 'error'
  total: number
  entries: ZsetEntry[]
  message?: string
}

/** 内存范围查询：与主进程一致，先得到匹配总数，再按 offset/limit 仅返回当前页 */
export function rangeZsetEntries(
  entries: ZsetEntry[],
  options: ZsetRangeQueryOptions,
): InMemoryZsetRange {
  const low = parseNumericBound(options.min, Number.NEGATIVE_INFINITY)
  const high = parseNumericBound(options.max, Number.POSITIVE_INFINITY)
  if (low === null || high === null) {
    return { status: 'error', total: 0, entries: [], message: 'invalid score bound' }
  }
  const minInclusive = options.minInclusive !== false
  const maxInclusive = options.maxInclusive !== false
  const matched = sortZsetEntriesAsc(entries).filter((entry) => {
    const score = Number(entry.score)
    if (!Number.isFinite(score)) return false
    return passesMin(score, low, minInclusive) && passesMax(score, high, maxInclusive)
  })
  const order: ZsetOrder = options.order === 'asc' ? 'asc' : 'desc'
  const ordered = order === 'asc' ? matched : [...matched].reverse()
  const offset = Math.max(Math.floor(Number(options.offset) || 0), 0)
  const limitRaw = Math.floor(Number(options.limit) || 0)
  const limit = limitRaw > 0 ? Math.min(limitRaw, 200) : 100
  return {
    status: 'ok',
    total: matched.length,
    entries: ordered.slice(offset, offset + limit).map((entry) => ({ ...entry })),
  }
}

/* ---------------------------------------------------------------- 时间范围换算 */

export type ZsetTimeUnit = 's' | 'ms'

export interface LocalDayRange {
  startMs: number
  endMs: number
}

/**
 * 本地「今天」：本地零点至次日本地零点。
 * 用 Date(y, m, d+1) 而不是 +24h，夏令时切换日也得到正确的本地零点边界。
 */
export function localDayRange(now: Date): LocalDayRange {
  const startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime()
  const endMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0).getTime()
  return { startMs, endMs }
}

/** 毫秒时间戳 → datetime-local 输入值（YYYY-MM-DDTHH:mm:ss，本地时间） */
export function formatLocalDateTimeInput(ms: number): string {
  const p = localParts(ms)
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`
}

/**
 * 解析 datetime-local 输入（本地时间，不带时区后缀）。
 * 拒绝非法日期/时间；夏令时跳过的本地时刻交给 Date 按本地规则归一化，
 * 随后实际生效的数值边界会展示给用户确认。
 */
export function parseLocalDateTimeInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6] ?? '0')
  if (month < 1 || month > 12) return null
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null
  const daysInMonth = new Date(year, month, 0).getDate()
  if (day < 1 || day > daysInMonth) return null
  const ms = new Date(year, month - 1, day, hour, minute, second, 0).getTime()
  return Number.isFinite(ms) ? ms : null
}

/** 本地时间毫秒 → Unix 秒 / 毫秒数值边界字符串（秒向下取整到整秒） */
export function epochBoundaryText(ms: number, unit: ZsetTimeUnit): string {
  return unit === 's' ? String(Math.floor(ms / 1000)) : String(Math.trunc(ms))
}

export interface TimeRangeComputation {
  ok: boolean
  error?: 'parse' | 'order'
  startMs?: number
  endMs?: number
  startValue?: string
  endValue?: string
  timezoneStart?: string
  timezoneEnd?: string
  timezoneLabel?: string
}

/**
 * 把本地起止时间与用户明确选择的 Unix 秒/毫秒换算成实际数值边界。
 * 展示本地时区：起止跨夏令时切换时分别给出两个偏移，避免只显示一个造成误解。
 */
export function computeZsetTimeBoundaries(
  startInput: string,
  endInput: string,
  unit: ZsetTimeUnit,
): TimeRangeComputation {
  const startMs = parseLocalDateTimeInput(startInput)
  const endMs = parseLocalDateTimeInput(endInput)
  if (startMs === null || endMs === null) return { ok: false, error: 'parse' }
  if (endMs <= startMs) return { ok: false, error: 'order', startMs, endMs }
  const startValue = epochBoundaryText(startMs, unit)
  const endValue = epochBoundaryText(endMs, unit)
  if (Number(endValue) <= Number(startValue)) {
    return { ok: false, error: 'order', startMs, endMs, startValue, endValue }
  }
  const timezoneStart = offsetText(localParts(startMs).offset)
  const timezoneEnd = offsetText(localParts(endMs).offset)
  return {
    ok: true,
    startMs,
    endMs,
    startValue,
    endValue,
    timezoneStart,
    timezoneEnd,
    timezoneLabel: timezoneStart === timezoneEnd ? timezoneStart : `${timezoneStart} / ${timezoneEnd}`,
  }
}

/** 区间记号：[a, b] / [a, b) / (a, b] / (a, b)；留空显示 -inf / +inf */
export function formatZsetBoundNotation(
  min: string,
  max: string,
  minInclusive = true,
  maxInclusive = true,
): string {
  const minText = String(min ?? '').trim() || '-inf'
  const maxText = String(max ?? '').trim() || '+inf'
  return `${minInclusive ? '[' : '('}${minText}, ${maxText}${maxInclusive ? ']' : ')'}`
}