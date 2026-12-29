import { useCallback, useEffect, useRef, useState } from 'react'
import { api, isElectron } from '@/api'
import { t } from '@/i18n'
import { APP_VERSION } from '@/services/errorReport'
import { getSession, globalActions, globalState } from '@/store/global'
import type { OperationResult, ApiResponse, UpdateCheckResult, UpdateDownloadState } from '@shared/types'
import { compareVersion } from '@shared/version'

type Preference = { version: string; until: number } // 0 表示跳过此版本
type Receipt = { version: string; notes: string | null }
type Stage = 'checking' | 'failed' | 'unknown' | 'latest' | 'available' | 'manual' | 'downloading' |
  'error' | 'downloaded' | 'installing' | 'install-error' | 'done'
const prefix = isElectron ? 'keyper.update.' : 'keyper.preview.update.'
function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(prefix + key) ?? 'null') as T | null }
  catch { return null }
}
function write(key: string, data: Preference | Receipt | null) {
  try {
    if (data) localStorage.setItem(prefix + key, JSON.stringify(data))
    else localStorage.removeItem(prefix + key)
    return true
  } catch { return false }
}

export function nextReminder(index: number, now = new Date()) {
  if (index === 2) return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).getTime()
  return now.getTime() + (index === 1 ? 120 : 30) * 60_000
}

/** Activity 隐藏的编辑页仍然保留草稿，不能只检查当前可见页。 */
export function hasUpdateBlocker() {
  return !!document.querySelector('[data-update-edit="true"]') || globalState.tabs.some((id) => {
    const s = getSession(id)?.state
    return s?.bulkTask?.running || s?.mcBulkTask?.running || s?.cliRunning
  })
}

export function operationError(response: ApiResponse<OperationResult>) {
  if (!response.ok) return response.error
  return response.data.ok ? null : response.data.message || t('updateBanner.actionFailed')
}

function message(e: unknown) {
  return e instanceof Error ? e.message : t('updateBanner.actionFailed')
}

