import { captureDraft } from '@/store/valueDrafts'
import { useMemo, useState } from 'react'
import { utf8Bytes } from '@/utils/format'
import { api } from '@/api'
import { t } from '@/i18n'
import { useRedis } from '@/store/useRedis'
import { copyText } from '@/utils/clipboard'
import type { ValueEditorContext } from './shared'
import {
  handleTransferAbort,
  resolveTransferValue,
  transferCopyText,
  transferExportText,
} from './transfer'
import { checkFullExportable, exportFileName, type TransferScope } from '@/utils/valueTransfer'

/**
 * set 值编辑器：
 * 行右键菜单、成员编辑/新增/删除、复制（SADD 命令/JSON）与导出。
 * 行视图 lineView 在公共侧（list/set/zset/stream 共用）。
 */
export function useSetEditor(
  ctx: ValueEditorContext,
  deps: { setSelectedListIndex: (value: number | null) => void },
) {
  const { getValue } = ctx
  const { setSelectedListIndex } = deps
  const { state, notify, askConfirm, dropElementLocally, insertElementLocally, readWholeValue } = useRedis()

  /** set 行右键菜单 / 编辑弹窗的目标（按成员内容定位 —— set 无序，下标无操作意义） */
  const [setMenu, setSetMenu] = useState<{
    row: { index: number; text: string }
    top: number
    left: number
  } | null>(null)
  const [editingSetMember, setEditingSetMember] = useState<{ member: string; value: string } | null>(null)
  /** 新增成员弹窗 */
  const [addingMember, setAddingMember] = useState(false)

  const SET_MENU_WIDTH = 200
  const SET_MENU_HEIGHT = 210

  async function copySetMember(row: { index: number; text: string }): Promise<void> {
    const done = await copyText(row.text)
    notify(
      done ? 'ok' : 'err',
      done ? t('valueEditorSet.copiedMember', { member: row.text }) : t('common.copyFailedCheckClipboardPermissions'),
    )
  }

  async function copySetAsCommand(row: { index: number; text: string }): Promise<void> {
    const key = getValue()?.key ?? ''
    const done = await copyText(`SADD ${key} "${row.text}"`)
    notify(done ? 'ok' : 'err', done ? t('valueEditorSet.copiedSaddCommand') : t('common.copyFailedCheckClipboardPermissions'))
  }

  async function copySetAsJson(row: { index: number; text: string }): Promise<void> {
    const done = await copyText(JSON.stringify(row.text, null, 2))
    notify(done ? 'ok' : 'err', done ? t('valueEditorList.copiedJson') : t('common.copyFailedCheckClipboardPermissions'))
  }

  function openSetMenu(event: React.MouseEvent, row: { index: number; text: string }): void {
    setSelectedListIndex(row.index)
    const left =
      event.clientX + SET_MENU_WIDTH > window.innerWidth
        ? Math.max(4, event.clientX - SET_MENU_WIDTH)
        : event.clientX
    const top =
      event.clientY + SET_MENU_HEIGHT > window.innerHeight
        ? Math.max(4, window.innerHeight - SET_MENU_HEIGHT - 4)
        : event.clientY
    setSetMenu({ row, top, left })
  }

  function closeSetMenu(): void {
    setSetMenu(null)
  }

  /** 与 list 同理：先快照 row 再关菜单，避免置空后求值抛错 */
  function runSetMenuAction(action: (row: { index: number; text: string }) => void): void {
    const row = setMenu?.row
    if (!row) return
    closeSetMenu()
    action(row)
  }

  function openSetEditor(row: { index: number; text: string }): void {
    setEditingSetMember({ member: row.text, value: row.text })
  }

  function itemsOf(current: ReturnType<typeof getValue>): string[] {
    return current && current.type === 'set' && Array.isArray(current.value)
      ? (current.value as string[])
      : []
  }

  /** 全部成员按行拼接 —— 复制与导出共用 */
  function setAsText(items: string[]): string {
    return items.join('\n')
  }

  /** set 统计信息 */
  /*
   * 字节统计用 useMemo 收敛。
   *
   * 原实现对每个元素 new Blob() 算字节数，且**每次渲染都重算** ——
   * 1000 个元素就是 1000 次 Blob 分配，与值是否变化无关。
   * setBytes / setLongest 只依赖元素数组本身。
   */
  const setItems =
    getValue()?.type === 'set' && Array.isArray(getValue()?.value)
      ? (getValue()!.value as string[])
      : []
  /*
   * 字节统计用 useMemo 收敛：原实现对每个元素 new Blob() 且每次渲染重算，
   * 1000 个成员就是 1000 次 Blob 分配，与值是否变化无关。
   */
  const { bytes: setBytes, longest: setLongest } = useMemo(() => {
    let bytes = 0
    let longest = -1
    let longestSize = -1
    setItems.forEach((item, index) => {
      const size = utf8Bytes(item)
      bytes += size
      if (size > longestSize) {
        longestSize = size
        longest = index + 1
      }
    })
    return { bytes, longest }
  }, [setItems])
  const setStats = {
    total: getValue()?.length ?? setItems.length,
    loaded: setItems.length,
    bytes: setBytes,
    longest: setLongest > 0 ? `#${setLongest}` : '-',
  }

  async function copySet(scope: TransferScope): Promise<void> {
    const { outcome, value: result } = await resolveTransferValue(scope, getValue, readWholeValue)
    if (handleTransferAbort(notify, outcome)) return
    if (outcome.status !== 'complete' && outcome.status !== 'partial') return
    const items = itemsOf(result)
    if (!items.length) {
      notify('err', t('valueEditorSet.setNoMembers'))
      return
    }
    const done = await copyText(setAsText(items))
    notify(
      done ? 'ok' : 'err',
      done ? transferCopyText(outcome) : t('common.copyFailedCheckClipboardPermissions'),
    )
  }

  async function exportSet(scope: TransferScope): Promise<void> {
    const current = getValue()
    const key = current?.key ?? 'set'
    if (scope === 'all' && !checkFullExportable(current).allowed) {
      notify('err', t('valueTransfer.fullExportDisabled'))
      return
    }
    const { outcome, value: result } = await resolveTransferValue(scope, getValue, readWholeValue)
    if (handleTransferAbort(notify, outcome)) return
    if (outcome.status !== 'complete' && outcome.status !== 'partial') return
    const items = itemsOf(result)
    if (!items.length) {
      notify('err', t('valueEditorSet.setNoMembers'))
      return
    }
    const res = await api.file.saveText({
      suggestedName: exportFileName(key, outcome),
      content: setAsText(items),
    })
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.saved) {
      notify('ok', t('common.exportCancelled'))
      return
    }
    notify('ok', transferExportText(outcome, res.data.path ?? t('common.localFile')))
  }

  /** 修改成员：set 成员本身即标识，改内容等价于删除旧成员 + 添加新成员 */
  async function handleSetMemberConfirm(next: string): Promise<void> {
    const target = editingSetMember
    const id = state.activeId
    const key = getValue()?.key
    if (!target || !id || !key) return

    const db = state.activeDb
    const finish = captureDraft({ id, db, key })
    const res = await api.redis.setSetMember(id, key, target.member, next)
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
    setEditingSetMember(null)

    // 本地更新：先移除旧成员，若新成员尚不存在则补上
    const existed = new Set((getValue()?.value as string[]) ?? []).has(next)
    dropElementLocally((item) => item === target.member)
    if (!existed) insertElementLocally(next)
  }

  /** 删除成员 */
  async function removeSetMember(member: string): Promise<void> {
    const id = state.activeId
    const key = getValue()?.key
    if (!id || !key) return

    const current = getValue()
    const total = current?.length ?? (Array.isArray(current?.value) ? current.value.length : 0)
    const wasLast = total === 1

    await askConfirm({
      scene: 'delete',
      force: false,
      target: { connectionId: id, db: state.activeDb },
      title: t('common.deleteMember'),
      message: t('valueEditorSet.membersRemovedSet'),
      details: [
        { label: t('common.keyName'), copyable: true, value: key, mono: true },
        { label: t('valueEditorSet.member'), value: member || t('valueEditorZset.emptyMemberLabel'), member, mono: true, tone: 'danger' },
        { label: t('valueEditorSet.members'), change: [total, Math.max(total - 1, 0)], value: `${total} → ${Math.max(0, total - 1)}`, mono: true },
      ],
      warning: wasLast
        ? t('valueEditorSet.lastMemberSetDeletingAlso')
        : t('common.cannotUndone'),
      confirmText: t('common.delete'),
      danger: true,
    }, async () => {
      const res = await api.redis.delSetMember(id, key, member)
      if (!res.ok) {
        notify('err', res.error)
        return
      }
      if (!res.data.ok) {
        notify('err', res.data.message ?? t('common.deleteFailed'))
        return
      }
      notify('ok', res.data.message ?? t('common.deleted'))
      dropElementLocally((item) => item === member)
      if (wasLast) state.selectedValue = null
    })
  }

  async function handleAddMemberConfirm(next: string): Promise<void> {
    const id = state.activeId
    const key = getValue()?.key
    if (!id || !key) return

    const existed = new Set((getValue()?.value as string[]) ?? []).has(next)
    const db = state.activeDb
    const finish = captureDraft({ id, db, key })
    const res = await api.redis.addSetMember(id, key, next)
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
    setAddingMember(false)

    // 本地更新（SADD 幂等，已存在则不再插入）
    if (!existed) insertElementLocally(next)
  }

  return {
    setMenu,
    editingSetMember,
    setEditingSetMember,
    copySetMember,
    copySetAsCommand,
    copySetAsJson,
    openSetMenu,
    closeSetMenu,
    runSetMenuAction,
    openSetEditor,
    setAsText,
    copySet,
    exportSet,
    handleSetMemberConfirm,
    removeSetMember,
    addingMember,
    setAddingMember,
    handleAddMemberConfirm,
    setStats,
  }
}
