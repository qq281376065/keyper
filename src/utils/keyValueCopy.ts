import { api } from '@/api'
import { t } from '@/i18n'
import { copyText } from '@/utils/clipboard'
import { utf8Bytes } from '@/utils/format'
import { valueAsText } from '@/utils/valueText'
import type { KeyValue, ZsetOrder } from '@shared/types'
import {
  checkFullExportable,
  countValueRecords,
  evaluateWholeValue,
  toWholeReadResult,
  type TransferReason,
  type WholeReadResult,
} from '@/utils/valueTransfer'

function partialReasonText(reason: TransferReason | undefined): string {
  if (reason === 'limit') return t('valueTransfer.reasonLimit')
  if (reason === 'truncated') return t('valueTransfer.reasonTruncated')
  if (reason === 'incomplete-cursor') return t('valueTransfer.reasonIncompleteCursor')
  if (reason === 'count-mismatch') return t('valueTransfer.reasonCountMismatch')
  return t('valueTransfer.reasonLoadedScope')
}

/**
 * 键列表 / 收藏夹的「复制键值」入口：按当前键名直接补读完整值。
 *
 * 与值区的 store.readWholeValue 同一套完整性判定：超过单次读取上限时明确失败，
 * 补读失败或类型变化不退回第一页冒充完整。
 */
export async function readWholeKeyValue(
  id: string,
  key: string,
  db?: number,
): Promise<WholeReadResult> {
  const firstRes = await api.redis.value(id, key, undefined, db)
  if (!firstRes.ok) return { status: 'failed', error: firstRes.error }
  const first = firstRes.data
  if (first.key !== key) return { status: 'failed', error: 'type-changed' }
  const loaded = countValueRecords(first)
  const total = first.length ?? loaded

  if (!checkFullExportable(first).allowed) return { status: 'failed', error: 'limit' }

  if (first.type === 'string') {
    if (!first.truncated && first.nextCursor == null) {
      return { status: 'complete', value: first, count: loaded, total: loaded }
    }
    const res = await api.redis.value(id, key, { whole: true }, db)
    if (!res.ok) return { status: 'failed', error: res.error }
    const data = res.data
    if (data.key !== key || data.type !== first.type) {
      return { status: 'failed', error: 'type-changed' }
    }
    if (data.truncated) {
      return { status: 'partial', value: data, count: loaded, total, reason: 'truncated' }
    }
    return { status: 'complete', value: data, count: loaded, total: loaded }
  }

  if (first.nextCursor == null && (first.length == null || first.length === loaded)) {
    return toWholeReadResult(
      first,
      evaluateWholeValue(
        { key, type: first.type, knownTotal: first.length, loadedCount: loaded },
        first,
      ),
    )
  }

  const order: ZsetOrder | undefined =
    first.type === 'zset' ? (first.order ?? 'desc') : undefined
  const res = await api.redis.value(
    id,
    key,
    { limit: Math.max(total, loaded, 1), ...(order ? { order } : {}) },
    db,
  )
  if (!res.ok) return { status: 'failed', error: res.error }
  const data: KeyValue = res.data
  if (data.key !== key || data.type !== first.type) {
    return { status: 'failed', error: 'type-changed' }
  }
  return toWholeReadResult(
    data,
    evaluateWholeValue(
      { key, type: first.type, knownTotal: first.length, loadedCount: loaded },
      data,
    ),
  )
}

/** 键列表 / 收藏夹复制键值：统一完整 / 部分 / 失败 / 取消口径 */
export async function copyWholeKeyValue(
  id: string,
  key: string,
  db: number | undefined,
  notify: (kind: 'ok' | 'err', text: string) => void,
): Promise<void> {
  const result = await readWholeKeyValue(id, key, db)
  if (result.status === 'failed') {
    const text =
      result.error === 'limit'
        ? t('valueTransfer.fullExportDisabled')
        : result.error === 'type-changed'
          ? t('valueTransfer.typeChanged')
          : t('keyBrowser.failedLoadKeyValue', { error: result.error })
    notify('err', text)
    return
  }
  if (result.status === 'cancelled') return
  const text = valueAsText(result.value.value, result.value.type)
  if (!text) {
    notify('err', t('keyBrowser.keyNothingCopy'))
    return
  }
  const done = await copyText(text)
  if (!done) {
    notify('err', t('common.copyFailedCheckClipboardPermissions'))
    return
  }
  const isString = result.value.type === 'string'
  const byteLength = isString ? utf8Bytes(text) : text.length
  if (result.status === 'partial') {
    if (isString) {
      notify(
        'ok',
        t('valueTransfer.copiedStringPartial', {
          loaded: byteLength,
          total: result.value.length ?? byteLength,
        }),
      )
    } else {
      notify(
        'ok',
        t('valueTransfer.copiedPartial', {
          count: result.count,
          total: result.total,
          reason: partialReasonText(result.reason),
        }),
      )
    }
    return
  }
  notify(
    'ok',
    isString
      ? t('valueTransfer.copiedStringComplete', { bytes: byteLength })
      : t('valueTransfer.copiedAll', { count: result.count }),
  )
}