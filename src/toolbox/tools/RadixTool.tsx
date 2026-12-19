import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { convertRadix, RADIX_BASES, type RadixOptions } from './dev/utils'

const SAMPLE = '255\n4096\n123456789012345678901234567890'

const COMMON_BASES = [2, 8, 10, 16, 36]
const QUICK_PAIRS: Array<[number, number]> = [
  [10, 16],
  [10, 2],
  [16, 10],
  [2, 10],
]

const BASE_NAME_KEYS: Record<number, MsgKey> = {
  2: 'toolbox.radBase2',
  3: 'toolbox.radBase3',
  4: 'toolbox.radBase4',
  5: 'toolbox.radBase5',
  6: 'toolbox.radBase6',
  7: 'toolbox.radBase7',
  8: 'toolbox.radBase8',
  9: 'toolbox.radBase9',
  10: 'toolbox.radBase10',
  12: 'toolbox.radBase12',
  16: 'toolbox.radBase16',
  20: 'toolbox.radBase20',
  24: 'toolbox.radBase24',
  32: 'toolbox.radBase32',
  36: 'toolbox.radBase36',
}

const BASE_CODES: Record<number, string> = { 2: 'BIN', 8: 'OCT', 10: 'DEC', 16: 'HEX' }

const prefixAllowed = (base: number): boolean => base === 2 || base === 8 || base === 16
const upperAllowed = (base: number): boolean => base > 10
const baseCode = (base: number): string => BASE_CODES[base] || `B${base}`

const SHORTCUT_LABEL =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
    ? '⌘ ↵'
    : 'CTRL ↵'

type BaseField = 'from' | 'to'

