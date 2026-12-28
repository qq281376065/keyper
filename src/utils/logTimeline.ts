import type { LogEntry } from '@shared/types'
import { formatLogTimestamp } from '@shared/log-query'
import { logSeverity } from './log'

export const LOG_FIELDS = ['time', 'connection', 'action', 'detail', 'result', 'cost'] as const
export type LogField = (typeof LOG_FIELDS)[number]
export type LogFilter = 'all' | 'changes' | 'deletes' | 'failed'
export type LogSort = `${LogField}-${'asc' | 'desc'}`

function sortValue(entry: LogEntry, field: LogField): string | number {
  switch (field) {
    case 'connection': return entry.connectionName
    case 'time': return entry.timestamp
    case 'action': return entry.action
    case 'detail': return entry.detail
    case 'result': return `${entry.ok ? '0' : '1'} ${entry.result}`
    case 'cost': return entry.costMs ?? 0
  }
}

export function buildTimeline(entries: LogEntry[], filter: LogFilter, sort: LogSort, locale: string) {
  const [field, direction] = sort.split('-') as [LogField, string]
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const counts = { all: entries.length, changes: 0, deletes: 0, failed: 0 }
  const hours = new Map<string, number>()
  const rows = entries.flatMap((entry, index) => {
    const severity = logSeverity(entry.action, entry.detail)
    const change = severity !== 'normal'
    const deletion = severity === 'danger'
    if (change) counts.changes++
    if (deletion) counts.deletes++
    if (!entry.ok) counts.failed++
    if ((filter === 'changes' && !change) || (filter === 'deletes' && !deletion)
      || (filter === 'failed' && entry.ok)) return []

    const timestamp = formatLogTimestamp(entry.timestamp)
    const time = timestamp.slice(11)
    const hour = field === 'time' ? time.slice(0, 2) + ':00' : ''
    if (hour) hours.set(hour, (hours.get(hour) ?? 0) + 1)
    const tone = deletion ? 'delete' : change ? 'write' : entry.action.includes('连接') ? 'connect' : 'read'
    return [{ entry, index, hour, time, timestamp, tone, value: sortValue(entry, field) }]
  })
  rows.sort((a, b) => {
    // 没有耗时的旧日志始终排在有测量值的记录之后。
    if (field === 'cost' && (a.entry.costMs == null || b.entry.costMs == null)) {
      return Number(a.entry.costMs == null) - Number(b.entry.costMs == null)
    }
    const cmp = typeof a.value === 'number' && typeof b.value === 'number'
      ? a.value - b.value
      : collator.compare(String(a.value), String(b.value))
    return direction === 'asc' ? cmp : -cmp
  })
  return { rows, counts, hours, failures: rows.filter(({ entry }) => !entry.ok).length }
}

export type LogTimeline = ReturnType<typeof buildTimeline>
