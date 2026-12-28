import type { LogEntry, LogQuery } from './types'

function pad(value: number, size = 2): string {
  return String(value).padStart(size, '0')
}

export function formatLogTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
    `${pad(date.getMilliseconds(), 3)}`
  )
}

/**
 * 日志时间轴、浏览器预览和主进程文件扫描共用。主进程先筛选再限量，
 * 避免在大文件中遗漏较早的匹配记录。
 */
export function createLogMatcher(query: LogQuery) {
  const keyword = query.keyword?.trim().toLowerCase()
  return (entry: LogEntry): boolean => {
    if (query.engine && entry.engine !== query.engine) return false
    if (query.connection && entry.connectionName !== query.connection) return false
    if (!keyword) return true
    const time = formatLogTimestamp(entry.timestamp).slice(11)
    return [entry.action, entry.detail, entry.result, entry.engine, entry.connectionName, time, entry.ok ? 'OK' : 'FAIL']
      .join(' ').toLowerCase().includes(keyword)
  }
}
