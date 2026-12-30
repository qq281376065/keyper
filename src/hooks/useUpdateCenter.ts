import { draftCount } from '@/store/valueDrafts'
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
function write(key: string, data: Preference | Receipt | string | null) {
  try {
    if (data) localStorage.setItem(prefix + key, JSON.stringify(data))
    else localStorage.removeItem(prefix + key)
    return true
  } catch { return false }
}

function validVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,9}(\.\d{1,9}){1,3}$/.test(value)
}

function readPreference(): Preference | null {
  const pref = read<Preference>('reminder')
  if (!pref || !validVersion(pref.version) || !Number.isSafeInteger(pref.until) ||
    pref.until < 0 || pref.until > Date.now() + 7 * 86400_000) return null
  return pref
}

export function nextReminder(index: number, now = new Date()) {
  if (index === 2) return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).getTime()
  return now.getTime() + (index === 1 ? 120 : 30) * 60_000
}

/** Activity 隐藏的编辑页仍然保留草稿，不能只检查当前可见页。 */
export function hasUpdateBlocker() {
  return draftCount() > 0 || !!document.querySelector('[data-update-edit="true"]') || globalState.tabs.some((id) => {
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
  const [pref, setPref] = useState(readPreference)
  const [interrupted, setInterrupted] = useState<string | null>(null)
  const pendingVersion = useRef<string | null>(null)
  const dueVersion = useRef<string | null>(null)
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
    if (next.phase !== 'idle') {
      setInterrupted(null)
      // 只保存目标版本。不能跨进程信任旧进度、下载路径或安装就绪标记。
      const version = next.phase === 'downloading' || next.phase === 'error' ? next.version : null
      if (pendingVersion.current !== version || next.phase === 'downloaded') {
        pendingVersion.current = version
        if (!write('download', version)) setError(t('common.saveFailed'))
      }
    }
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
      if (last && validVersion(last.version)) {
        setReceipt({ version: last.version, notes: typeof last.notes === 'string' ? last.notes : null })
        write('attempt', null)
        write('download', null)
        return
      }
      const version = read<unknown>('download')
      if (validVersion(version) && compareVersion(APP_VERSION, version) < 0) {
        pendingVersion.current = version
        setInterrupted(version)
      } else if (version != null) write('download', null)
    }).catch(() => {})
    void api.update.autoResult().then((res) => {
      if (alive && seq.current === id && res.ok && res.data) accept(res.data)
    }).catch(() => {})
    return () => { alive = false; unsubscribe(); uncheck() }
  }, [sync, accept])

  const check = useCallback(async (): Promise<UpdateCheckResult | undefined> => {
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
      if (pendingVersion.current && (!res.data.canAutoUpdate || res.data.latestVersion !== pendingVersion.current)) {
        write('download', null)
        pendingVersion.current = null
      }
      setTask((old) => old?.phase === 'error' || old?.phase === 'install-error' ? null : old)
      accept(res.data)
      return res.data
    } catch (e) {
      setFailure(message(e))
    } finally {
      busy.current = false
      setChecking(false)
    }
  }, [accept])

  useEffect(() => {
    if (!interrupted || !result || (result.notice && !result.hasUpdate)) return
    if (result.hasUpdate && result.latestVersion === interrupted && result.canAutoUpdate) return
    setInterrupted(null)
    pendingVersion.current = null
    write('download', null)
  }, [interrupted, result])

  const target = receipt?.version ?? (task?.phase !== 'idle' ? task?.version : null) ?? interrupted ?? result?.latestVersion
  const stage: Stage = checking ? 'checking' : failure ? 'failed'
    : receipt ? (!isElectron || compareVersion(APP_VERSION, receipt.version) >= 0 ? 'done' : 'install-error')
    : task && task.phase !== 'idle' ? task.phase
    : interrupted ? 'error'
    : !result ? 'checking'
    : result.hasUpdate ? result.canAutoUpdate ? 'available' : 'manual'
    : result.notice ? 'unknown' : 'latest'
  const muted = !!pref && pref.version === target && ['available', 'manual', 'downloaded'].includes(stage)
  const queued = stage === 'downloaded' && !!target && onExit === target
  const badge = !muted && ['available', 'manual', 'error', 'downloading', 'downloaded', 'install-error'].includes(stage)
  const showStatus = anchor?.dataset.updateTrigger === 'status' || badge || !!receipt || stage === 'installing' || (stage === 'checking' && checking) || stage === 'failed'

  useEffect(() => {
    if (!pref?.until || !Number.isFinite(pref.until)) return
    function expire() {
      if (!pref || Date.now() < pref.until || dueVersion.current) return
      dueVersion.current = pref.version
      write('reminder', null)
      setPref(null)
      if (!target && !busy.current) void check()
    }
    const timer = window.setTimeout(expire, Math.max(0, pref.until - Date.now()))
    window.addEventListener('focus', expire)
    return () => { clearTimeout(timer); window.removeEventListener('focus', expire) }
  }, [pref, target, result, task?.phase, check])

  useEffect(() => {
    if (!dueVersion.current || !target || checking) return
    if (dueVersion.current === target && (task?.phase === 'downloaded' || result?.hasUpdate)) {
      globalActions.notify('ok', t('updatePanel.due', { version: target }))
    }
    dueVersion.current = null
  }, [target, pref, checking, result, task?.phase])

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
    if (!interrupted && !receipt && (!task || task.phase === 'idle') && !checking &&
      (!result || failure || !result.hasUpdate || muted || Date.now() - Date.parse(result.checkedAt) > 60_000)) void check()
  }

  async function download() {
    if (busy.current) return
    let release = result
    if (stage === 'error') {
      release = (await check()) ?? null
      if (!release || release.latestVersion !== target || busy.current) return
    }
    if (!release?.canAutoUpdate || !release.hasUpdate) return
    busy.current = true
    setError(null)
    reminder(null)
    const rev = revision.current
    try {
      pendingVersion.current = release.latestVersion
      if (!write('download', release.latestVersion)) setError(t('common.saveFailed'))
      const res = await api.update.download(release.latestVersion)
      if (!res.ok) throw new Error(res.error)
      if (revision.current === rev) sync(res.data)
    } catch (e) {
      if (revision.current === rev) {
        setInterrupted(release.latestVersion)
        setError(message(e))
      }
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
    error, failure, interrupted, check, download, install, release, reminder, muted, pref, setOnExit,
  }
}

export type UpdateCenter = ReturnType<typeof useUpdateCenter>