/** App 生命周期内唯一的更新会话。首页、CLI 底栏和浮窗均从这里读状态。 */
export function useUpdateCenter(tab: string | null) {
  const [result, setResult] = useState<UpdateCheckResult | null>(null)
  const [task, setTask] = useState<UpdateDownloadState | null>(null)
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pref, setPref] = useState(() => read<Preference>('reminder'))
  const [onExit, setOnExit] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [attempting, setAttempting] = useState(false)
  const busy = useRef(false)
  const seq = useRef(0)
  const revision = useRef(0)
  const close = useCallback(() => setAnchor(null), [])
  // 复核结果只展示到用户读完关闭为止，后续新版本仍然可以正常提醒。
  const dismiss = useCallback(() => {
    close()
    setReceipt(null)
  }, [close])
  useEffect(close, [close, tab])

  const accept = useCallback((next: UpdateCheckResult) => {
    setResult((prev) => prev && prev.checkedAt > next.checkedAt ? prev : next)
    setFailure(null)
  }, [])
  const sync = useCallback((next: UpdateDownloadState) => {
    revision.current++
    setTask(next)
    if (next.phase === 'install-error') {
      write('attempt', null)
      setAttempting(false)
      setOnExit(null)
    }
  }, [])

  useEffect(() => {
    let alive = true
    const unsubscribe = api.update.onStateChange(sync)
    const uncheck = api.update.onAutoChecked(accept)
    const rev = revision.current
    const id = seq.current
    void api.update.state().then((res) => {
      if (!alive || !res.ok || rev !== revision.current) return
      sync(res.data)
      if (res.data.phase !== 'idle') return
      const last = read<Receipt>('attempt')
      if (last && typeof last.version === 'string' && /^\d+(\.\d+)+$/.test(last.version)) {
        setReceipt({ version: last.version, notes: typeof last.notes === 'string' ? last.notes : null })
        write('attempt', null)
      }
    }).catch(() => {})
    void api.update.autoResult().then((res) => {
      if (alive && seq.current === id && res.ok && res.data) accept(res.data)
    }).catch(() => {})
    return () => { alive = false; unsubscribe(); uncheck() }
  }, [sync, accept])

  const check = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    const id = ++seq.current
    setChecking(true)
    setFailure(null)
    setError(null)
    setReceipt(null)
    try {
      const res = await api.update.check()
      if (id !== seq.current) return
      if (!res.ok) throw new Error(res.error)
      accept(res.data)
    } catch (e) {
      setFailure(message(e))
    } finally {
      busy.current = false
      setChecking(false)
    }
  }, [accept])

  const target = receipt?.version ?? task?.version ?? result?.latestVersion
  const stage: Stage = checking ? 'checking' : failure ? 'failed'
    : receipt ? (!isElectron || compareVersion(APP_VERSION, receipt.version) >= 0 ? 'done' : 'install-error')
    : task && task.phase !== 'idle' ? task.phase
    : !result ? 'checking'
    : result.hasUpdate ? result.canAutoUpdate ? 'available' : 'manual'
    : result.notice ? 'unknown' : 'latest'
  const muted = !!pref && pref.version === target
  const queued = stage === 'downloaded' && !!target && onExit === target
  const badge = !muted && ['available', 'manual', 'error', 'downloading', 'downloaded', 'install-error'].includes(stage)
  const showStatus = anchor?.dataset.updateTrigger === 'status' || badge || !!receipt || stage === 'installing' || (stage === 'checking' && checking) || stage === 'failed'

  useEffect(() => {
    if (!pref?.until || !Number.isFinite(pref.until)) return
    function expire() {
      if (!pref || Date.now() < pref.until) return
      write('reminder', null)
      setPref(null)
      if (pref.version === target && (result?.hasUpdate || task?.phase === 'downloaded')) {
        globalActions.notify('ok', t('updateBanner.dialogLabel', { version: pref.version }))
      } else if (!target && !busy.current) void check()
    }
    const timer = window.setTimeout(expire, Math.max(0, pref.until - Date.now()))
    window.addEventListener('focus', expire)
    return () => { clearTimeout(timer); window.removeEventListener('focus', expire) }
  }, [pref, target, result, task?.phase, check])

  function reminder(until: number | null) {
    const value = until != null && target ? { version: target, until } : null
    if (!write('reminder', value)) { setError(t('common.saveFailed')); return }
    setPref(value)
    setOnExit(null)
    if (value) {
      close()
      globalActions.notify('ok', until ? t('updatePanel.reminderSet', { time: new Date(until).toLocaleString() }) : t('updatePanel.skipped'))
    }
  }

  function toggle(button: HTMLButtonElement) {
    if (anchor === button) { dismiss(); return }
    setAnchor(button)
    setError(null)
    if (!receipt && (!task || task.phase === 'idle') && !checking &&
      (!result || failure || !result.hasUpdate || muted || Date.now() - Date.parse(result.checkedAt) > 60_000)) void check()
  }

  async function download() {
    if (!result?.canAutoUpdate || !result.hasUpdate || busy.current) return
    busy.current = true
    setError(null)
    reminder(null)
    const rev = revision.current
    try {
      const res = await api.update.download(result.latestVersion)
      if (!res.ok) throw new Error(res.error)
      if (revision.current === rev) sync(res.data)
    } catch (e) {
      if (revision.current === rev) setError(message(e))
    } finally { busy.current = false }
  }

  async function install(restart: boolean) {
    if (stage !== 'downloaded' || !target || busy.current || attempting) return
    if (hasUpdateBlocker()) {
      globalActions.notify('err', t('updatePanel.blocked'))
      return
    }
    busy.current = true
    setAttempting(true)
    setError(null)
    const attempt = { version: target, notes: result?.notes?.slice(0, 16000) ?? null }
    try {
      if (!write('attempt', attempt)) throw new Error(t('common.saveFailed'))
      const problem = operationError(await api.update.install(target, restart))
      if (problem) throw new Error(problem)
      if (!isElectron) {
        write('attempt', null)
        setReceipt(attempt)
        setAttempting(false)
        setTask(null)
        setOnExit(null)
      }
    } catch (e) {
      write('attempt', null)
      setError(message(e))
      setAttempting(false)
      globalActions.notify('err', message(e))
    } finally { busy.current = false }
  }

  async function release() {
    try {
      const problem = operationError(await api.update.openPage(result?.pageUrl ?? 'https://github.com/qq281376065/keyper/releases'))
      setError(problem)
    } catch (e) { setError(message(e)) }
  }

  return {
    anchor, toggle, close: dismiss, stage, result, task, receipt, target, checking, badge, showStatus, queued, attempting,
    error, failure, check, download, install, release, reminder, muted, pref, setOnExit,
  }
}

export type UpdateCenter = ReturnType<typeof useUpdateCenter>