export function RadixTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)
  const flashTimer = useRef<number | null>(null)
  const ddRef = useRef<HTMLDivElement | null>(null)
  const pendingFocusRef = useRef(false)

  const [input, setInput] = useState('')
  const [from, setFrom] = useState(10)
  const [to, setTo] = useState(16)
  const [upper, setUpper] = useState(true)
  const [prefix, setPrefix] = useState(false)
  const [group, setGroup] = useState(false)
  const [live, setLive] = useState(true)
  const [manual, setManual] = useState<ReturnType<typeof convertRadix> | null>(null)
  const [copied, setCopied] = useState(false)
  const [flowFlash, setFlowFlash] = useState(false)
  const [openBase, setOpenBase] = useState<BaseField | null>(null)

  const baseName = useCallback(
    (base: number) => {
      const key = BASE_NAME_KEYS[base]
      return key ? t(key) : String(base)
    },
    [t],
  )

  const opts = useMemo<RadixOptions>(
    () => ({
      upper: upper && upperAllowed(to),
      prefix: prefix && prefixAllowed(to),
      group,
    }),
    [upper, prefix, group, to],
  )

  const auto = useMemo(() => convertRadix(input, from, to, opts), [input, from, to, opts])
  const res = live ? auto : manual
  const out = res?.ok ? res.out : ''
  const hasInput = input.trim().length > 0
  const errorInfo = res && !res.ok ? res : null
  const inputLineCount = useMemo(
    () => (hasInput ? input.split(/\r?\n/).filter((line) => line.trim()).length : null),
    [input, hasInput],
  )
  const statsRes = hasInput && res?.ok ? res : null
  const outChars = statsRes ? statsRes.out.replace(/\s/g, '').length : null

  const statusKind: 'ok' | 'err' | 'idle' = !hasInput ? 'idle' : res?.ok ? 'ok' : res ? 'err' : 'idle'
  const statusText = !hasInput
    ? t('toolbox.radIdle')
    : res?.ok
      ? t('toolbox.radDone', { n: res.lines })
      : res
        ? t('toolbox.radFailed')
        : t('toolbox.radPending')

  const errorMessage = errorInfo
    ? errorInfo.char
      ? t('toolbox.radErrDigit', {
          line: errorInfo.line,
          ch: errorInfo.char.toUpperCase(),
          base: errorInfo.base,
        })
      : t('toolbox.radErrEmptyLine', { line: errorInfo.line, base: errorInfo.base })
    : ''

  const fromName = baseName(from)
  const toName = baseName(to)
  const inputSub = t('toolbox.radInputSub', { n: from, name: fromName })
  const outputSub = t('toolbox.radOutputSub', { n: to, name: toName })
  const flowBase = `${baseCode(from)} → ${baseCode(to)}`
  const flowText = flowFlash ? t('toolbox.radSwapped') : `${flowBase} · ${live ? 'LIVE' : 'MANUAL'}`
  const flowTagClass = `tk-radix-flow-tag${flowFlash ? ' is-flash' : live ? ' is-live' : ' is-manual'}`

  const prefixOk = prefixAllowed(to)
  const upperOk = upperAllowed(to)
  const moreBases = useMemo(() => RADIX_BASES.filter((b) => !COMMON_BASES.includes(b)), [])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
      if (flashTimer.current) window.clearTimeout(flashTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (!openBase) return
    const onPointerDown = (event: PointerEvent) => {
      if (ddRef.current && !ddRef.current.contains(event.target as Node)) setOpenBase(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const field = openBase
      setOpenBase(null)
      window.requestAnimationFrame(() => {
        ddRef.current
          ?.querySelector<HTMLButtonElement>(`.tk-radix-dd-trigger[data-field="${field}"]`)
          ?.focus()
      })
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openBase])

  const focusSelectedTile = useCallback(() => {
    window.requestAnimationFrame(() => {
      const menu = ddRef.current?.querySelector<HTMLElement>('.tk-radix-dd-menu')
      const target =
        menu?.querySelector<HTMLButtonElement>('.tk-radix-dd-tile.is-selected') ??
        menu?.querySelector<HTMLButtonElement>('.tk-radix-dd-tile')
      target?.focus()
    })
  }, [])

  useEffect(() => {
    if (!openBase || !pendingFocusRef.current) return
    pendingFocusRef.current = false
    focusSelectedTile()
  }, [openBase, focusSelectedTile])

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const applyInput = useCallback((value: string) => {
    setInput(value)
    setManual(null)
  }, [])

  const applyBases = useCallback((nextFrom: number, nextTo: number) => {
    setFrom(nextFrom)
    setTo(nextTo)
    if (!prefixAllowed(nextTo)) setPrefix(false)
    if (!upperAllowed(nextTo)) setUpper(false)
    setManual(null)
    setOpenBase(null)
  }, [])

  const convertNow = useCallback(() => {
    setManual(convertRadix(input, from, to, opts))
  }, [input, from, to, opts])

  const paste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      applyInput(text)
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const fillSample = useCallback(() => {
    applyBases(10, 16)
    applyInput(SAMPLE)
    focusInput()
  }, [applyBases, applyInput, focusInput])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const swapBases = useCallback(() => {
    applyBases(to, from)
  }, [applyBases, to, from])

  const swapResult = useCallback(() => {
    if (!out) return
    const nextFrom = to
    const nextTo = from
    const nextOpts: RadixOptions = {
      upper: upper && upperAllowed(nextTo),
      prefix: prefix && prefixAllowed(nextTo),
      group,
    }
    setInput(out)
    setFrom(nextFrom)
    setTo(nextTo)
    if (!prefixAllowed(nextTo)) setPrefix(false)
    if (!upperAllowed(nextTo)) setUpper(false)
    setManual(live ? null : convertRadix(out, nextFrom, nextTo, nextOpts))
    focusInput()
    setFlowFlash(true)
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlowFlash(false), 1400)
  }, [out, to, from, upper, prefix, group, live, focusInput])

  const changeLive = useCallback(
    (checked: boolean) => {
      setLive(checked)
      setManual(checked ? null : auto)
    },
    [auto],
  )

  const focusErrorLine = useCallback(
    (lineNo: number) => {
      const el = inputRef.current
      if (!el) return
      const lines = input.split(/\r?\n/)
      let start = 0
      for (let i = 0; i < lineNo - 1 && i < lines.length; i++) start += lines[i].length + 1
      const end = start + (lines[lineNo - 1]?.length ?? 0)
      el.focus()
      el.setSelectionRange(start, end)
      el.scrollTop = Math.max(0, (lineNo - 3) * 24)
    },
    [input],
  )

  const copyOut = useCallback(async () => {
    if (!out) return
    const ok = await copy(out)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [copy, out])

  const toggleBaseMenu = (field: BaseField) => {
    pendingFocusRef.current = false
    setOpenBase((prev) => (prev === field ? null : field))
  }

  const onTriggerKeyDown = (field: BaseField) => (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (openBase === field) {
      focusSelectedTile()
    } else {
      pendingFocusRef.current = true
      setOpenBase(field)
    }
  }

  const chooseBase = (base: number) => {
    const field = openBase
    if (!field) return
    if (field === 'from') applyBases(base, to)
    else applyBases(from, base)
    window.requestAnimationFrame(() => {
      ddRef.current
        ?.querySelector<HTMLButtonElement>(`.tk-radix-dd-trigger[data-field="${field}"]`)
        ?.focus()
    })
  }

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = ddRef.current?.querySelector<HTMLElement>('.tk-radix-dd-menu')
    if (!menu) return
    const tiles = Array.from(menu.querySelectorAll<HTMLButtonElement>('.tk-radix-dd-tile'))
    if (!tiles.length) return
    const active = document.activeElement as HTMLButtonElement | null
    const idx = active ? tiles.indexOf(active) : -1
    if (
      event.key === 'ArrowRight' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp'
    ) {
      event.preventDefault()
      const step =
        event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowDown' ? 2 : -2
      const base = idx >= 0 ? idx : 0
      tiles[(base + step + tiles.length * 2) % tiles.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      tiles[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      tiles[tiles.length - 1]?.focus()
    }
  }

  const renderBaseTile = (b: number) => {
    const selected = openBase === 'from' ? from === b : openBase === 'to' ? to === b : false
    return (
      <button
        key={b}
        type="button"
        role="option"
        aria-selected={selected}
        className={`tk-radix-dd-tile${selected ? ' is-selected' : ''}`}
        onClick={() => chooseBase(b)}
      >
        <span className="tk-radix-dd-tile-num">{b}</span>
        <span className="tk-radix-dd-tile-name">{baseName(b)}</span>
        <span className="tk-radix-dd-tile-check" aria-hidden="true">
          {selected && <DialogIcon name="check" size={10} />}
        </span>
      </button>
    )
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-radix-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-radix-side" aria-label={t('toolbox.radix')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-radix-side-face">
            <div className="tk-s2t-brand tk-radix-brand">
              <span className="tk-s2t-mark">10</span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">RADIX / BASE</span>
                <h1>{t('toolbox.radix')}</h1>
              </div>
            </div>

            <div className="tk-radix-side-body">
              <div className="tk-radix-group">
                <div className="tk-radix-dd-wrap" ref={ddRef}>
                  <div className="tk-radix-base-head">
                    <span className="tk-radix-glabel">
                      <span>{t('toolbox.radGroupFrom')}</span>
                      <em>FROM</em>
                    </span>
                    <span className="tk-radix-base-gap" aria-hidden="true" />
                    <span className="tk-radix-glabel">
                      <span>{t('toolbox.radGroupTo')}</span>
                      <em>TO</em>
                    </span>
                  </div>
                  <div className="tk-radix-base-pair">
                    <button
                      type="button"
                      id="tk-radix-from"
                      data-field="from"
                      className={`tk-radix-dd-trigger${openBase === 'from' ? ' is-open' : ''}`}
                      aria-haspopup="listbox"
                      aria-expanded={openBase === 'from'}
                      aria-controls={openBase === 'from' ? 'tk-radix-dd-menu' : undefined}
                      aria-label={`${t('toolbox.radGroupFrom')}: ${from} ${fromName}`}
                      onClick={() => toggleBaseMenu('from')}
                      onKeyDown={onTriggerKeyDown('from')}
                    >
                      <span className="tk-radix-dd-num">{from}</span>
                      <span className="tk-radix-dd-name">{fromName}</span>
                    </button>
                    <button
                      type="button"
                      className="tk-radix-base-swap"
                      onClick={swapBases}
                      aria-label={t('toolbox.radSwap')}
                      {...tipProps(t('toolbox.radSwap'))}
                    >
                      <DialogIcon name="convert" size={14} />
                    </button>
                    <button
                      type="button"
                      id="tk-radix-to"
                      data-field="to"
                      className={`tk-radix-dd-trigger${openBase === 'to' ? ' is-open' : ''}`}
                      aria-haspopup="listbox"
                      aria-expanded={openBase === 'to'}
                      aria-controls={openBase === 'to' ? 'tk-radix-dd-menu' : undefined}
                      aria-label={`${t('toolbox.radGroupTo')}: ${to} ${toName}`}
                      onClick={() => toggleBaseMenu('to')}
                      onKeyDown={onTriggerKeyDown('to')}
                    >
                      <span className="tk-radix-dd-num">{to}</span>
                      <span className="tk-radix-dd-name">{toName}</span>
                    </button>
                  </div>

                  {openBase && (
                    <div
                      id="tk-radix-dd-menu"
                      className="tk-radix-dd-menu"
                      role="listbox"
                      aria-label={
                        openBase === 'from' ? t('toolbox.radPickFrom') : t('toolbox.radPickTo')
                      }
                      onKeyDown={handleMenuKeyDown}
                    >
                      <div className="tk-radix-dd-head">
                        <span className="tk-radix-dd-head-title">
                          {openBase === 'from' ? t('toolbox.radPickFrom') : t('toolbox.radPickTo')}
                        </span>
                        <em>
                          {openBase === 'from' ? 'FROM' : 'TO'} · {RADIX_BASES.length} BASES
                        </em>
                      </div>
                      <div className="tk-radix-dd-scroll">
                        <div className="tk-radix-dd-group">
                          <span>{t('toolbox.radBaseCommon')}</span>
                          <em>COMMON</em>
                        </div>
                        <div className="tk-radix-dd-grid" role="presentation">
                          {COMMON_BASES.map(renderBaseTile)}
                        </div>
                        <div className="tk-radix-dd-group is-joined">
                          <span>{t('toolbox.radBaseMore')}</span>
                          <em>MORE</em>
                        </div>
                        <div className="tk-radix-dd-grid" role="presentation">
                          {moreBases.map(renderBaseTile)}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="tk-radix-group">
                <span className="tk-radix-glabel tk-radix-glabel-plain">
                  <span>{t('toolbox.radGroupQuick')}</span>
                  <em>QUICK PAIR</em>
                </span>
                <div className="tk-radix-pair-grid">
                  {QUICK_PAIRS.map(([a, b]) => {
                    const active = from === a && to === b
                    return (
                      <button
                        key={`${a}-${b}`}
                        type="button"
                        className={`tk-radix-pair-btn${active ? ' on' : ''}`}
                        aria-pressed={active}
                        onClick={() => applyBases(a, b)}
                      >
                        <span className="tk-radix-pair-code">
                          {a} → {b}
                        </span>
                        <span className="tk-radix-pair-sub">
                          {baseName(a)} → {baseName(b)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="tk-radix-divider" aria-hidden="true" />

              <div className="tk-radix-switches" role="group" aria-label={t('toolbox.radGroupOpt')}>
                <label
                  className={`tk-s2t-check tk-radix-check${upperOk ? '' : ' is-disabled'}`}
                  aria-disabled={!upperOk}
                  {...(upperOk ? {} : tipProps(t('toolbox.radUpperTip')))}
                >
                  <span className="tk-s2t-check-text">{t('toolbox.radOptUpper')}</span>
                  <input
                    type="checkbox"
                    checked={upper && upperOk}
                    disabled={!upperOk}
                    onChange={(e) => {
                      setUpper(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label
                  className={`tk-s2t-check tk-radix-check${prefixOk ? '' : ' is-disabled'}`}
                  aria-disabled={!prefixOk}
                  {...(prefixOk ? {} : tipProps(t('toolbox.radPrefixTip')))}
                >
                  <span className="tk-s2t-check-text">{t('toolbox.radOptPrefix')}</span>
                  <input
                    type="checkbox"
                    checked={prefix && prefixOk}
                    disabled={!prefixOk}
                    onChange={(e) => {
                      setPrefix(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-radix-check">
                  <span className="tk-s2t-check-text">{t('toolbox.radOptGroup')}</span>
                  <input
                    type="checkbox"
                    checked={group}
                    onChange={(e) => {
                      setGroup(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-radix-check">
                  <span className="tk-s2t-check-text">{t('toolbox.radOptLive')}</span>
                  <input
                    type="checkbox"
                    checked={live}
                    onChange={(e) => changeLive(e.target.checked)}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
              </div>

              <div className="tk-radix-stats" role="group" aria-label={t('toolbox.radGroupStats')}>
                <div className="tk-radix-stat">
                  <small>{t('toolbox.radStatLines')}</small>
                  <b>{statsRes ? statsRes.lines : '—'}</b>
                </div>
                <div className="tk-radix-stat">
                  <small>{t('toolbox.radStatBits')}</small>
                  <b>{statsRes ? statsRes.bits : '—'}</b>
                </div>
                <div className="tk-radix-stat">
                  <small>{t('toolbox.radStatOut')}</small>
                  <b>{outChars ?? '—'}</b>
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-radix-side-foot">
              <button type="button" className="tk-halo" onClick={convertNow}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <span>{t('toolbox.radConvert')}</span>
                  <DialogIcon name="arrow-right" size={14} />
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-s2t-right tk-radix-right">
          <section className="tk-s2t-shell tk-s2t-card tk-radix-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-radix-card-face">
              <header className="tk-s2t-card-head tk-radix-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="text" size={15} />
                </span>
                <div className="tk-radix-card-titles">
                  <div className="tk-radix-card-title-row">
                    <span className="tk-radix-num">01</span>
                    <h3>{t('toolbox.radInputTitle')}</h3>
                    <span className="tk-radix-card-hint">{inputSub}</span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-radix-tools">
                  <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                    <DialogIcon name="import" size={13} />
                    <span>{t('toolbox.paste')}</span>
                  </button>
                  <button type="button" className="tk-card-mini" onClick={fillSample}>
                    <DialogIcon name="bolt" size={13} />
                    <span>{t('toolbox.sample')}</span>
                  </button>
                  <button type="button" className="tk-card-mini is-danger" onClick={clearInput}>
                    <DialogIcon name="trash" size={13} />
                    <span>{t('toolbox.clear')}</span>
                  </button>
                </div>
              </header>

              <div className={`tk-radix-well${errorInfo ? ' is-error' : ''}`}>
                <textarea
                  ref={inputRef}
                  className="tk-radix-textarea"
                  value={input}
                  onChange={(e) => applyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault()
                      convertNow()
                    }
                  }}
                  placeholder={t('toolbox.radInputPh', { n: from })}
                  spellCheck={false}
                  aria-label={t('toolbox.radInputTitle')}
                />
                <div className="tk-radix-well-foot">
                  <span>{t('toolbox.radNote')}</span>
                  <span className="tk-radix-foot-stat">
                    {t('toolbox.radStatInLines')} <b>{inputLineCount ?? '—'}</b>
                  </span>
                </div>
              </div>
            </div>
          </section>

          <div className="tk-radix-flow">
            <span className="tk-radix-flow-line" />
            <span className={flowTagClass}>{flowText}</span>
            <button
              type="button"
              className="tk-radix-swap"
              disabled={!out}
              onClick={swapResult}
              aria-label={t('toolbox.radSwapBack')}
              {...tipProps(t('toolbox.radSwapBack'))}
            >
              <DialogIcon name="convert" size={15} />
            </button>
            <span className="tk-radix-flow-tag is-optional">{SHORTCUT_LABEL}</span>
            <span className="tk-radix-flow-line" />
          </div>

          <section className="tk-s2t-shell tk-s2t-card tk-radix-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-radix-card-face">
              <header className="tk-s2t-card-head tk-radix-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="document" size={15} />
                </span>
                <div className="tk-radix-card-titles">
                  <div className="tk-radix-card-title-row">
                    <span className="tk-radix-num">02</span>
                    <h3>{t('toolbox.radOutputTitle')}</h3>
                    <span className="tk-radix-card-hint">{outputSub}</span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-radix-head-badges">
                  <span
                    className={`tk-radix-status is-${statusKind}`}
                    role={statusKind === 'err' ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    <i />
                    <span>{statusText}</span>
                  </span>
                  <span className="tk-radix-format">BASE {to}</span>
                </div>
              </header>

              {errorInfo && (
                <button
                  type="button"
                  className="tk-radix-error"
                  onClick={() => focusErrorLine(errorInfo.line)}
                  aria-label={errorMessage}
                  {...tipProps(t('toolbox.radErrorJump'))}
                >
                  <DialogIcon name="warning" size={13} />
                  <span role="alert">{errorMessage}</span>
                </button>
              )}

              <div className="tk-radix-well is-out">
                <textarea
                  className="tk-radix-textarea"
                  value={out}
                  readOnly
                  spellCheck={false}
                  placeholder={t('toolbox.radOutputPh')}
                  aria-label={t('toolbox.radOutputTitle')}
                />
                <div className="tk-radix-well-foot is-result">
                  <div className="tk-radix-chips">
                    <span className="tk-radix-chip">
                      <span>{t('toolbox.radStatLines')}</span>
                      <b>{statsRes ? statsRes.lines : '—'}</b>
                    </span>
                    <span className="tk-radix-chip">
                      <span>{t('toolbox.radStatBits')}</span>
                      <b>{statsRes ? statsRes.bits : '—'}</b>
                    </span>
                    <span className="tk-radix-chip">
                      <span>{t('toolbox.radStatOut')}</span>
                      <b>{outChars ?? '—'}</b>
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`tk-radix-copy${copied ? ' is-copied' : ''}`}
                    disabled={!out}
                    onClick={() => void copyOut()}
                  >
                    <span aria-live="polite">
                      {copied ? t('toolbox.copied') : t('toolbox.radCopyResult')}
                    </span>
                    <DialogIcon name={copied ? 'check' : 'copy'} size={14} />
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}