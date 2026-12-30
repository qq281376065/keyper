import type { KeyValue } from '@shared/types'

// 每个 Redis 工作区的后台书签预算。仅估算载荷，不能等同于 V8 堆占用。
const MAX_CACHED = 32
const MAX_LARGE = 5
const MAX_WEIGHT = 16 * 1024 * 1024
const LARGE = 512 * 1024
const weights = new WeakMap<KeyValue, number>()

function weightOf(snapshot: KeyValue): number {
  const cached = weights.get(snapshot)
  if (cached !== undefined) return cached
  const data = snapshot.value
  let weight = 0
  if (typeof data === 'string') weight = data.length * 2
  else if (Array.isArray(data)) {
    for (const row of data) {
      weight += 128 + 2 * (typeof row === 'string' ? row.length : row.member?.length ?? 0)
      if (weight > MAX_WEIGHT) break
    }
  } else if (data) {
    for (const key of Object.keys(data)) {
      weight += 128 + 2 * (key.length + (data[key]?.length ?? 0))
      if (weight > MAX_WEIGHT) break
    }
  }
  weights.set(snapshot, weight)
  return weight
}

/** Map 插入顺序表示最近一次成功读取的顺序。只回收干净的后台内容，保留书签。 */
export function cacheValue(
  previous: Map<string, KeyValue>, value: KeyValue, keep: (key: string) => boolean,
): Map<string, KeyValue> {
  const next = new Map(previous)
  next.delete(value.key)
  next.set(value.key, value)
  let count = 0, large = 0, budget = MAX_WEIGHT
  for (const [key, item] of [...next].reverse()) {
    if (key === value.key || keep(key)) continue
    const weight = weightOf(item)
    if (count >= MAX_CACHED || budget < weight || (weight >= LARGE && large >= MAX_LARGE)) {
      next.delete(key)
      continue
    }
    count++
    if (weight >= LARGE) large++
    budget -= weight
  }
  return next
}
