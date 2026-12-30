import { useLayoutEffect, useRef, useState } from 'react'
import { useRedis } from '@/store/useRedis'
import { confirmDiscard, readDraft, writeDraft, type MemberForm } from '@/store/valueDrafts'

/** 表单只在用户改动后进入内存草稿，重连后仍使用首次打开时的成员与旧值校验。 */
export function useMemberDraft<T>(key: string, form: MemberForm, initial: T, close: () => void) {
  const { state, askConfirm } = useRedis()
  const target = useRef({ id: state.activeId ?? '', db: state.activeDb, key }).current
  const [base] = useState(() => ({ form, initial: JSON.stringify(initial) }))
  const [fields, setFields] = useState<T>(() => {
    const restored = readDraft(target)
    return restored?.form?.type === form.type ? JSON.parse(restored.text) as T : initial
  })
  useLayoutEffect(() => {
    if (!target.id) return
    writeDraft(target, { ...base, original: '', text: JSON.stringify(fields) })
  }, [target, base, fields])

  async function cancel() {
    const pending = confirmDiscard(askConfirm, { ids: [target.id], db: target.db, keys: [key] })
    if (!pending || await pending) close()
  }
  return [fields, setFields, cancel] as const
}

/** 按钮与快捷键共用同步锁，避免 React 重绘前重复发送写请求。 */
export function useMemberSubmit(action: () => void | Promise<void>, cancel: () => Promise<void>) {
  const locked = useRef(false)
  const [saving, setSaving] = useState(false)
  async function submit() {
    if (locked.current) return
    locked.current = true
    setSaving(true)
    try {
      const pending = action()
      if (pending) await pending
    } finally {
      locked.current = false
      setSaving(false)
    }
  }
  function requestClose() {
    if (!locked.current) void cancel()
  }
  return { saving, submit, requestClose }
}
