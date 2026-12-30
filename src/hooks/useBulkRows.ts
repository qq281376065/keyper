import { useMemo, useRef } from 'react'
import type { BulkTask } from '@/store/session'
import type { RedisKeyItem, MemcachedKeyItem } from '@shared/types'
import { renamedKey } from '@/utils/renamedKey'

type Row = RedisKeyItem | MemcachedKeyItem
type Result = Pick<BulkTask, 'succeeded' | 'failed' | 'unknown' | 'notExecuted'>
type Sort = 'key' | 'ttl' | 'state' | 'size' | 'type' | null

export const bulkRowKey = (item: Row) => item.key

export function bulkIndex({ succeeded, failed, unknown, notExecuted }: Result) {
  const done = new Set(succeeded)
  const errors = new Map(failed.map(({ key, reason }) => [key, reason]))
  const uncertain = new Set(unknown)
  const skipped = new Set(notExecuted)
  return {
    isDone: (k: string) => done.has(k),
    isFailed: (k: string) => errors.has(k),
    isUnknown: (k: string) => uncertain.has(k),
    isNotExecuted: (k: string) => skipped.has(k),
    failReason: (k: string) => errors.get(k),
    rank: (k: string) => done.has(k) ? 0 : errors.has(k) ? 1 : uncertain.has(k) ? 2 : skipped.has(k) ? 3 : 4,
  }
}

function ttl(row: Row) {
  // 同一批的到期时间与剩余秒数顺序一致，无需在比较器里重复读取时钟。
  return 'ttl' in row ? row.ttl : row.expiresAt || -1
}

export function sortBulkRows<T extends Row>(rows: T[], sort: Sort, asc: boolean, status?: ReturnType<typeof bulkIndex>) {
  if (!sort) return rows
  if (sort === 'state' && status) {
    const groups: T[][] = [[], [], [], [], []]
    for (const row of rows) groups[status.rank(row.key)]!.push(row)
    return (asc ? groups : groups.reverse()).flat()
  }
  const dir = asc ? 1 : -1
  return rows.slice().sort((a, b) => {
    if (sort === 'key') return dir * a.key.localeCompare(b.key)
    if (sort === 'type' && 'type' in a && 'type' in b) return dir * a.type.localeCompare(b.type)
    if (sort === 'size' && 'bytes' in a && 'bytes' in b) return dir * (a.bytes - b.bytes)
    const x = ttl(a), y = ttl(b)
    if (x < 0 || y < 0) return Number(x < 0) - Number(y < 0)
    return dir * (x - y)
  })
}

export function useBulkRows<T extends Row>(
  task: (Result & { items: T[]; action: string }) | null,
  filter: string, sort: Sort, asc: boolean, from: string, to: string,
) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const keyword = filter.trim().toLowerCase()
  const items = task?.items
  const { succeeded, failed, unknown, notExecuted } = task ?? {}
  const status = useMemo(() => bulkIndex({
    succeeded: succeeded ?? [], failed: failed ?? [], unknown: unknown ?? [], notExecuted: notExecuted ?? [],
  }), [succeeded, failed, unknown, notExecuted])
  const summary = useMemo(() => {
    const originIndexMap = new Map<string, number>()
    const stats = new Map<string, number>()
    let totalBytes = 0
    items?.forEach((item, i) => {
      originIndexMap.set(item.key, i + 1)
      if ('type' in item) stats.set(item.type, (stats.get(item.type) ?? 0) + 1)
      if ('bytes' in item) totalBytes += item.bytes
    })
    return { originIndexMap, totalBytes, typeStats: [...stats.entries()].sort((a, b) => b[1] - a[1]) }
  }, [items])
  const rename = task?.action === 'rename'
  const renameChangeCount = useMemo(() => rename && items
    ? items.reduce((n, row) => n + Number(renamedKey(row.key, from, to) !== row.key), 0) : 0,
    [items, from, to, rename])
  const rows = useMemo(() => keyword ? items?.filter(row => row.key.toLowerCase().includes(keyword)) : items,
    [items, keyword])
  const statusSort = sort === 'state' ? status : undefined
  const visible = useMemo(() => sortBulkRows(rows ?? [], sort, asc, statusSort), [rows, sort, asc, statusSort])
  return { ...status, ...summary, visible, renameChangeCount, scrollRef, keyword }
}
