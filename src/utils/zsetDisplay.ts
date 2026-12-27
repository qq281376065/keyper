import type { KeyValue } from '@shared/types'
import { utf8Bytes } from './format'
import { unixMillis } from './timestamp'
import { zsetEntriesOf } from './valueTransfer'

/** 同一轮统计里确定比例尺。只有完整、非负且可比较的集合才画分数条。 */
export function zsetDisplayStats(value: KeyValue | null | undefined) {
  const items = zsetEntriesOf(value)
  const total = value?.length ?? items.length
  let comparable = value?.nextCursor == null && !value?.truncated && items.length === total && total > 1
  let bytes = 0
  let max = Number.NEGATIVE_INFINITY
  let min = Number.POSITIVE_INFINITY
  for (const item of items) {
    bytes += utf8Bytes(item.member)
    const score = Number(item.score)
    if (comparable && (
      item.memberMissing || item.memberLossy || !item.score.trim() ||
      !Number.isFinite(score) || score < 0 || unixMillis(item.score) !== null
    )) comparable = false
    if (!Number.isNaN(score)) {
      if (score > max) max = score
      if (score < min) min = score
    }
  }
  return {
    total, loaded: items.length, bytes,
    max: items.length ? max : 0,
    min: items.length ? min : 0,
    scaleMax: comparable && max > min ? max : null,
  }
}
