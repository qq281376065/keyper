import { formatTimeInput, isoLocal, parseLocalTime, unixForInput } from './timestampInput'
export { parseLocalTime } from './timestampInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { fmtLocal, localParts, offsetText, pad } from '@/utils/timestamp'
import { globalActions } from '@/store/global'
import { CopyIconButton, LineEditor, useToastCopy } from './common'

function fmtLocalUtc(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

function isValidDate(ms: number): boolean {
  return Number.isFinite(ms) && !Number.isNaN(new Date(ms).getTime())
}

function splitBatch(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseUnixText(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d{10}(\d{3})?$/.test(trimmed)) return null
  const ms = trimmed.length === 10 ? Number(trimmed) * 1000 : Number(trimmed)
  return isValidDate(ms) ? ms : null
}

interface FormatRow {
  key:
    | 'toolbox.tsFmtSec'
    | 'toolbox.tsFmtMs'
    | 'toolbox.tsFmtIsoLocal'
    | 'toolbox.tsFmtIsoUtc'
    | 'toolbox.tsFmtRfc'
    | 'toolbox.tsFmtSql'
    | 'toolbox.tsFmtUtc'
    | 'toolbox.tsFmtDate'
    | 'toolbox.tsFmtTime'
    | 'toolbox.tsFmtCompact'
    | 'toolbox.tsFmtWeekday'
    | 'toolbox.tsFmtRelative'
  value: string
}

function buildFormats(ms: number, locale: string, nowLabel: string): FormatRow[] {
  const d = new Date(ms)
  const p = localParts(ms)
  let relUnit: Intl.RelativeTimeFormatUnit = 'second'
  let relVal: number = Math.round((ms - Date.now()) / 1000)
  if (Math.abs(relVal) >= 60) {
    relUnit = 'minute'
    relVal = Math.round((ms - Date.now()) / 60000)
    if (Math.abs(relVal) >= 60) {
      relUnit = 'hour'
      relVal = Math.round((ms - Date.now()) / 3600000)
      if (Math.abs(relVal) >= 24) {
        relUnit = 'day'
        relVal = Math.round((ms - Date.now()) / 86400000)
        if (Math.abs(relVal) >= 30) {
          relUnit = 'month'
          relVal = Math.round((ms - Date.now()) / 2592000000)
          if (Math.abs(relVal) >= 12) {
            relUnit = 'year'
            relVal = Math.round((ms - Date.now()) / 31536000000)
          }
        }
      }
    }
  }
  const relative = Math.abs(ms - Date.now()) < 1000
    ? nowLabel
    : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(relVal, relUnit)

  return [
    { key: 'toolbox.tsFmtSec', value: String(Math.floor(ms / 1000)) },
    { key: 'toolbox.tsFmtMs', value: String(ms) },
    { key: 'toolbox.tsFmtIsoLocal', value: isoLocal(ms) },
    { key: 'toolbox.tsFmtIsoUtc', value: d.toISOString() },
    { key: 'toolbox.tsFmtRfc', value: d.toUTCString() },
    { key: 'toolbox.tsFmtSql', value: formatTimeInput(ms) },
    { key: 'toolbox.tsFmtUtc', value: fmtLocalUtc(ms) },
    { key: 'toolbox.tsFmtDate', value: `${p.y}-${pad(p.mo)}-${pad(p.d)}` },
    { key: 'toolbox.tsFmtTime', value: `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}` },
    { key: 'toolbox.tsFmtCompact', value: `${p.y}${pad(p.mo)}${pad(p.d)}${pad(p.h)}${pad(p.mi)}${pad(p.s)}` },
    {
      key: 'toolbox.tsFmtWeekday',
      value: new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(d),
    },
    { key: 'toolbox.tsFmtRelative', value: relative },
  ]
}

interface RecentItem {
  raw: string
  ms: number
  at: number
}

export function TimestampTool() {
  const { t, locale } = useI18n()
  const copy = useToastCopy()
  const [baseMs] = useState(() => Math.floor(Date.now() / 1000) * 1000)
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const [live, setLive] = useState(true)
  const [activeSide, setActiveSide] = useState<'unix' | 'normal'>('unix')
  const [unix, setUnix] = useState(() => String(Math.floor(baseMs / 1000)))
  const [normal, setNormal] = useState(() => fmtLocal(baseMs))
  const [shownMs, setShownMs] = useState(baseMs)
  const [rawUnix, setRawUnix] = useState<string | null>(() => String(Math.floor(baseMs / 1000)))
  const [error, setError] = useState<string | null>(null)
  const [recentHover, setRecentHover] = useState(false)
  const [recent, setRecent] = useState<RecentItem[]>(() => [
    { raw: String(Math.floor(baseMs / 1000)), ms: baseMs, at: Date.now() },
  ])
  const [batchLeft, setBatchLeft] = useState('')
  const [batchRight, setBatchRight] = useState('')
  const [batchError, setBatchError] = useState<string | null>(null)
  const [copiedSide, setCopiedSide] = useState<'unix' | 'normal' | null>(null)

  useEffect(() => {
    if (!live || mode !== 'single') return
    let stopped = false
    let timer = 0
    const tick = () => {
      const ms = Math.floor(Date.now() / 1000) * 1000
      const sec = String(Math.floor(ms / 1000))
      setShownMs(ms)
      setUnix(sec)
      setNormal(formatTimeInput(ms))
      setRawUnix(sec)
    }
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (stopped) return
        tick()
        schedule()
      }, 1000 - (Date.now() % 1000) + 5)
    }
    tick()
    schedule()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [live, mode])

  const formats = useMemo(
    () => buildFormats(shownMs, locale, t('toolbox.tsRelNow')),
    [shownMs, locale, t],
  )

  const altText = useMemo(() => {
    if (!rawUnix) return ''
    const digits = rawUnix.length
    if (digits !== 10 && digits !== 13) return ''
    const alt = digits === 10 ? Number(rawUnix) : Number(rawUnix) * 1000
    const unit = t(digits === 10 ? 'toolbox.tsMs' : 'toolbox.tsSec')
    if (!isValidDate(alt)) return t('toolbox.tsAlt', { u: unit, v: t('toolbox.tsOutOfRange') })
    return t('toolbox.tsAlt', { u: unit, v: `${fmtLocal(alt)} ${offsetText(localParts(alt).offset)}` })
  }, [rawUnix, t])

  const pushRecent = useCallback((ms: number, raw: string) => {
    setRecent((prev) => {
      const next = prev.filter((item) => item.raw !== raw || item.ms !== ms)
      next.unshift({ raw, ms, at: Date.now() })
      return next.slice(0, 10)
    })
  }, [])

  const fmtRecentAgo = (ms: number, now: number) => {
    const diff = now - ms
    const future = diff < 0
    const abs = Math.abs(diff)
    if (abs < 60000) {
      return t(future ? 'toolbox.tsLaterSec' : 'toolbox.tsAgoSec', { n: Math.floor(abs / 1000) })
    }
    if (abs < 3600000) {
      return t(future ? 'toolbox.tsLaterMin' : 'toolbox.tsAgoMin', { n: Math.floor(abs / 60000) })
    }
    return t(future ? 'toolbox.tsLaterHour' : 'toolbox.tsAgoHour', { n: Math.floor(abs / 3600000) })
  }

  const applyMs = useCallback(
    (ms: number, raw: string | null, remember = false) => {
      setShownMs(ms)
      setUnix(raw ?? unixForInput(ms, ''))
      setNormal(formatTimeInput(ms, raw?.length === 13 || ms % 1000 !== 0))
      setRawUnix(raw)
      setError(null)
      if (remember) pushRecent(ms, raw ?? String(Math.floor(ms / 1000)))
    },
    [pushRecent],
  )

  const applyUnixValue = useCallback(
    (value: string, remember: boolean): boolean => {
      const trimmed = value.trim()
      if (!/^\d{10}(\d{3})?$/.test(trimmed)) {
        setNormal('')
        if (remember) setError(t('toolbox.tsBadUnix'))
        return false
      }
      const ms = parseUnixText(trimmed)
      if (ms === null) {
        if (remember) setError(t('toolbox.tsOutOfRange'))
        return false
      }
      setShownMs(ms)
      setNormal(formatTimeInput(ms, trimmed.length === 13))
      setRawUnix(trimmed)
      setError(null)
      if (remember) pushRecent(ms, trimmed)
      return true
    },
    [pushRecent, t],
  )

  const convertToNormal = useCallback(() => {
    if (live) {
      const ms = shownMs
      const raw = String(Math.floor(ms / 1000))
      setLive(false)
      setActiveSide('unix')
      setUnix(raw)
      setNormal(formatTimeInput(ms))
      setRawUnix(raw)
      setError(null)
      pushRecent(ms, raw)
      return
    }
    setLive(false)
    setActiveSide('unix')
    applyUnixValue(unix, true)
  }, [applyUnixValue, live, pushRecent, shownMs, unix])

  const convertToUnix = useCallback(() => {
    setLive(false)
    const dt = parseLocalTime(normal)
    if (!dt) {
      setUnix('')
      setError(t('toolbox.tsBadNormal'))
      return
    }
    const ms = dt.getTime()
    setShownMs(ms)
    setUnix(unixForInput(ms, normal))
    setRawUnix(null)
    setActiveSide('normal')
    setError(null)
    pushRecent(ms, unixForInput(ms, normal))
  }, [normal, pushRecent, t])

  const handleUnixChange = (value: string) => {
    setLive(false)
    setUnix(value)
    setActiveSide('unix')
    setError(null)
    applyUnixValue(value, false)
  }

  const handleNormalChange = (value: string) => {
    setLive(false)
    setNormal(value)
    setActiveSide('normal')
    setError(null)
    const dt = parseLocalTime(value)
    if (!dt) { setUnix(''); return }
    const ms = dt.getTime()
    setShownMs(ms)
    setUnix(unixForInput(ms, value))
    setRawUnix(null)
  }

  const applyPreset = (ms: number, keepLive = false) => {
    const normalized = Math.floor(ms / 1000) * 1000
    setLive(keepLive)
    setActiveSide('unix')
    applyMs(normalized, String(Math.floor(normalized / 1000)), true)
  }

  const fillNow = () => applyPreset(Date.now(), true)
  const toggleLive = () => {
    if (live) setLive(false)
    else fillNow()
  }
  const fillHour = () => applyPreset(Date.now() + 3600000)
  const fillDay = () => {
    const now = new Date()
    applyPreset(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime())
  }
  const fillWeek = () => {
    const now = new Date()
    const offset = (now.getDay() + 6) % 7
    applyPreset(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, 0, 0, 0, 0).getTime(),
    )
  }

  const loadRecent = (item: RecentItem) => {
    setLive(false)
    setActiveSide('unix')
    applyMs(item.ms, item.raw, false)
  }

  // 左右两栏都可手工输入，只清除由上一轮转换生成的结果。
  const batchOutput = useRef<'left' | 'right' | null>(null)
  function editBatch(side: 'left' | 'right', value: string) {
    if (batchOutput.current && batchOutput.current !== side) {
      if (side === 'left') setBatchRight('')
      else setBatchLeft('')
    }
    batchOutput.current = null
    if (side === 'left') setBatchLeft(value)
    else setBatchRight(value)
    setBatchError(null)
  }

  const pasteBatch = async (side: 'left' | 'right') => {
    try {
      const pasted = await navigator.clipboard.readText()
      editBatch(side, pasted)
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }

  const copyWell = async (side: 'unix' | 'normal', value: string) => {
    if (!value.trim()) {
      globalActions.notify('err', t('toolbox.encCopyEmpty'))
      return
    }
    if (!(await copy(value))) return
    setCopiedSide(side)
    window.setTimeout(() => {
      setCopiedSide((current) => (current === side ? null : current))
    }, 1100)
  }

  const pasteWell = async (side: 'unix' | 'normal') => {
    let raw: string
    try {
      raw = await navigator.clipboard.readText()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
      return
    }
    const value = raw.trim()
    if (!value) {
      globalActions.notify('err', t('toolbox.dcToastPasteEmpty'))
      return
    }

    setLive(false)
    if (side === 'unix') {
      setActiveSide('unix')
      setUnix(value)
      if (applyUnixValue(value, true)) {
        globalActions.notify('ok', t('toolbox.dcToastPasted'))
      }
      return
    }

    setActiveSide('normal')
    setNormal(value)
    const dt = parseLocalTime(value)
    if (!dt) {
      setUnix('')
      setError(t('toolbox.tsBadNormal'))
      return
    }
    const ms = dt.getTime()
    setShownMs(ms)
    setUnix(unixForInput(ms, value))
    setRawUnix(null)
    setError(null)
    pushRecent(ms, unixForInput(ms, value))
    globalActions.notify('ok', t('toolbox.dcToastPasted'))
  }

  const batchToNormal = useCallback(() => {
    const items = splitBatch(batchLeft)
    if (items.length === 0) {
      setBatchError(t('toolbox.tsBatchEmpty'))
      return
    }
    const out: string[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (!/^\d{10}(\d{3})?$/.test(item)) {
        setBatchError(t('toolbox.tsBatchBadUnix', { n: i + 1 }))
        return
      }
      const ms = parseUnixText(item)
      if (ms === null) {
        setBatchError(t('toolbox.tsBatchBadUnix', { n: i + 1 }))
        return
      }
      out.push(formatTimeInput(ms, item.length === 13))
    }
    batchOutput.current = 'right'
    setBatchRight(out.join('\n'))
    setBatchError(null)
  }, [batchLeft, t])

  const batchToUnix = useCallback(() => {
    const items = splitBatch(batchRight)
    if (items.length === 0) {
      setBatchError(t('toolbox.tsBatchEmpty'))
      return
    }
    const out: string[] = []
    for (let i = 0; i < items.length; i++) {
      const dt = parseLocalTime(items[i])
      if (!dt) {
        setBatchError(t('toolbox.tsBatchBadNormal', { n: i + 1 }))
        return
      }
      out.push(unixForInput(dt.getTime(), items[i]))
    }
    batchOutput.current = 'left'
    setBatchLeft(out.join('\n'))
    setBatchError(null)
  }, [batchRight, t])

  const runPrimary = () => {
    if (mode === 'batch') {
      batchToNormal()
      return
    }
    if (activeSide === 'normal') convertToUnix()
    else convertToNormal()
  }

  const valid = live || (activeSide === 'unix' ? parseUnixText(unix) !== null : !!parseLocalTime(normal))
  const secVal = String(Math.floor(shownMs / 1000))
  const msVal = String(shownMs)
  const isoVal = isoLocal(shownMs)

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-ts-sheet-wrap">
        <div className="tk-ts-sheet">
          <div className="tk-ts-sheet-face">
            <header className="tk-ts-sheet-head">
              <div className="tk-ts-sheet-brand">
                <span className="tk-ts-sheet-mark" aria-hidden="true">
                  <DialogIcon name="clock" size={22} />
                </span>
                <div className="tk-ts-sheet-titles">
                  <span className="tk-ts-kicker">{t('toolbox.tsKicker')}</span>
                  <h2>{t('toolbox.timestamp')}</h2>
                  <p>{t('toolbox.tsBrandDesc')}</p>
                </div>
              </div>
              <div className="tk-ts-sheet-tools">
                <span className="tk-ts-tz" {...tipProps(t('toolbox.tsHint'))}>
                  <DialogIcon name="clock" size={12} />
                  <span>{offsetText(localParts(shownMs).offset)}</span>
                </span>
                <div className="tk-seg tk-ts-sheet-mode" role="group" aria-label={t('toolbox.tsModeGroup')}>
                  <button
                    type="button"
                    className={mode === 'single' ? 'on' : ''}
                    onClick={() => setMode('single')}
                  >
                    {t('toolbox.tsSingleTitle')}
                  </button>
                  <button
                    type="button"
                    className={mode === 'batch' ? 'on' : ''}
                    onClick={() => setMode('batch')}
                  >
                    {t('toolbox.tsModeBatch')}
                  </button>
                </div>
              </div>
            </header>

            {mode === 'single' ? (
              <>
                <div className="tk-ts-sheet-single">
                  <div className="tk-ts-wells">
                    <div
                      className="tk-ts-well"
                      onMouseDown={(event) => {
                        if ((event.target as HTMLElement).closest('button, input, label')) return
                        event.preventDefault()
                        event.currentTarget.querySelector<HTMLInputElement>('.tk-ts-well-input')?.focus()
                      }}
                    >
                      <label className="tk-ts-well-label" htmlFor="tk-ts-unix-input">
                        <DialogIcon name="clock" size={13} />
                        <span>{t('toolbox.tsUnix')}</span>
                        <em>{t('toolbox.tsUnixLen')}</em>
                      </label>
                      <div className="tk-ts-well-field">
                        <input
                          id="tk-ts-unix-input"
                          className="tk-ts-well-input"
                          value={unix}
                          onChange={(event) => handleUnixChange(event.target.value)}
                          onFocus={() => setLive(false)}
                          onBlur={() => {
                            if (unix.trim()) convertToNormal()
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') convertToNormal()
                          }}
                          placeholder={t('toolbox.tsUnixPh')}
                          spellCheck={false}
                        />
                        <span className="tk-ts-well-divider" aria-hidden="true" />
                        <div className="tk-ts-well-ops">
                          <button
                            type="button"
                            className={`tk-ts-well-op${copiedSide === 'unix' ? ' is-ok' : ''}`}
                            aria-label={`${t('toolbox.copy')} ${t('toolbox.tsUnix')}`}
                            {...tipProps(`${t('toolbox.copy')} ${t('toolbox.tsUnix')}`)}
                            onClick={() => void copyWell('unix', unix)}
                          >
                            <DialogIcon name={copiedSide === 'unix' ? 'check' : 'copy'} size={14} />
                          </button>
                          <button
                            type="button"
                            className="tk-ts-well-op"
                            aria-label={`${t('toolbox.paste')} ${t('toolbox.tsUnix')}`}
                            {...tipProps(`${t('toolbox.paste')} ${t('toolbox.tsUnix')}`)}
                            onClick={() => void pasteWell('unix')}
                          >
                            <DialogIcon name="import" size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                    <span className="tk-ts-well-flow" aria-hidden="true">
                      <DialogIcon name="convert" size={17} />
                    </span>
                    <div
                      className="tk-ts-well"
                      onMouseDown={(event) => {
                        if ((event.target as HTMLElement).closest('button, input, label')) return
                        event.preventDefault()
                        event.currentTarget.querySelector<HTMLInputElement>('.tk-ts-well-input')?.focus()
                      }}
                    >
                      <label className="tk-ts-well-label" htmlFor="tk-ts-normal-input">
                        <DialogIcon name="sun" size={13} />
                        <span>{t('toolbox.tsNormal')}</span>
                        <em>{t('toolbox.tsLocalTime')}</em>
                      </label>
                      <div className="tk-ts-well-field">
                        <input
                          id="tk-ts-normal-input"
                          className="tk-ts-well-input"
                          value={normal}
                          onChange={(event) => handleNormalChange(event.target.value)}
                          onFocus={() => setLive(false)}
                          onBlur={() => {
                            if (normal.trim()) convertToUnix()
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') convertToUnix()
                          }}
                          placeholder={t('toolbox.tsNormalPh')}
                          spellCheck={false}
                        />
                        <span className="tk-ts-well-divider" aria-hidden="true" />
                        <div className="tk-ts-well-ops">
                          <button
                            type="button"
                            className={`tk-ts-well-op${copiedSide === 'normal' ? ' is-ok' : ''}`}
                            aria-label={`${t('toolbox.copy')} ${t('toolbox.tsNormal')}`}
                            {...tipProps(`${t('toolbox.copy')} ${t('toolbox.tsNormal')}`)}
                            onClick={() => void copyWell('normal', normal)}
                          >
                            <DialogIcon name={copiedSide === 'normal' ? 'check' : 'copy'} size={14} />
                          </button>
                          <button
                            type="button"
                            className="tk-ts-well-op"
                            aria-label={`${t('toolbox.paste')} ${t('toolbox.tsNormal')}`}
                            {...tipProps(`${t('toolbox.paste')} ${t('toolbox.tsNormal')}`)}
                            onClick={() => void pasteWell('normal')}
                          >
                            <DialogIcon name="import" size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {error && (
                    <div className="tk-ts-err-line" role="alert">
                      <DialogIcon name="warning" size={13} />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="tk-ts-result-row">
                    <div className="tk-ts-result-main">
                      <div className="tk-ts-result-head">
                        <span className="tk-ts-result-label">{t('toolbox.tsResultLabel')}</span>
                        <button
                          type="button"
                          className={`tk-ts-live${live ? ' is-on' : ''}`}
                          aria-pressed={live}
                          aria-label={t('toolbox.tsAutoRefresh')}
                          {...tipProps(t('toolbox.tsAutoRefresh'))}
                          onClick={toggleLive}
                        >
                          <DialogIcon name="refresh" size={11} />
                          <span>{t('toolbox.tsAutoRefresh')}</span>
                        </button>
                      </div>
                      <b className="tk-ts-result-time">{valid ? formatTimeInput(shownMs) : '—'}</b>
                      <span className="tk-ts-result-sub">
                        {valid ? secVal + ' / ' + msVal : '—'}
                      </span>
                    </div>
                    <div className="tk-ts-result-side">
                      <div className="tk-ts-copy-pills">
                        <button
                          type="button"
                          disabled={!valid}
                          className="tk-ts-copy-pill is-sec"
                          aria-label={`${t('toolbox.copy')} ${t('toolbox.tsSec')}`}
                          onClick={() => void copy(secVal)}
                        >
                          {t('toolbox.tsSec')}
                        </button>
                        <button
                          type="button"
                          disabled={!valid}
                          className="tk-ts-copy-pill is-ms"
                          aria-label={`${t('toolbox.copy')} ${t('toolbox.tsMs')}`}
                          onClick={() => void copy(msVal)}
                        >
                          {t('toolbox.tsMs')}
                        </button>
                        <button
                          type="button"
                          disabled={!valid}
                          className="tk-ts-copy-pill is-iso"
                          aria-label={`${t('toolbox.copy')} ${t('toolbox.tsIsoLabel')}`}
                          onClick={() => void copy(isoVal)}
                        >
                          {t('toolbox.tsIsoLabel')}
                        </button>
                      </div>
                      <div className={`tk-ts-alt${valid && altText ? '' : ' is-empty'}`} aria-live="polite">
                        {valid && altText}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="tk-ts-divider" aria-hidden="true" />

                <div className="tk-ts-bento">
                  <section className="tk-ts-bento-col tk-ts-bento-quick">
                    <div className="tk-ts-bento-head">
                      <span className="tk-ts-bento-ic">
                        <DialogIcon name="bolt" size={15} />
                      </span>
                      <h3>{t('toolbox.tsQuickFill')}</h3>
                    </div>
                    <div className="tk-ts-presets">
                      <button
                        type="button"
                        className="tk-ts-preset"
                        aria-label={t('toolbox.tsRefresh')}
                        onClick={fillNow}
                      >
                        <DialogIcon name="refresh" size={13} />
                        <span>{t('toolbox.tsQuickNow')}</span>
                      </button>
                      <button type="button" className="tk-ts-preset" onClick={fillHour}>
                        <DialogIcon name="clock" size={13} />
                        <span>{t('toolbox.tsQuickHour')}</span>
                      </button>
                      <button type="button" className="tk-ts-preset" onClick={fillDay}>
                        <DialogIcon name="sun" size={13} />
                        <span>{t('toolbox.tsQuickDay')}</span>
                      </button>
                      <button type="button" className="tk-ts-preset" onClick={fillWeek}>
                        <DialogIcon name="arrow-left" size={13} />
                        <span>{t('toolbox.tsQuickWeek')}</span>
                      </button>
                    </div>
                    <button type="button" className="tk-halo tk-ts-run" onClick={runPrimary}>
                      <span className="tk-halo-layer" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="tk-halo-face">
                        <DialogIcon name="bolt" size={14} />
                        <span>{t('toolbox.tsStart')}</span>
                        <DialogIcon name="arrow-right" size={14} />
                      </span>
                    </button>
                  </section>

                  <section className="tk-ts-bento-col tk-ts-bento-recent">
                    <div className="tk-ts-bento-head">
                      <span className="tk-ts-bento-ic">
                        <DialogIcon name="clock" size={15} />
                      </span>
                      <h3>{t('toolbox.tsRecent')}</h3>
                      <span className="tk-ts-badge">{t('toolbox.tsRecentHint')}</span>
                    </div>
                    {recent.length === 0 ? (
                      <p className="tk-ts-b-recent-empty">{t('toolbox.tsRecentEmpty')}</p>
                    ) : (
                      <div
                        className={`tk-ts-b-recent-list${recentHover ? ' is-hover' : ''}`}
                        onMouseEnter={() => setRecentHover(true)}
                        onMouseLeave={() => setRecentHover(false)}
                      >
                        <div className="tk-ts-b-recent-track">
                          {recent.map((item) => (
                            <button
                              key={`${item.raw}-${item.ms}`}
                              type="button"
                              className={`tk-ts-b-recent-item${item.ms === shownMs ? ' is-active' : ''}`}
                              onClick={() => loadRecent(item)}
                            >
                              <span className="tk-ts-b-recent-rail" aria-hidden="true">
                                <i />
                              </span>
                              <span className="tk-ts-b-recent-body">
                                <b>{item.raw}</b>
                                <span>{formatTimeInput(item.ms, item.raw.length === 13)}</span>
                              </span>
                              <span className="tk-ts-b-recent-ago">
                                {fmtRecentAgo(item.ms, Number.isFinite(item.at) ? item.at : baseMs)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  <section className="tk-ts-bento-col tk-ts-bento-formats">
                    <div className="tk-ts-bento-head">
                      <span className="tk-ts-bento-ic">
                        <DialogIcon name="list" size={15} />
                      </span>
                      <h3>{t('toolbox.tsFormatsTitle')}</h3>
                      <span className="tk-ts-badge">{t('toolbox.tsFormatsDesc')}</span>
                    </div>
                    <div className="tk-ts-fmt-grid">
                      {formats.map((row) => (
                        <div className="tk-kv-row tk-ts-fmt-row" key={row.key}>
                          <span className="tk-kv-key">{t(row.key)}</span>
                          <code className="tk-kv-val">{valid ? row.value : '—'}</code>
                          {valid && <CopyIconButton value={row.value} label={t('toolbox.copy')} />}
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </>
            ) : (
              <div className="tk-ts-batch-wrap">
                <div className="tk-ts-batch">
                  <div className="tk-ts-batch-col">
                    <div className="tk-ts-batch-bar">
                      <span className="tk-ts-batch-side">
                        <DialogIcon name="clock" size={12} />
                        <span>{t('toolbox.tsUnix')}</span>
                      </span>
                      <div className="tk-ts-batch-tools">
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act"
                          disabled={!batchLeft}
                          onClick={() => void copy(batchLeft)}
                        >
                          <DialogIcon name="copy" size={12} />
                          <span>{t('toolbox.copy')}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act"
                          onClick={() => void pasteBatch('left')}
                        >
                          <DialogIcon name="import" size={12} />
                          <span>{t('toolbox.paste')}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act is-danger"
                          disabled={!batchLeft}
                          onClick={() => {
                            editBatch('left', '')
                          }}
                        >
                          <DialogIcon name="trash" size={12} />
                          <span>{t('toolbox.clear')}</span>
                        </button>
                      </div>
                    </div>
                    <LineEditor
                      value={batchLeft}
                      onChange={(text) => editBatch('left', text)}
                      placeholder={t('toolbox.tsUnixPh')}
                      ariaLabel={t('toolbox.tsUnix')}
                    />
                  </div>
                  <div className="tk-ts-batch-acts">
                    <button type="button" className="tk-btn is-primary" onClick={batchToNormal}>
                      <DialogIcon name="arrow-right" size={13} />
                      {t('toolbox.tsToNormal')}
                    </button>
                    <button type="button" className="tk-btn" onClick={batchToUnix}>
                      <DialogIcon name="arrow-left" size={13} />
                      {t('toolbox.tsToUnix')}
                    </button>
                  </div>
                  <div className="tk-ts-batch-col">
                    <div className="tk-ts-batch-bar">
                      <span className="tk-ts-batch-side">
                        <DialogIcon name="sun" size={12} />
                        <span>{t('toolbox.tsNormal')}</span>
                      </span>
                      <div className="tk-ts-batch-tools">
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act"
                          disabled={!batchRight}
                          onClick={() => void copy(batchRight)}
                        >
                          <DialogIcon name="copy" size={12} />
                          <span>{t('toolbox.copy')}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act"
                          onClick={() => void pasteBatch('right')}
                        >
                          <DialogIcon name="import" size={12} />
                          <span>{t('toolbox.paste')}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-btn is-sm tk-ts-batch-act is-danger"
                          disabled={!batchRight}
                          onClick={() => {
                            editBatch('right', '')
                          }}
                        >
                          <DialogIcon name="trash" size={12} />
                          <span>{t('toolbox.clear')}</span>
                        </button>
                      </div>
                    </div>
                    <LineEditor
                      value={batchRight}
                      onChange={(text) => editBatch('right', text)}
                      placeholder={t('toolbox.tsNormalPh')}
                      ariaLabel={t('toolbox.tsNormal')}
                    />
                  </div>
                </div>
                <footer className="tk-ts-batch-foot">
                  {batchError ? (
                    <span className="tk-foot-msg is-err">
                      <DialogIcon name="warning" size={12} />
                      {batchError}
                    </span>
                  ) : (
                    <span className="tk-foot-msg">
                      {t('toolbox.tsBatchCount', { n: batchLeft.trim() ? splitBatch(batchLeft).length : 0 })}
                    </span>
                  )}
                </footer>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}