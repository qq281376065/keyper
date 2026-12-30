import { useSyncExternalStore } from 'react'
import { t } from '@/i18n'
import type { ConfirmRequest } from './session'

/** 仅保存在内存，原始值用于校验，视图文本用于判定是否真的修改。 */
export type MemberForm =
  | { type: 'list'; mode: 'insert' | 'edit'; index: number; position: 'before' | 'after'; value: string; pivot?: string }
  | { type: 'set'; mode: 'insert' | 'edit'; value: string }
  | { type: 'hash'; mode: 'add' | 'edit'; field: string; value: string }
  | { type: 'zset'; mode: 'add' | 'edit'; member: string; score: string }
  | { type: 'stream' }
export interface ValueDraft { original: string; initial: string; text: string; cas?: string; form?: MemberForm }
interface Target { id: string; db: number; key: string }
type Scope = { ids?: string[]; db?: number; keys?: string[] }
const drafts = new Map<string, Target & ValueDraft>()
const listeners = new Set<() => void>()
let revision = 0
function publish() {
  revision++
  for (const fn of listeners) fn()
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
const identity = ({ id, db, key }: Target) => JSON.stringify([id, db, key])

export function readDraft(target: Target) {
  return drafts.get(identity(target))
}

export function writeDraft(target: Target, draft: ValueDraft | null) {
  const name = identity(target)
  const wasDirty = drafts.has(name)
  if (draft && draft.text !== draft.initial) drafts.set(name, { ...draft, ...target })
  else drafts.delete(name)
  if (wasDirty !== drafts.has(name)) publish()
}

/** 只清理此次实际提交的版本，保留重连或切换后重新编辑的草稿。 */
export function captureDraft(target: Target) {
  const version = readDraft(target)
  return () => {
    if (readDraft(target) !== version) return false
    writeDraft(target, null)
    return true
  }
}

export function useDirtyKeys(id: string | null, db: number) {
  useSyncExternalStore(subscribe, () => revision)
  return (key: string) => !!id && drafts.has(identity({ id, db, key }))
}

function affected(scope: Scope) {
  if (!drafts.size) return []
  const keys = scope.keys && new Set(scope.keys)
  return [...drafts.values()].filter((d) =>
    (!scope.ids || scope.ids.includes(d.id)) && (scope.db === undefined || scope.db === d.db) &&
    (!keys || keys.has(d.key)))
}

export function draftCount(scope: Scope = {}) {
  return affected(scope).length
}

// 删除、改名可能已经处在确认弹窗回调中，此处不能嵌套等待另一轮确认。
export function blocksKeyChange(
  notify: (level: 'err', text: string) => void, id: string, keys: string[], db?: number,
) {
  if (!draftCount({ ids: [id], db, keys })) return false
  notify('err', t('safeEdit.keyBlocked'))
  return true
}

/** 被动断线绕过此入口，重连按原库、原键恢复。 */
export function confirmDiscard(ask: (request: ConfirmRequest) => Promise<boolean>, scope: Scope): Promise<boolean> | null {
  const pending = affected(scope).sort((a, b) => a.id.localeCompare(b.id) || a.db - b.db)
  if (!pending.length) return null
  return ask({
    scene: 'exit', force: true, danger: true,
    title: t('safeEdit.unsaved'),
    message: t('safeEdit.discardNotice', { count: pending.length }),
    target: pending.every(d => d.id === pending[0]!.id && d.db === pending[0]!.db)
      ? { connectionId: pending[0]!.id, db: pending[0]!.db } : undefined,
    preview: {
      label: t('safeEdit.unsaved'),
      items: pending.map(d => ({ name: d.key, detail: 'DB ' + d.db, connectionId: d.id })),
    },
    confirmText: t('safeEdit.discard'),
  }).then((ok) => {
    if (!ok || pending.some((item) => readDraft(item) !== item)) return false
    for (const item of pending) drafts.delete(identity(item))
    publish()
    return true
  })
}

/** 只展示完整的三份文本。确认只允许针对刚刚展示的版本再尝试一次。 */
export function reviewConflict(
  ask: (request: ConfirmRequest) => Promise<boolean>, target: Target,
  original: string, current: string, draft: string,
) {
  return ask({
    scene: 'field', danger: true, force: true,
    target: { connectionId: target.id, db: target.db },
    title: t('safeEdit.conflict'), message: t('safeEdit.review'),
    confirmText: t('safeEdit.overwrite'),
    details: [
      { label: t('common.keyName'), value: target.key, mono: true, copyable: true },
      { label: t('safeEdit.original'), value: original, mono: true, copyable: true },
      { label: t('overview.currentValue'), value: current, mono: true, copyable: true },
      { label: t('safeEdit.draft'), value: draft, mono: true, copyable: true },
    ],
  })
}
