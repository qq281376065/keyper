import { t } from '@/i18n'
import type { KeyValue } from '@shared/types'
import {
  evaluateLoadedValue,
  type TransferOutcome,
  type TransferScope,
  type WholeReadResult,
} from '@/utils/valueTransfer'

/** 复制 / 导出底层统一解析结果：完整、部分、失败、取消四条路径在这里收口 */
export interface ResolvedTransfer {
  outcome: TransferOutcome
  value: KeyValue | null
}

export async function resolveTransferValue(
  scope: TransferScope,
  getValue: () => KeyValue | null,
  readWholeValue: (expectedKey?: string) => Promise<WholeReadResult>,
): Promise<ResolvedTransfer> {
  const current = getValue()
  if (!current) return { outcome: { status: 'failed', error: 'empty' }, value: null }
  if (scope === 'loaded') {
    return { outcome: evaluateLoadedValue(current), value: current }
  }

  const result = await readWholeValue(current.key)
  if (result.status === 'complete') {
    return {
      outcome: { status: 'complete', count: result.count, total: result.total },
      value: result.value,
    }
  }
  if (result.status === 'partial') {
    return {
      outcome: {
        status: 'partial',
        count: result.count,
        total: result.total,
        reason: result.reason,
      },
      value: result.value,
    }
  }
  if (result.status === 'cancelled') {
    return { outcome: { status: 'cancelled', reason: 'stale' }, value: null }
  }
  return { outcome: { status: 'failed', error: result.error }, value: null }
}

/** 把底层错误码翻译成用户可读文案 */
export function transferErrorText(error: string | undefined): string {
  if (error === 'limit') return t('valueTransfer.fullExportDisabled')
  if (error === 'type-changed') return t('valueTransfer.typeChanged')
  if (error === 'empty') return t('valueTransfer.noContent')
  return error || t('valueTransfer.failed')
}

export function partialReasonText(reason: string | undefined): string {
  if (reason === 'limit') return t('valueTransfer.reasonLimit')
  if (reason === 'truncated') return t('valueTransfer.reasonTruncated')
  if (reason === 'incomplete-cursor') return t('valueTransfer.reasonIncompleteCursor')
  if (reason === 'count-mismatch') return t('valueTransfer.reasonCountMismatch')
  return t('valueTransfer.reasonLoadedScope')
}

/** 取消 / 失败统一提示；返回 true 表示流程应中止 */
export function handleTransferAbort(
  notify: (kind: 'ok' | 'err', text: string) => void,
  outcome: TransferOutcome,
): boolean {
  if (outcome.status === 'cancelled') {
    notify('ok', t('valueTransfer.cancelledStale'))
    return true
  }
  if (outcome.status === 'failed') {
    notify('err', transferErrorText(outcome.error))
    return true
  }
  return false
}

export function transferCopyText(
  outcome: Extract<TransferOutcome, { status: 'complete' | 'partial' }>,
): string {
  if (outcome.status === 'partial') {
    return t('valueTransfer.copiedPartial', {
      count: outcome.count,
      total: outcome.total ?? '?',
      reason: partialReasonText(outcome.reason),
    })
  }
  return t('valueTransfer.copiedAll', { count: outcome.count })
}

export function transferExportText(
  outcome: Extract<TransferOutcome, { status: 'complete' | 'partial' }>,
  path: string,
): string {
  if (outcome.status === 'partial') {
    return t('valueTransfer.exportedPartial', {
      count: outcome.count,
      total: outcome.total ?? '?',
      reason: partialReasonText(outcome.reason),
      path,
    })
  }
  return t('valueTransfer.exportedComplete', { count: outcome.count, path })
}