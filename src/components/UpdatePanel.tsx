import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, isElectron } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { updateTitles } from '@/components/UpdateBanner'
import { hasUpdateBlocker, nextReminder, type UpdateCenter } from '@/hooks/useUpdateCenter'
import { useTabBlur } from '@/hooks/useTabBlur'
import { useI18n, type MsgKey } from '@/i18n'
import { APP_VERSION } from '@/services/errorReport'
import { getSession, globalActions, globalHolder } from '@/store/global'
import { useObservable } from '@/store/subscription'
import { formatBytes } from '@/utils/format'
import { parseReleaseNotes, type ReleaseNoteKind } from '@/utils/updateNotes'

const tags: Record<ReleaseNoteKind, MsgKey> = {
  new: 'updateBanner.tagNew', improve: 'updateBanner.tagImprove', fix: 'updateBanner.tagFix', note: 'updateBanner.tagNote',
}
const modes = ['updatePanel.manualConfirm', 'updatePanel.onQuit', 'updatePanel.timed'] as const
const modeHints = ['updatePanel.notAutomatic', 'updatePanel.normalQuit', 'updatePanel.askThen'] as const
const slots = ['updatePanel.halfHour', 'updatePanel.twoHours', 'updatePanel.tomorrow'] as const
type Mode = typeof modes[number]

function parcel() {
  return (
    <svg className="payload" viewBox="0 0 180 126" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="up-face" x1="0" y1="0" x2="1" y2=".8">
          <stop stopColor="color-mix(in srgb,var(--accent) 52%,white)" />
          <stop offset="1" stopColor="var(--accent)" />
        </linearGradient>
        <linearGradient id="up-brand" x2="1" y2="1">
          <stop stopColor="var(--brand-from)" /><stop offset="1" stopColor="var(--brand-to)" />
        </linearGradient>
      </defs>
      <ellipse cx="93" cy="108" rx="55" ry="10" fill="var(--accent)" opacity=".085"/>
      <path d="M12 75Q-1 30 57 42T162 28Q178 7 154 15" stroke="var(--accent)" strokeOpacity=".42" strokeDasharray="3 4" strokeLinecap="round"/>
      <g className="package">
      <path d="M44 58 90 37 139 59 91 81Z" fill="var(--brand-to)"/>
      <path d="M44 58 20 39 69 21 90 37Z" fill="var(--up-mid)" stroke="var(--accent)" strokeOpacity=".28"/>
      <path d="M90 37 108 21 156 42 139 59Z" fill="var(--up-mid)" stroke="var(--accent)" strokeOpacity=".24"/>
      <g transform="translate(58 15) rotate(-9 30 30)"><rect width="62" height="59" rx="13" fill="var(--bg-panel)" stroke="var(--up-mid)" strokeWidth="2"/><rect x="5" y="5" width="52" height="49" rx="10" fill="url(#up-face)"/>
      <path d="M31 42V17M20 28l11-11 11 11" stroke="var(--on-accent)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/></g>
      <path d="M44 58 91 81V119L44 95Z" fill="url(#up-face)"/>
      <path d="M91 81 139 59V96L91 119Z" fill="url(#up-brand)"/>
      <path d="M44 58 91 81 73 95 25 71Z" fill="color-mix(in srgb,var(--accent) 39%,white)"/>
      <path d="M91 81 139 59 157 71 110 95Z" fill="color-mix(in srgb,var(--accent) 60%,white)"/>
      <path d="M51 91l12 6" stroke="white" strokeOpacity=".9" strokeWidth="3" strokeLinecap="round"/></g>
      <path className="sparkle" d="M34 10q1 9 10 10-9 1-10 10-1-9-10-10 9-1 10-10M152 80q1 12 11 13-10 1-11 12-1-11-11-12 10-1 11-13" fill="var(--accent)"/><circle cx="129" cy="15" r="3" fill="var(--accent)"/></svg>
  )
}

