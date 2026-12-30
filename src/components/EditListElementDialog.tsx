import { useMemberDraft, useMemberSubmit } from '@/hooks/useMemberDraft'
import { tipProps } from '@/components/tip'
import { DialogIcon } from '@/components/DialogIcon'
import { DialogShell } from '@/components/DialogShell'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { formatBytes } from '@/utils/format'

export interface EditListElementDialogProps {
  /** edit 修改已有元素；insert 在指定位置插入新元素 */
  mode?: 'edit' | 'insert'
  keyName: string
  /** 元素下标（从 0 起）；insert 模式下为插入基准位置 */
  index: number
  /** 列表总长度，用于显示位置信息 */
  total: number
  initialValue?: string
  pivot?: string
  /** insert 模式：插在基准位置之前还是之后 */
  position?: 'before' | 'after'
  /** insert 模式：是否追加到末尾 */
  appending?: boolean
  /** 键类型：用于预览条徽标（list / set 等） */
  keyType?: string
  /**
   * 是否显示位置信息（`#N / 总数`、`插入后共 N 项`）。
   * 无序集合应关闭：位置随时可能变化，展示出来反而制造困惑；
   * 关闭时文案称「成员」而不是「第 N 项」。
   */
  showPosition?: boolean
  onConfirm: (value: string) => void | Promise<void>
  onCancel: () => void
}

/**
 * list 元素的「修改」与「插入」共用弹窗。
 *
 * 两者形态一致（key 预览条 + 多行内容 + 底部状态栏），差别只在于：
 * - edit：内容有原值，状态栏额外展示改动量（增/减），无改动时禁用保存；
 * - insert：新增内容，没有对比基准，因此只统计新内容本身。
 * 用 mode 区分而非拆成两个组件 —— 否则 key 预览与统计逻辑要重复一遍。
 */
export function EditListElementDialog({
  mode = 'edit',
  keyName,
  index,
  total,
  initialValue = '',
  pivot,
  position = 'after',
  appending = false,
  keyType = 'list',
  showPosition = true,
  onConfirm,
  onCancel,
}: EditListElementDialogProps) {
  const { t } = useI18n()
  const [draft, setDraft, cancel] = useMemberDraft(keyName, keyType === 'set'
    ? { type: 'set', mode, value: initialValue }
    : { type: 'list', mode, index, position, pivot, value: initialValue }, initialValue, onCancel)

  /** 状态栏统计：字符数、行数、字节数、是否修改 */
  const bytes = new Blob([draft]).size
  const lines = draft ? draft.split('\n').length : 0
  const originalBytes = new Blob([initialValue]).size
  const stats = {
    chars: draft.length,
    lines,
    bytes,
    /** 与原始值是否不同 —— 用于禁用"无改动"的提交（仅 edit 模式有意义） */
    changed: draft !== initialValue,
    originalBytes,
  }

  /** 字节数增减：用带符号形式直观表达"改了多大"（仅 edit 模式展示） */
  const bytesDelta = stats.bytes - stats.originalBytes

  /** 弹窗标题：无序集合用「成员」而非「第 N 项」 */
  const title =
    mode === 'edit'
      ? showPosition
        ? t('editListElementDialog.editItemIndex', { index: index + 1 })
        : t('common.editMember')
      : !showPosition
        ? t('common.addMember')
        : appending
          ? t('editListElementDialog.appendItem')
          : position === 'before'
            ? t('editListElementDialog.insertBeforeItemIndex', { index: index + 1 })
            : t('editListElementDialog.insertAfterItemIndex', { index: index + 1 })

  /** 副标题：说明这次操作的影响（无序集合无可预期的数量位置，仅在有序时展示） */
  const subtitle =
    mode === 'edit' || !showPosition
      ? ''
      : appending
        ? t('editListElementDialog.appendedItemIndex', { index: total + 1 })
        : t('editListElementDialog.countItemsAfterInsertion', { count: total + 1 })

  /** 尝试格式化为 JSON，便于用户确认自己写的是合法结构 */
  const jsonHint = (() => {
    const text = draft.trim()
    if (!text || (!text.startsWith('{') && !text.startsWith('['))) return null
    try {
      JSON.parse(text)
      return { text: t('editListElementDialog.validJson'), bad: false }
    } catch {
      return { text: t('editListElementDialog.invalidJson'), bad: true }
    }
  })()

  /**
   * 是否可提交。
   * edit 模式要求内容确有变化（否则"保存"等于空操作）；
   * Redis 的 List 与 Set 成员允许空字符串。
   */
  const { saving, submit, requestClose } = useMemberSubmit(() => onConfirm(draft), cancel)
  const canSubmit = mode === 'insert' || stats.changed

  return (
    <DialogShell
      icon={mode === 'edit' ? 'edit' : 'add'}
      title={title}
      description={subtitle || (mode === 'edit' ? t('editListElementDialog.changeAppliesImmediately') : t('editListElementDialog.insertAppliesImmediately'))}
      badge={<span className="dlg-badge mono">{keyType}</span>}
      className="edit-list-element-dialog"
      onClose={requestClose}
      footer={
        <>
          {/* 统计条：字符 / 行 / 字节（+ 改动量），放在页脚左侧充当副信息 */}
          <span className="stat mono">{t('common.countCharacters', { count: stats.chars })}</span>
          <span className="sep">·</span>
          <span className="stat mono">{t('editListElementDialog.countLines', { count: stats.lines })}</span>
          <span className="sep">·</span>
          <span className="stat mono">{formatBytes(stats.bytes)}</span>
          {/* 改动量仅在编辑模式展示：插入是新增内容，没有对比基准 */}
          {mode === 'edit' && stats.changed ? (
            <>
              <span className="sep">·</span>
              <span className={`stat mono delta ${bytesDelta > 0 ? 'up' : 'down'}`}>
                {bytesDelta > 0 ? '+' : ''}
                {formatBytes(Math.abs(bytesDelta))}
              </span>
            </>
          ) : null}
          <span className="spacer" />
          <Button type="button" variant="ghost" className="foot-btn foot-quiet" disabled={saving} onClick={requestClose}>
            <DialogIcon name="cancel" size={13} />
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            className="foot-btn foot-primary"
            disabled={saving || !canSubmit}
            onClick={() => void submit()}
          >
            <DialogIcon name="save" size={13} />
            {mode === 'edit' ? t('common.save') : t('editListElementDialog.insert')}
          </Button>
        </>
      }
    >
      {/* 目标键：徽标显示类型，完整键名等宽展示，便于核对 */}
      <div className="key-preview">
        <span className="type-badge">{keyType}</span>
        <span className="key-name mono ellipsis" {...tipProps(keyName)}>
          {keyName}
        </span>
        {showPosition ? (
          <span className="pos mono">
            {mode === 'edit'
              ? `#${index + 1} / ${total}`
              : t('editListElementDialog.insertionPointIndex', { index: index + 1 })}
          </span>
        ) : null}
      </div>

      <div className="field">
        <Textarea
          readOnly={saving}
          value={draft}
          onChange={(event) => !saving && setDraft(event.target.value)}
          className="mono dlg-content"
          autoGrow
          spellCheck={false}
          placeholder={
            !showPosition ? t('editListElementDialog.memberContent') : mode === 'edit' ? t('editListElementDialog.elementContentMultiple') : t('editListElementDialog.contentInsert')
          }
          autoFocus
        />
        {jsonHint ? <p className={`json-hint${jsonHint.bad ? ' bad' : ''}`}>{jsonHint.text}</p> : null}
      </div>
    </DialogShell>
  )
}

export default EditListElementDialog
