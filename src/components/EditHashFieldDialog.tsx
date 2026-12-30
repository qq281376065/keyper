import { useMemberDraft, useMemberSubmit } from '@/hooks/useMemberDraft'
import { captureDraft } from '@/store/valueDrafts'
import { api } from '@/api'
import { DialogIcon } from '@/components/DialogIcon'
import { DialogShell } from '@/components/DialogShell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { useRedis } from '@/store/useRedis'

export interface EditHashFieldDialogProps {
  /** edit=编辑既有字段（默认）；add=新增字段 */
  mode?: 'edit' | 'add'
  keyName: string
  field?: string
  value?: string
  onClose: () => void
  /**
   * 保存成功。携带新字段名与新值，
   * 便于调用方直接本地更新，无需回读整个键。
   * renamedFrom 为 null = 新增字段（add 模式），否则 = 编辑/重命名。
   */
  onSaved: (payload: { field: string; value: string; renamedFrom: string | null }) => void
}

/**
 * 编辑 / 新增 hash 的单个字段：field 改名与 value 修改都支持。
 *
 * mode='add'（用户需求：hash 补新增字段入口）：field/value 初始为空，
 * 服务端原子检查字段冲突，禁止隐式覆盖。
 */
export function EditHashFieldDialog({
  mode = 'edit',
  keyName,
  field = '',
  value = '',
  onClose,
  onSaved,
}: EditHashFieldDialogProps) {
  const { t } = useI18n()
  const { state, notify } = useRedis()
  const [{ fieldDraft, valueDraft }, update, cancel] = useMemberDraft(
    keyName, { type: 'hash', mode, field, value }, { fieldDraft: field, valueDraft: value }, onClose,
  )
  const { saving, submit, requestClose } = useMemberSubmit(save, cancel)

  const isAdd = mode === 'add'
  const title = isAdd ? t('editHashFieldDialog.addField') : t('editHashFieldDialog.editField')
  const renamed = !isAdd && fieldDraft !== field
  const canSubmit = (!isAdd || fieldDraft.length > 0) && !saving

  async function save(): Promise<void> {
    const id = state.activeId
    if (!id || !canSubmit) return

    const db = state.activeDb
    const finish = captureDraft({ id, db, key: keyName })
    const stillCurrent = () => finish() && state.activeId === id && state.activeDb === db && state.selectedKey === keyName
    const name = fieldDraft
    if (isAdd) {
      /* 新增：只写不存在的字段 —— 直接以新 field 提交，renamedFrom 为 null表达新增语义 */
      const res = await api.redis.setHashField(id, keyName, name, valueDraft, undefined, null)
      if (!res.ok) {
        notify('err', res.error)
        return
      }
      if (!res.data.ok) {
        notify('err', res.data.message ?? t('common.saveFailed'))
        return
      }
      notify('ok', res.data.message ?? t('editHashFieldDialog.fieldAdded'))
      if (stillCurrent()) onSaved({ field: name, value: valueDraft, renamedFrom: null })
      return
    }

    const changed = name !== field || valueDraft !== value
    if (!changed) {
      onClose()
      return
    }

    const res = await api.redis.setHashField(
      id,
      keyName,
      field,
      valueDraft,
      name === field ? undefined : name,
      value,
    )
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.ok) {
      notify('err', res.data.message ?? t('common.saveFailed'))
      return
    }
    notify('ok', res.data.message ?? t('common.saved'))
    // 透出新字段名与新值：调用方据此本地更新表格，避免整表重读
    if (stillCurrent()) onSaved({ field: name, value: valueDraft, renamedFrom: field })
  }

  return (
    <DialogShell
      icon={isAdd ? 'add' : 'edit'}
      title={title}
      description={isAdd ? t('editHashFieldDialog.addFieldIfAlreadyExists') : t('editHashFieldDialog.editFieldNameValue')}
      badge={<span className="dlg-badge mono ellipsis">{keyName}</span>}
      className="edit-hash-field-dialog"
      onClose={requestClose}
      footer={
        <>
          <span className="foot-hint">{t('editHashFieldDialog.affectsOnlyFieldNotOther')}</span>
          <span className="spacer" />
          <Button type="button" variant="ghost" className="foot-btn foot-quiet" disabled={saving} onClick={requestClose}>
            <DialogIcon name="cancel" size={13} />
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            className="foot-btn foot-primary"
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            <DialogIcon name="save" size={13} />
            {saving ? t('common.saving') : isAdd ? t('editHashFieldDialog.add') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="field">
        <Label htmlFor="ehf-field" className="field-label">
          field
        </Label>
        <Input
          id="ehf-field"
          readOnly={saving}
          value={fieldDraft}
          onChange={(event) => !saving && update({ fieldDraft: event.target.value, valueDraft })}
          className="mono"
          placeholder={t('editHashFieldDialog.fieldName')}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onKeyUp={(event) => {
            if (event.key === 'Enter') void submit()
          }}
        />
      </div>

      <div className="field">
        <Label htmlFor="ehf-value" className="field-label">
          value
        </Label>
        <Textarea
          id="ehf-value"
          readOnly={saving}
          value={valueDraft}
          onChange={(event) => !saving && update({ fieldDraft, valueDraft: event.target.value })}
          className="mono dlg-content"
          autoGrow
          spellCheck={false}
          placeholder={t('editHashFieldDialog.fieldValueSpanMultipleLines')}
        />
      </div>

      {/* 覆盖 / 重命名的影响提示：属于"提交前必须知道"的风险，用 warning 色条 */}
      {isAdd ? (
        <div className="dlg-alert" role="status">
          <DialogIcon name="info" size={14} />
          <span>{t('editHashFieldDialog.ifFieldExistsValue')}</span>
        </div>
      ) : renamed ? (
        <div className="dlg-alert" role="status">
          <DialogIcon name="warning" size={14} />
          <span>
            {t('editHashFieldDialog.fieldNameChanged')}{' '}
            <code className="mono">{field}</code> {t('editHashFieldDialog.write')}{' '}
            <code className="mono">{fieldDraft}</code>
            {t('editHashFieldDialog.targetFieldOverwriteHint')}
          </span>
        </div>
      ) : null}
    </DialogShell>
  )
}

export default EditHashFieldDialog