/** 直接定位到触发按钮。滚动、缩放、语言或内容高度变化时保持在可见区。 */
export function UpdatePanel({ center, anchor }: { center: UpdateCenter; anchor: HTMLButtonElement }) {
  const { t, locale } = useI18n()
  useObservable(globalHolder)
  const { stage, task, target, result, close, queued, receipt } = center
  const panel = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const [diag, setDiag] = useState(false)
  const [later, setLater] = useState(false)
  const [guard, setGuard] = useState(false)
  const [mode, setMode] = useState<Mode>('updatePanel.manualConfirm')
  const [slot, setSlot] = useState(0)
  const [base, setBase] = useState(() => new Date())
  const [platform, setPlatform] = useState('')
  const [blocked, setBlocked] = useState(false)
  useTabBlur(close)

  useEffect(() => {
    void api.app.getEnvInfo().then((res) => {
      if (res.ok) setPlatform(res.data.platform.replace(/^win32/, 'Windows').replace(/^darwin/, 'macOS'))
    }).catch(() => {})
  }, [])
  useEffect(() => {
    setGuard(false)
    setLater(false)
    setMore(false)
    setDiag(false)
  }, [stage, target])
  useEffect(() => {
    if (!guard) return
    const tick = () => setBlocked(hasUpdateBlocker())
    tick()
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [guard])
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    function place() {
      if (!el || !anchor.isConnected) { close(); return }
      const r = anchor.getBoundingClientRect()
      const status = anchor.dataset.updateTrigger === 'status'
      const below = window.innerHeight - r.bottom - 22
      const above = r.top - 20
      const flip = status ? above >= 240 || above > below : below < 260 && above > below
      // 只滚动正文，给触发按钮与底部操作留出空间。
      const room = Math.min(window.innerHeight - 20, Math.max(230, flip ? above : below))
      el.style.maxHeight = Math.floor(room) + 'px'
      const top = flip ? r.top - el.offsetHeight - 10 : r.bottom + 12
      const left = r.right - el.offsetWidth + (status ? 0 : 26)
      el.style.left = Math.max(10, Math.min(window.innerWidth - el.offsetWidth - 10, left)) + 'px'
      el.style.top = Math.max(10, Math.min(window.innerHeight - el.offsetHeight - 10, top)) + 'px'
    }
    function away(e: PointerEvent) {
      if (e.target instanceof Element && !el?.contains(e.target) && !e.target.closest('[data-update-trigger]')) close()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') { close(); anchor.focus({ preventScroll: true }) }
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    observer.observe(anchor)
    if (anchor.parentElement) observer.observe(anchor.parentElement)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    el.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [anchor, close])

  const notes = parseReleaseNotes(receipt ? receipt.notes : result?.notes ?? null, target ?? '')
  const current = stage === 'done' && !isElectron ? target : result?.currentVersion ?? APP_VERSION
  const time = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  const pending = stage === 'downloaded'
  const notifyAt = center.muted ? center.pref?.until : null
  const planned = queued || (pending && !!notifyAt)
  const readyGuard = pending && guard
  const showLater = later && (stage === 'available' || stage === 'manual')
  const title = showLater ? t('updatePanel.laterPrompt') : readyGuard ? t('updatePanel.preflight')
    : planned ? t(queued ? 'updatePanel.queued' : 'updatePanel.timed') : t(updateTitles[stage])
  const showTarget = target && !['checking', 'latest', 'unknown', 'failed', 'done'].includes(stage)
  const problem = center.error || center.failure || task?.message
  const connections = globalHolder.store.connections.filter((c) => c.status === 'connected')
  const percent = task?.percent
  const size = result?.packageSize
  const eta = task?.bytesPerSecond && task.total
    ? Math.max(1, Math.ceil((task.total - task.transferred) / task.bytesPerSecond)) : null
  const icon: DialogIconName = stage === 'downloading' ? 'import' : readyGuard ? 'power'
    : stage === 'done' || stage === 'latest' || pending ? 'check' : 'refresh'

  const times = (
    <div className="up-choices">
      {slots.map((key, i) => (
        <button key={key} className="up-choice" aria-pressed={i === slot} onClick={() => setSlot(i)}>
          <small>{t(key)}</small><b className="mono">{time(nextReminder(i, base))}</b>
        </button>
      ))}
    </div>
  )
  function confirmReminder() {
    const when = nextReminder(slot, base)
    if (when <= Date.now()) {
      setBase(new Date())
      globalActions.notify('err', t('updatePanel.expiredSlot'))
      return
    }
    center.reminder(when)
  }
  function action(text: string, onClick: () => void, icon?: DialogIconName, primary = false, disabled = false) {
    return <button className={'btn up-btn' + (primary ? ' btn-primary' : '')} disabled={disabled} onClick={onClick}>
      {icon && <DialogIcon name={icon} size={14} />}{text}
    </button>
  }
  const release = action(t('updatePanel.versionHistory'), center.release, 'link')
  const again = action(t('common.refresh'), center.check, 'refresh', true)
  const hide = <button className="up-link" onClick={close}>{t('updatePanel.hidePanel')}</button>
  const skip = action(t('updatePanel.skip'), () => center.reminder(0))
  const remind = action(t('updatePanel.saveReminder'), confirmReminder, 'clock', true)

  function actions() {
    if (showLater) return <>{action(t('common.back'), () => setLater(false))}{skip}{remind}</>
    if (readyGuard) return <>
      {action(t('common.back'), () => setGuard(false))}
      {blocked ? action(t('updatePanel.handleFirst'), close, 'arrow-right', true)
        : action(t('updatePanel.restartAndInstall'), () => void center.install(true), 'power', true, center.attempting)}
    </>
    if (planned) return <>{action(t('updatePanel.undo'), () => center.reminder(null))}{hide}</>
    switch (stage) {
      case 'available':
      case 'manual':
        return <>
          <button className="up-link" onClick={() => { setBase(new Date()); setLater(true) }}>{t('updatePanel.laterPrompt')}</button>
          {center.muted ? action(t('updatePanel.undo'), () => center.reminder(null)) : skip}
          {stage === 'available' ? action(t('updatePanel.downloadUpdate'), center.download, 'import', true)
            : action(t('updatePanel.viewDownload'), center.release, 'export', true)}
        </>
      case 'downloading': return action(t('updatePanel.background'), close, 'chevron-down', true)
      case 'downloaded': return <>{hide}
        {mode === 'updatePanel.manualConfirm' ? action(t('updatePanel.inspect'), () => {
          setBlocked(hasUpdateBlocker())
          setGuard(true)
        }, 'power', true) : mode === 'updatePanel.onQuit' ? action(t('updatePanel.confirmQuit'), () => center.setOnExit(target ?? null), 'clock', true) : remind}
      </>
      case 'error': return <>{release}{action(t('common.refresh'), center.check, 'refresh')}{action(t('updatePanel.retryDownload'), center.download, 'import', true)}</>
      case 'checking':
      case 'installing': return hide
      default: return <>{release}{again}</>
    }
  }
  return createPortal(
    <div className="s-update-panel up-panel" ref={panel} role="dialog" aria-label={t('updatePanel.checkForUpdates')} tabIndex={-1}>
      <header className="up-head">
        <DialogIcon name={icon} size={15} className={stage === 'checking' ? 'up-spin' : ''} />
        {t('updatePanel.checkForUpdates')}
        {stage === 'available' && <button className="up-icon" onClick={() => void center.check()}
          aria-label={t('common.refresh')} {...tipProps(t('common.refresh'))}><DialogIcon name="refresh" size={13} /></button>}
        <button className="up-icon dlg-close" aria-label={t('updateBanner.close')} onClick={close}><DialogIcon name="cancel" size={15} /></button>
      </header>
      <div className="up-scroll" key={title}>
        <section className="up-intro">
          {parcel()}
          <h2 role="status">{title}</h2>
          <div className="up-ver">
            <span>{t('updatePanel.currentVVersion', { version: current ?? APP_VERSION })}</span>
            {showTarget && <><DialogIcon name="arrow-right" size={15} /><b className="mono">v{target}</b></>}
          </div>
        </section>
        <div className="up-body">
          {showLater ? <>
            <p>{t('updatePanel.onlyThis', { version: target ?? '' })}</p>{times}
          </> : readyGuard ? <>
            <p>{connections.length ? t('updatePanel.disconnect', { count: connections.length }) : t('app.noConnectionsOpen')}</p>
            {connections.map((c) => <div className="up-instance" key={c.id}>
              <DialogIcon name="server" size={15} /><strong>{c.name}</strong>
              <small>{c.engine === 'memcached' ? 'Memcached' : 'Redis · db' + (getSession(c.id)?.state.activeDb ?? c.db)}</small>
            </div>)}
            <p className={'up-note' + (blocked ? ' warn' : '')}>{t(blocked ? 'updatePanel.blocked' : 'updatePanel.saveWork')}</p>
          </> : planned ? (
            <p className="up-note">{queued ? t('updatePanel.quitHint') : t('updatePanel.reminderSet', { time: new Date(notifyAt!).toLocaleString(locale) })}</p>
          ) : pending ? <>
            <b>{t('updatePanel.when', { version: target ?? '' })}</b>
            <div className="up-choices">
              {modes.map((key, index) => <button className="up-choice" key={key} aria-pressed={mode === key}
                onClick={() => { setBase(new Date()); setMode(key) }}>{t(key)}<small>{t(modeHints[index])}</small></button>)}
            </div>
            {mode === 'updatePanel.timed' && times}
            <p className="up-note">{t(mode === 'updatePanel.onQuit' ? 'updatePanel.quitHint' : mode === 'updatePanel.timed' ? 'updatePanel.timedHint' : 'updatePanel.confirmHint')}</p>
          </> : stage === 'available' || stage === 'done' ? <>
            <div className="up-between">
              <b>{t('updateBanner.notesTitle')}{notes.length > 0 && ' · ' + t('memcachedOverview.countItems', { count: notes.length })}</b>
              {notes.length > 3 && <button className="up-link" aria-expanded={more} onClick={() => setMore(!more)}>
                {t(more ? 'updateBanner.collapse' : 'updatePanel.showAll')}
              </button>}
            </div>
            {notes.length ? (more ? notes : notes.slice(0, 3)).map((note, i) => (
              <div key={i} className="up-change">
                <span className={'up-tag ' + note.kind}>{t(tags[note.kind])}</span><span>{note.text}</span>
              </div>
            )) : <p className="up-note">{t('updateBanner.noReleaseNotes')}</p>}
            {stage === 'available' && <div className="up-meta">
              <DialogIcon name="archive" size={14} />{[platform, t('updatePanel.stable'), size ? t('updatePanel.fullSize', { size: formatBytes(size) }) : null].filter(Boolean).join(' · ')}
              <button className="up-icon" aria-label={t('updateBanner.viewRelease')} {...tipProps(t('updateBanner.viewRelease'))} onClick={center.release}><DialogIcon name="export" size={13} /></button>
            </div>}
          </> : stage === 'downloading' ? <>
            <div className="up-between"><b>{t('updateBanner.downloading')}</b><b className="up-percent mono">{percent == null ? '—' : Math.round(percent) + '%'}</b></div>
            <div className={'up-track' + (percent == null ? ' waiting' : '')} role="progressbar" aria-label={t('updateBanner.downloading')} aria-valuenow={percent ?? undefined}>
              <i style={percent == null ? undefined : { width: percent + '%' }} />
            </div>
            <div className="up-between mono">
              <span>{formatBytes(task?.transferred ?? 0)}{task?.total ? ' / ' + formatBytes(task.total) : ''}</span>
              {task?.bytesPerSecond ? <span>{formatBytes(task.bytesPerSecond)}/s</span> : null}
              {eta && <span>≈ {t('bulkOpsPanel.seconds', { seconds: eta })}</span>}
            </div>
            <p className="up-note">{task?.resumedFrom
              ? t('updatePanel.resuming', { size: formatBytes(task.resumedFrom) })
              : t('updatePanel.downloadingHint')}</p>
          </> : stage === 'checking' || stage === 'installing' ? (
            <div className="up-track waiting"><i /></div>
          ) : stage === 'manual' || stage === 'unknown' ? (
            <p className="up-note warn">{result?.notice} {t(stage === 'manual' ? 'updatePanel.manualHint' : 'updatePanel.unknown')}</p>
          ) : stage === 'latest' ? (
            <p>{t('updatePanel.checkedTime', { time: time(Date.parse(result!.checkedAt)) })} · {platform}</p>
          ) : (
            <p className="up-note warn" role="alert">{t(stage === 'install-error' ? 'updatePanel.verifyFailed' : stage === 'error' && (center.interrupted || task?.version) ? 'updatePanel.interrupted' : 'updatePanel.networkHint')}</p>
          )}
          {center.error && <p role="alert" className="up-note warn">{t('updateBanner.actionFailed')}</p>}
          {problem && <div className="up-diagnosis">
            <button className="up-link" aria-expanded={diag} onClick={() => setDiag(!diag)}><DialogIcon name="info" size={13} />
              {t('common.details')}
            </button>
            {diag && <p className="mono">{problem.replace(/https?:\/\/\S+/gi, '[URL]')}</p>}
          </div>}
        </div>
      </div>
      <footer className="up-foot">{actions()}</footer>
    </div>, document.body,
  )
}
