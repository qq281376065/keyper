import { captureDraft } from '@/store/valueDrafts'
import { useState } from 'react'
import { zsetDisplayStats } from '@/utils/zsetDisplay'
import { api } from '@/api'
import { t } from '@/i18n'
import { useRedis } from '@/store/useRedis'
import { copyText } from '@/utils/clipboard'
import type { ZsetEntry } from '@shared/types'
import { checkFullExportable, exportFileName, formatZsetEntriesText, zsetEntriesOf, zsetEntryAsCommand } from '@/utils/valueTransfer'
import type { LineViewRow, ValueEditorContext } from './shared'
import { partialReasonText, resolveTransferValue, transferErrorText } from './transfer'
import type { TransferScope } from '@/utils/valueTransfer'

/**
 * zset 值编辑器：
 * 行右键菜单、成员编辑/新增/删除、复制（ZADD 命令/成员/score）与导出。
 * 所有写操作使用原始 member / score 字符串，只有展示与导出时才组装文本。
 */
export function useZsetEditor(
  ctx: ValueEditorContext,
  deps: { setSelectedListIndex: (value: number | null) => void },
) {
  const { getValue } = ctx
  const { setSelectedListIndex } = deps
  const { state, notify, askConfirm, dropElementLocally, refreshSelected, readWholeValue } = useRedis()

  /**
   * zset 成员定位一律用「member 名」而非下标。
   * 原因：zset 会随 score 变化重排，下标随时可能改变；
   * member 是成员在集合中的唯一标识，稳定可靠。
   */
  const [zsetMenu, setZsetMenu] = useState<{
    row: LineViewRow
    top: number
    left: number
  } | null>(null)
  /** 编辑成员：携带 member、score 两项 */
  const [editingZset, setEditingZset] = useState<{ member: string; score: string } | null>(null)
  const [addingZset, setAddingZset] = useState(false)

  const ZSET_MENU_WIDTH = 200
  const ZSET_MENU_HEIGHT = 210

  function rowIsReadOnly(row: LineViewRow): boolean {
    return row.memberLossy === true || row.memberMissing === true
  }

  function displayMember(member: string, missing = false): string {
    if (missing) return t('valueEditorZset.missingMemberLabel')
    if (member === '') return t('valueEditorZset.emptyMemberLabel')
    return member
  }

  /** zset 行的成员名（原样保留空白与空字符串） */
  function zsetMemberOf(row: Pick<LineViewRow, 'left' | 'zsetEntry'>): string {
    return row.zsetEntry?.member ?? row.left ?? ''
  }

  function rejectReadOnly(row: LineViewRow): boolean {
    if (!rowIsReadOnly(row)) return false
    notify(
      'err',
      row.memberMissing
        ? t('valueEditorZset.missingMemberReadonly')
        : t('valueEditorZset.lossyMemberReadonly'),
    )
    return true
  }

  async function copyZsetMember(row: LineViewRow): Promise<void> {
    if (rejectReadOnly(row)) return
    const member = zsetMemberOf(row)
    const done = await copyText(member)
    notify(
      done ? 'ok' : 'err',
      done
        ? t('valueEditorSet.copiedMember', { member: member === '' ? t('valueEditorZset.emptyMemberLabel') : member })
        : t('common.copyFailedCheckClipboardPermissions'),
    )
  }

  async function copyZsetScore(row: LineViewRow): Promise<void> {
    const done = await copyText(row.text)
    notify(
      done ? 'ok' : 'err',
      done ? t('valueEditorZset.copiedScore', { score: row.text }) : t('common.copyFailedCheckClipboardPermissions'),
    )
  }

  /** 复制为 ZADD 命令：键名与成员按 redis-cli 规则转义，排障时可直接粘贴复现 */
  async function copyZsetAsCommand(row: LineViewRow): Promise<void> {
    if (rejectReadOnly(row)) return
    const key = getValue()?.key ?? ''
    const member = zsetMemberOf(row)
    const done = await copyText(zsetEntryAsCommand(key, { member, score: row.text }))
    notify(done ? 'ok' : 'err', done ? t('valueEditorZset.copiedZaddCommand') : t('common.copyFailedCheckClipboardPermissions'))
  }

  function openZsetMenu(event: React.MouseEvent, row: LineViewRow): void {
    setSelectedListIndex(row.index)
    const left =
      event.clientX + ZSET_MENU_WIDTH > window.innerWidth
        ? Math.max(4, event.clientX - ZSET_MENU_WIDTH)
        : event.clientX
    const top =
      event.clientY + ZSET_MENU_HEIGHT > window.innerHeight
        ? Math.max(4, window.innerHeight - ZSET_MENU_HEIGHT - 4)
        : event.clientY
    setZsetMenu({ row, top, left })
  }

  function closeZsetMenu(): void {
    setZsetMenu(null)
  }

  /** 与 hash / list 同理：先快照 row 再关菜单 */
  function runZsetMenuAction(action: (row: LineViewRow) => void): void {
    const row = zsetMenu?.row
    if (!row) return
    closeZsetMenu()
    action(row)
  }

  function openZsetEditor(row: LineViewRow): void {
    if (rejectReadOnly(row)) return
    setEditingZset({ member: zsetMemberOf(row), score: row.text })
  }

  /**
   * 保存 zset 成员。
   * member 与 score 都可能变化，因此不能像 set 那样"先删后插"——
   * 服务端在同一条脚本中校验原分数、目标冲突并写入。
   */
  async function handleZsetConfirm(nextMember: string, nextScore: string): Promise<void> {
    const target = editingZset
    const id = state.activeId
    const key = getValue()?.key
    if (!target || !id || !key) return

    const scoreText = nextScore.trim()
    const scoreValid = scoreText !== '' && Number.isFinite(Number(scoreText))
    if (!scoreValid) {
      notify('err', t('common.scoreNumber'))
      return
    }

    // member 原样提交：允许空字符串、首尾空白、引号、换行
    const db = state.activeDb
    const finish = captureDraft({ id, db, key })
    const res = await api.redis.setZsetMember(id, key, target.member, nextMember, scoreText, target.score)
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.ok) {
      notify('err', res.data.message ?? t('common.updateFailed'))
      return
    }
    notify('ok', res.data.message ?? t('common.modified'))
    if (!finish() || state.activeId !== id || state.activeDb !== db || state.selectedKey !== key) return
    setEditingZset(null)
    // zset 会因 score 变化重排，本地难以推断新顺序，回读一次（静默，不闪骨架屏）
    await refreshSelected({ silent: true })
  }

  async function removeZsetMember(row: LineViewRow): Promise<void> {
    if (rejectReadOnly(row)) return
    const id = state.activeId
    const key = getValue()?.key
    if (!id || !key) return

    const current = getValue()
    const entries = zsetEntriesOf(current)
    const member = zsetMemberOf(row)
    const entry = entries.find((item) => item.member === member)
    if (entry?.memberLossy || entry?.memberMissing) {
      notify('err', t('valueEditorZset.lossyMemberReadonly'))
      return
    }
    // 删除确认的总量使用集合服务端总数，而不是当前已加载条数
    const total = current?.length ?? entries.length
    const score = entry?.score ?? row.text

    await askConfirm({
      scene: 'delete',
      force: false,
      target: { connectionId: id, db: state.activeDb },
      title: t('common.deleteMember'),
      message: t('valueEditorZset.membersRemovedSortedSet'),
      details: [
        { label: t('common.keyName'), copyable: true, value: key, mono: true },
        { label: t('valueEditorSet.member'), value: displayMember(member, row.memberMissing), member, mono: true, tone: 'danger' },
        ...(score ? [{ label: 'score', timestamp: true, value: score, mono: true }] : []),
        { label: t('valueEditorSet.members'), change: [total, Math.max(total - 1, 0)], value: `${total} → ${Math.max(total - 1, 0)}`, mono: true },
      ],
      warning:
        total <= 1
          ? t('valueEditorSet.lastMemberSetDeletingAlso')
          : t('common.cannotUndone'),
      confirmText: t('common.delete'),
      danger: true,
    }, async () => {
      const res = await api.redis.delZsetMember(id, key, member)
      if (!res.ok) {
        notify('err', res.error)
        return
      }
      if (!res.data.ok) {
        notify('err', res.data.message ?? t('common.deleteFailed'))
        return
      }
      notify('ok', res.data.message ?? t('common.deleted'))
      dropElementLocally((item) => typeof item === 'object' && item !== null && (item as ZsetEntry).member === member)
      if (total <= 1) state.selectedValue = null
    })
  }

  async function handleAddZsetConfirm(member: string, score: string): Promise<void> {
    const id = state.activeId
    const key = getValue()?.key
    if (!id || !key) return

    const scoreText = score.trim()
    if (scoreText === '' || !Number.isFinite(Number(scoreText))) {
      notify('err', t('common.scoreNumber'))
      return
    }

    // 空字符串也是合法成员；不 trim，原样提交
    const db = state.activeDb
    const finish = captureDraft({ id, db, key })
    const res = await api.redis.addZsetMember(id, key, member, scoreText)
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.ok) {
      notify('err', res.data.message ?? t('valueEditorSet.addFailed'))
      return
    }
    notify('ok', res.data.message ?? t('valueEditorSet.added'))
    if (!finish() || state.activeId !== id || state.activeDb !== db || state.selectedKey !== key) return
    setAddingZset(false)
    // score 决定排序位置，本地插入难以保证顺序正确，静默回读
    await refreshSelected({ silent: true })
  }

  /** zset 统计：成员数、总字节、最高 / 最低 score */
  const zsetStats = zsetDisplayStats(getValue())

  /** 全部成员按行拼接（仅展示 / 导出时组装文本） */
  function zsetAsText(items: ZsetEntry[]): string {
    return formatZsetEntriesText(items)
  }

  async function copyZset(scope: TransferScope): Promise<void> {
    const { outcome, value } = await resolveTransferValue(scope, getValue, readWholeValue)
    if (outcome.status === 'cancelled') {
      notify('ok', t('valueTransfer.cancelledStale'))
      return
    }
    if (outcome.status === 'failed') {
      notify('err', transferErrorText(outcome.error))
      return
    }
    const entries = zsetEntriesOf(value)
    if (!entries.length) {
      notify('err', t('valueEditorZset.zsetNoMembers'))
      return
    }
    const done = await copyText(zsetAsText(entries))
    if (!done) {
      notify('err', t('common.copyFailedCheckClipboardPermissions'))
      return
    }
    if (outcome.status === 'partial') {
      notify(
        'ok',
        t('valueTransfer.copiedPartial', {
          count: outcome.count,
          total: outcome.total ?? '?',
          reason: partialReasonText(outcome.reason),
        }),
      )
    } else {
      notify('ok', t('valueTransfer.copiedAll', { count: outcome.count }))
    }
  }

  async function exportZset(scope: TransferScope): Promise<void> {
    const current = getValue()
    const key = current?.key ?? 'zset'
    if (scope === 'all' && !checkFullExportable(current).allowed) {
      notify('err', t('valueTransfer.fullExportDisabled'))
      return
    }
    const { outcome, value } = await resolveTransferValue(scope, getValue, readWholeValue)
    if (outcome.status === 'cancelled') {
      notify('ok', t('valueTransfer.cancelledStale'))
      return
    }
    if (outcome.status === 'failed') {
      notify('err', transferErrorText(outcome.error))
      return
    }
    const entries = zsetEntriesOf(value)
    if (!entries.length) {
      notify('err', t('valueEditorZset.zsetNoMembers'))
      return
    }
    const res = await api.file.saveText({
      suggestedName: exportFileName(key, outcome),
      content: zsetAsText(entries),
    })
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.saved) {
      notify('ok', t('common.exportCancelled'))
      return
    }
    const path = res.data.path ?? t('common.localFile')
    if (outcome.status === 'partial') {
      notify(
        'ok',
        t('valueTransfer.exportedPartial', {
          count: outcome.count,
          total: outcome.total ?? '?',
          reason: partialReasonText(outcome.reason),
          path,
        }),
      )
    } else {
      notify('ok', t('valueTransfer.exportedComplete', { count: outcome.count, path }))
    }
  }

  return {
    zsetMenu,
    editingZset,
    setEditingZset,
    addingZset,
    setAddingZset,
    zsetMemberOf,
    displayMember,
    rowIsReadOnly,
    copyZsetMember,
    copyZsetScore,
    copyZsetAsCommand,
    openZsetMenu,
    closeZsetMenu,
    runZsetMenuAction,
    openZsetEditor,
    handleZsetConfirm,
    removeZsetMember,
    handleAddZsetConfirm,
    zsetStats,
    zsetAsText,
    copyZset,
    exportZset,
  }
}