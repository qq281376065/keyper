import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import {
  PW_DEFAULT_EXCLUDED,
  PW_EX_CHARS,
  PW_PRESETS,
  crackTimeInfo,
  entropyOf,
  formatBigParts,
  generatePassword,
  poolBreakdown,
  sameCharSet,
  strengthOf,
  toSuperscript,
  type CrackKind,
  type PasswordOptions,
  type PasswordResult,
} from './password/engine'

function createDefaultOpts(): PasswordOptions {
  return {
    length: 16,
    upper: true,
    lower: true,
    digits: true,
    symbols: true,
    excludeSimilar: true,
    requireEach: true,
    mode: 'exclude',
    pickedChars: [...PW_DEFAULT_EXCLUDED],
  }
}

interface PwState {
  password: string
  length: number
  poolSize: number
  entropy: number
  lv: 0 | 1 | 2 | 3
}

type PwError = 'noType' | 'onlyCleared'
type PwTypeKey = 'upper' | 'lower' | 'digits' | 'symbols'

interface BootState {
  pw: PwState | null
  error: PwError | null
  batch: string[]
  history: string[]
}

const TYPE_META: { key: PwTypeKey; symbol: string; labelKey: MsgKey; sub: string }[] = [
  { key: 'upper', symbol: 'Aa', labelKey: 'toolbox.pwUpper', sub: 'A–Z' },
  { key: 'lower', symbol: 'ab', labelKey: 'toolbox.pwLower', sub: 'a–z' },
  { key: 'digits', symbol: '09', labelKey: 'toolbox.pwDigits', sub: '0–9' },
  { key: 'symbols', symbol: '!?', labelKey: 'toolbox.pwSymbols', sub: '! @ # $' },
]

function toState(result: PasswordResult): PwState | null {
  if ('error' in result) return null
  const entropy = entropyOf(result.length, result.poolSize)
  return {
    password: result.password,
    length: result.length,
    poolSize: result.poolSize,
    entropy,
    lv: strengthOf(entropy),
  }
}

function errKey(error: PwError): MsgKey {
  return error === 'noType' ? 'toolbox.pwErrNoType' : 'toolbox.pwErrOnlyCleared'
}

function buildBootState(): BootState {
  const opts = createDefaultOpts()
  const result = generatePassword(opts)
  if ('error' in result) {
    return { pw: null, error: result.error, batch: [], history: [] }
  }
  const pw = toState(result)
  if (!pw) return { pw: null, error: 'noType', batch: [], history: [] }
  const batch: string[] = []
  for (let i = 0; i < 6; i++) {
    const item = generatePassword(opts)
    if (!('error' in item)) batch.push(item.password)
  }
  return {
    pw,
    error: null,
    batch,
    history: [pw.password, ...batch.slice(0, 5)],
  }
}

function normalizeBatchCount(raw: string): number {
  const parsed = parseInt(raw, 10)
  const n = Number.isFinite(parsed) ? parsed : 6
  return Math.min(50, Math.max(1, n))
}

export function PasswordTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const bootRef = useRef<BootState | null>(null)
  if (!bootRef.current) bootRef.current = buildBootState()
  const boot = bootRef.current

  const [opts, setOpts] = useState<PasswordOptions>(createDefaultOpts)
  const [pw, setPw] = useState<PwState | null>(boot.pw)
  const [error, setError] = useState<PwError | null>(boot.error)
  const [visible, setVisible] = useState(true)
  const [batch, setBatch] = useState<string[]>(boot.batch)
  const [history, setHistory] = useState<string[]>(boot.history)
  const [count, setCount] = useState('6')
  const [hq, setHq] = useState('')
  const [fieldCopied, setFieldCopied] = useState(false)
  const [mainCopied, setMainCopied] = useState(false)
  const [copiedItem, setCopiedItem] = useState<string | null>(null)
  const [spinTick, setSpinTick] = useState(0)

  const fieldTimer = useRef<number | null>(null)
  const mainTimer = useRef<number | null>(null)
  const itemTimer = useRef<number | null>(null)
  const regenRef = useRef<() => void>(() => {})

  const levelKeys = ['toolbox.pwLv0', 'toolbox.pwLv1', 'toolbox.pwLv2', 'toolbox.pwLv3'] as const
  const lv = pw?.lv ?? 0
  const levelKey = levelKeys[lv]

  const crackText = useMemo(() => {
    if (!pw) return '—'
    const info = crackTimeInfo(pw.entropy)
    const map: Record<CrackKind, string> = {
      universe: t('toolbox.pwTUniverse'),
      instant: t('toolbox.pwTInstant'),
      sec: t('toolbox.pwTSec', { n: info.n ?? '' }),
      min: t('toolbox.pwTMin', { n: info.n ?? '' }),
      hour: t('toolbox.pwTHour', { n: info.n ?? '' }),
      day: t('toolbox.pwTDay', { n: info.n ?? '' }),
      year: t('toolbox.pwTYear', { n: info.n ?? '' }),
      wan: t('toolbox.pwTWan', { n: info.n ?? '' }),
      yi: t('toolbox.pwTYi', { n: info.n ?? '' }),
      wanyi: t('toolbox.pwTWanyi', { n: info.n ?? '' }),
    }
    return map[info.kind]
  }, [pw, t])

  const combosText = useMemo(() => {
    if (!pw) return '—'
    const exp = pw.entropy / Math.log2(10)
    if (!isFinite(exp)) return '∞'
    if (exp >= 15) return `≈ 10${toSuperscript(Math.round(exp))}`
    const big = formatBigParts(Math.pow(pw.poolSize, pw.length))
    if (big.kind === 'inf') return '∞'
    if (big.kind === 'num') return String(big.n ?? '')
    if (big.kind === 'wan') return t('toolbox.pwBWan', { n: big.n ?? '' })
    if (big.kind === 'yi') return t('toolbox.pwBYi', { n: big.n ?? '' })
    if (big.kind === 'wanyi') return t('toolbox.pwBWanyi', { n: big.n ?? '' })
    return t('toolbox.pwBPow', { n: big.n ?? '', e: big.e ?? 0 })
  }, [pw, t])

  const currentPresetId = useMemo(() => {
    if (opts.mode !== 'exclude' || !sameCharSet(opts.pickedChars, PW_DEFAULT_EXCLUDED)) return null
    const preset = PW_PRESETS.find(
      (item) =>
        item.len === opts.length &&
        item.upper === opts.upper &&
        item.lower === opts.lower &&
        item.digits === opts.digits &&
        item.symbols === opts.symbols &&
        item.similar === opts.excludeSimilar &&
        item.each === opts.requireEach,
    )
    return preset?.id ?? null
  }, [opts])

  const filteredHistory = useMemo(() => {
    const q = hq.trim().toLowerCase()
    if (!q) return history
    return history.filter((item) => item.toLowerCase().includes(q))
  }, [history, hq])

  const breakdown = pw ? poolBreakdown(opts) : null

  useEffect(
    () => () => {
      if (fieldTimer.current) window.clearTimeout(fieldTimer.current)
      if (mainTimer.current) window.clearTimeout(mainTimer.current)
      if (itemTimer.current) window.clearTimeout(itemTimer.current)
    },
    [],
  )

  function regenerate(nextOpts: PasswordOptions, record: boolean): PwState | null {
    const result = generatePassword(nextOpts)
    if ('error' in result) {
      setError(result.error)
      setPw(null)
      return null
    }
    const next = toState(result)
    if (!next) return null
    setError(null)
    setPw(next)
    if (record) {
      setHistory((prev) => [result.password, ...prev].slice(0, 12))
    }
    return next
  }

  function applyOpts(patch: Partial<PasswordOptions>, record = false): void {
    const next = { ...opts, ...patch }
    setOpts(next)
    setBatch([])
    regenerate(next, record)
  }

  function toggleType(key: PwTypeKey): void {
    const patch: Partial<PasswordOptions> = {}
    patch[key] = !opts[key]
    applyOpts(patch, true)
  }

  function applyPreset(id: string): void {
    const preset = PW_PRESETS.find((item) => item.id === id)
    if (!preset) return
    const next: PasswordOptions = {
      length: preset.len,
      upper: preset.upper,
      lower: preset.lower,
      digits: preset.digits,
      symbols: preset.symbols,
      excludeSimilar: preset.similar,
      requireEach: preset.each,
      mode: 'exclude',
      pickedChars: [...PW_DEFAULT_EXCLUDED],
    }
    setOpts(next)
    setBatch([])
    regenerate(next, true)
  }

  function doRegen(): void {
    regenerate(opts, true)
    setSpinTick((value) => value + 1)
  }

  regenRef.current = doRegen

  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== ' ' && event.code !== 'Space') return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName || ''
      if (/INPUT|TEXTAREA|SELECT|BUTTON|A/.test(tag)) return
      if (target?.isContentEditable) return
      if (target?.closest?.('.tk-pw-field')) return
      event.preventDefault()
      regenRef.current()
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [])

  function runBatch(): void {
    const n = normalizeBatchCount(count)
    setCount(String(n))
    const check = generatePassword(opts)
    if ('error' in check) {
      setBatch([])
      regenerate(opts, false)
      globalActions.notify('err', t('toolbox.pwBatchDenied'))
      return
    }
    const list: string[] = []
    for (let i = 0; i < n; i++) {
      const result = generatePassword(opts)
      if (!('error' in result)) list.push(result.password)
    }
    setBatch(list)
    setHistory((prev) => [...list.slice().reverse(), ...prev].slice(0, 12))
    globalActions.notify('ok', t('toolbox.pwBatchToast', { n }))
  }

  function togglePicked(ch: string): void {
    const next = opts.pickedChars.includes(ch)
      ? opts.pickedChars.filter((item) => item !== ch)
      : [...opts.pickedChars, ch]
    applyOpts({ pickedChars: next })
  }

  function flashFieldCopied(): void {
    setFieldCopied(true)
    if (fieldTimer.current) window.clearTimeout(fieldTimer.current)
    fieldTimer.current = window.setTimeout(() => setFieldCopied(false), 900)
  }

  function flashMainCopied(): void {
    setMainCopied(true)
    if (mainTimer.current) window.clearTimeout(mainTimer.current)
    mainTimer.current = window.setTimeout(() => setMainCopied(false), 1200)
  }

  async function copyMain(): Promise<void> {
    if (!pw) {
      globalActions.notify('err', t('toolbox.pwNoPwd'))
      return
    }
    const ok = await copy(pw.password)
    if (!ok) return
    flashFieldCopied()
    flashMainCopied()
  }

  async function copyItem(pwd: string, id: string): Promise<void> {
    const ok = await copy(pwd)
    if (!ok) return
    setCopiedItem(id)
    if (itemTimer.current) window.clearTimeout(itemTimer.current)
    itemTimer.current = window.setTimeout(() => setCopiedItem(null), 1100)
  }

  function clearHistory(): void {
    setHistory([])
    setHq('')
    globalActions.notify('ok', t('toolbox.pwHistoryCleared'))
  }

  function clearPicks(): void {
    if (opts.pickedChars.length) applyOpts({ pickedChars: [] })
    else applyOpts({ pickedChars: [...PW_DEFAULT_EXCLUDED] })
  }

  const copyHint = (
    <span className="tk-pw-copy-hint">
      <DialogIcon name="copy" size={12} />
      <span>{t('toolbox.pwClickCopy')}</span>
    </span>
  )

  const showPickReset = opts.pickedChars.length > 0 || opts.mode === 'exclude'
  const modeHint =
    opts.mode === 'include' && opts.symbols
      ? t(opts.pickedChars.length ? 'toolbox.pwModeHintInclude' : 'toolbox.pwModeHintEmpty')
      : ''

  const pwClassName = `tk-pw-text${!pw ? ' is-empty' : ''}${pw && !visible ? ' is-masked' : ''}${
    pw && pw.password.length > 32 ? ' is-long' : ''
  }${pw && pw.password.length > 56 ? ' is-xlong' : ''}`

  const renderPassword = () => {
    if (!pw) return '—'
    if (!visible) return '•'.repeat(pw.password.length)
    return Array.from(pw.password).map((ch, index) => {
      if (ch >= '0' && ch <= '9') {
        return (
          <span key={index} className="tk-pw-ch-d">
            {ch}
          </span>
        )
      }
      if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
        return <span key={index}>{ch}</span>
      }
      return (
        <span key={index} className="tk-pw-ch-s">
          {ch}
        </span>
      )
    })
  }

  const poolItems = [
    {
      key: 'upper',
      label: t('toolbox.pwUpper'),
      value: breakdown ? breakdown.upper : null,
      off: !breakdown || breakdown.upper === 0,
    },
    {
      key: 'lower',
      label: t('toolbox.pwLower'),
      value: breakdown ? breakdown.lower : null,
      off: !breakdown || breakdown.lower === 0,
    },
    {
      key: 'digits',
      label: t('toolbox.pwDigits'),
      value: breakdown ? breakdown.digits : null,
      off: !breakdown || breakdown.digits === 0,
    },
    {
      key: 'symbols',
      label:
        breakdown?.customSymbols
          ? t('toolbox.pwCustomSymbols')
          : t('toolbox.pwSymbols'),
      value: breakdown ? breakdown.symbols : null,
      off: !breakdown || breakdown.symbols === 0,
    },
  ]

  const renderListItems = (items: string[], scope: 'batch' | 'history') =>
    items.map((pwd, index) => {
      const id = `${scope}:${index}:${pwd}`
      const copied = copiedItem === id
      return (
        <li key={id}>
          <span className="tk-pw-idx">{String(index + 1).padStart(2, '0')}</span>
          <code>{pwd}</code>
          <button
            type="button"
            className={`tk-pw-copy-item${copied ? ' is-copied' : ''}`}
            aria-label={t('toolbox.pwCopyItemAria')}
            {...tipProps(copied ? t('toolbox.copied') : t('toolbox.copy'))}
            onClick={() => void copyItem(pwd, id)}
          >
            <DialogIcon name={copied ? 'check' : 'copy'} size={12} />
          </button>
        </li>
      )
    })

  const fillPercent = `${(((opts.length - 4) / 124) * 100).toFixed(1)}%`

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-pw-app">
        <aside className="tk-s2t-shell tk-s2t-side" aria-label={t('toolbox.pwCfgTitle')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-pw-side-face">
            <div className="tk-s2t-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                密
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">{t('toolbox.pwKicker')}</span>
                <h1>{t('toolbox.password')}</h1>
              </div>
              <span className="tk-pw-local-tag">
                <DialogIcon name="shield" size={11} />
                <span>{t('toolbox.pwLocal')}</span>
              </span>
            </div>

            <div className="tk-pw-side-stack">
              <div className="tk-s2t-group">
                <div className="tk-s2t-glabel">
                  <DialogIcon name="sliders" size={12} />
                  <span>{t('toolbox.pwPreset')}</span>
                  <em>PRESETS</em>
                </div>
                <div className="tk-pw-preset-wrap">
                  {PW_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`tk-pw-preset${currentPresetId === preset.id ? ' on' : ''}`}
                      aria-pressed={currentPresetId === preset.id}
                      onClick={() => applyPreset(preset.id)}
                    >
                      {t(preset.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-s2t-group">
                <div className="tk-s2t-glabel">
                  <DialogIcon name="gauge" size={12} className="tk-pw-len-ic" />
                  <span>{t('toolbox.pwLength')}</span>
                  <em>LENGTH</em>
                </div>
                <div className="tk-pw-range-row">
                  <input
                    className="tk-pw-range"
                    type="range"
                    min={4}
                    max={128}
                    value={opts.length}
                    style={{ '--fill': fillPercent } as CSSProperties}
                    aria-label={t('toolbox.pwLength')}
                    onChange={(event) => applyOpts({ length: Number(event.target.value) })}
                  />
                  <span className="tk-pw-len-badge">{opts.length}</span>
                </div>
              </div>

              <div className="tk-s2t-group">
                <div className="tk-s2t-glabel">
                  <DialogIcon name="key" size={12} />
                  <span>{t('toolbox.pwTypes')}</span>
                  <em>CHARACTERS</em>
                </div>
                <div className="tk-pw-type-grid">
                  {TYPE_META.map((item) => {
                    const on = opts[item.key]
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`tk-pw-type-tile${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleType(item.key)}
                      >
                        <span className="tk-pw-type-symbol">{item.symbol}</span>
                        <span className="tk-pw-type-text">
                          <b>{t(item.labelKey)}</b>
                          <em>{item.sub}</em>
                        </span>
                        <span className="tk-pw-type-tick" aria-hidden="true" />
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="tk-s2t-group">
                <div className="tk-s2t-glabel">
                  <DialogIcon name="shield" size={12} />
                  <span>{t('toolbox.pwAdvanced')}</span>
                  <em>ADVANCED</em>
                </div>
                <div className="tk-pw-switch-list">
                  <button
                    type="button"
                    className="tk-pw-switch-row"
                    role="switch"
                    aria-checked={opts.excludeSimilar}
                    onClick={() => applyOpts({ excludeSimilar: !opts.excludeSimilar }, true)}
                  >
                    <span className="tk-pw-switch-text">
                      <span>{t('toolbox.pwSimilar')}</span>
                      <em>il1ILO0o</em>
                    </span>
                    <span className="tk-pw-switch" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="tk-pw-switch-row"
                    role="switch"
                    aria-checked={opts.requireEach}
                    onClick={() => applyOpts({ requireEach: !opts.requireEach }, true)}
                  >
                    <span className="tk-pw-switch-text">
                      <span>{t('toolbox.pwEach')}</span>
                      <em>{t('toolbox.pwEachSub')}</em>
                    </span>
                    <span className="tk-pw-switch" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="tk-s2t-group">
                <div className="tk-s2t-glabel">
                  <DialogIcon name="dice" size={12} />
                  <span>{t('toolbox.pwCharMode')}</span>
                  <em className="tk-pw-glabel-em">
                    <span>{t('toolbox.pwExCount', { n: opts.pickedChars.length })}</span>
                    {showPickReset && (
                      <button
                        type="button"
                        className="tk-pw-link"
                        {...tipProps(
                          opts.pickedChars.length
                            ? t('toolbox.pwExClearTip')
                            : t('toolbox.pwExRestoreTip'),
                        )}
                        onClick={clearPicks}
                      >
                        {opts.pickedChars.length
                          ? t('toolbox.pwExClear')
                          : t('toolbox.pwExRestore')}
                      </button>
                    )}
                  </em>
                </div>
                <div className="tk-pw-seg" role="group" aria-label={t('toolbox.pwCharMode')}>
                  <button
                    type="button"
                    className={opts.mode === 'exclude' ? 'on' : ''}
                    aria-pressed={opts.mode === 'exclude'}
                    onClick={() => applyOpts({ mode: 'exclude' })}
                  >
                    {t('toolbox.pwExclude')}
                  </button>
                  <button
                    type="button"
                    className={opts.mode === 'include' ? 'on' : ''}
                    aria-pressed={opts.mode === 'include'}
                    onClick={() => applyOpts({ mode: 'include' })}
                  >
                    {t('toolbox.pwInclude')}
                  </button>
                </div>
                <div className="tk-pw-chips">
                  {PW_EX_CHARS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      className={`tk-pw-chip${opts.pickedChars.includes(ch) ? ' on' : ''}`}
                      aria-pressed={opts.pickedChars.includes(ch)}
                      aria-label={`${t('toolbox.pwSymbols')} ${ch}`}
                      onClick={() => togglePicked(ch)}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
                {modeHint && <p className="tk-pw-hint">{modeHint}</p>}
              </div>
            </div>

            <div className="tk-s2t-side-foot">
              <button type="button" className="tk-halo" onClick={doRegen}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <span key={spinTick} className={spinTick ? 'tk-pw-spin' : 'tk-pw-spin-idle'}>
                    <DialogIcon name="refresh" size={14} />
                  </span>
                  <span>{t('toolbox.pwRegen')}</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-s2t-right tk-pw-right">
          <section className="tk-s2t-shell tk-s2t-card tk-pw-result-card">
            <div className="tk-s2t-face tk-s2t-card-face">
              <header className="tk-s2t-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="key" size={15} />
                </span>
                <div className="tk-pw-titles">
                  <h3>{t('toolbox.pwResultTitle')}</h3>
                  <p>{t('toolbox.pwResultSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <span className="tk-pw-strength-pill" data-pw-lv={lv}>
                  <i aria-hidden="true" />
                  <span>{pw ? t(levelKey) : '—'}</span>
                </span>
              </header>

              <div className="tk-pw-result-body">
                <div className="tk-pw-wrap">
                  <div
                    className={`tk-pw-field${fieldCopied ? ' is-copied' : ''}${!pw ? ' is-error' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label={t('toolbox.pwCopyMain')}
                    onClick={() => void copyMain()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ' || event.code === 'Space') {
                        event.preventDefault()
                        event.stopPropagation()
                        void copyMain()
                      }
                    }}
                  >
                    <code className={pwClassName} aria-live="polite" aria-atomic="true">
                      {renderPassword()}
                    </code>
                    {copyHint}
                  </div>
                  {pw && (
                    <button
                      type="button"
                      className="tk-pw-vis"
                      aria-label={visible ? t('toolbox.pwHidePwd') : t('toolbox.pwShowPwd')}
                      {...tipProps({
                        text: visible ? t('toolbox.pwHidePwd') : t('toolbox.pwShowPwd'),
                        placement: 'bottom',
                      })}
                      onClick={(event) => {
                        event.stopPropagation()
                        setVisible((value) => !value)
                      }}
                    >
                      <DialogIcon name={visible ? 'eye-off' : 'eye'} size={13} />
                    </button>
                  )}
                </div>

                {error && (
                  <p className="tk-pw-error" role="alert">
                    {t(errKey(error))}
                  </p>
                )}

                <div className="tk-pw-strength-panel" data-pw-lv={lv}>
                  <div className="tk-pw-strength-head">
                    <span className="tk-pw-strength-title">{t('toolbox.pwStrength')}</span>
                    <span className="tk-pw-strength-result">
                      <b>{pw ? t(levelKey) : '—'}</b>
                      <em>
                        {t('toolbox.pwEntropyLabel')} <span>{pw ? `${pw.entropy.toFixed(1)} bit` : '—'}</span>
                      </em>
                    </span>
                  </div>
                  <div className="tk-pw-strength-bars" data-pw-lv={lv} aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <i key={i} className={pw && i <= lv ? 'on' : ''} />
                    ))}
                  </div>
                </div>

                <div className="tk-pw-metric-grid">
                  <div className="tk-pw-metric">
                    <span>{t('toolbox.pwCombos')}</span>
                    <b className="is-accent">{combosText}</b>
                  </div>
                  <div className="tk-pw-metric">
                    <span>{t('toolbox.pwPool')}</span>
                    <b>{pw ? pw.poolSize : '—'}</b>
                  </div>
                  <div className="tk-pw-metric">
                    <span>{t('toolbox.pwCrack')}</span>
                    <b>{crackText}</b>
                  </div>
                </div>

                <div className="tk-pw-pool-panel">
                  <div className="tk-pw-pool-head">
                    <span>{t('toolbox.pwPoolBreakdown')}</span>
                    <em>POOL BREAKDOWN</em>
                  </div>
                  <div className="tk-pw-pool-grid">
                    {poolItems.map((item) => (
                      <div
                        key={item.key}
                        className={`tk-pw-pool-item${item.off ? ' is-off' : ''}`}
                      >
                        <span className="tk-pw-pool-dot" aria-hidden="true" />
                        <span className="tk-pw-pool-text">
                          <em>{item.label}</em>
                          <b>
                            {item.value === null ? '—' : item.value}
                            {item.value !== null && (
                              <span> {t('toolbox.pwPoolUnit')}</span>
                            )}
                          </b>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <footer className="tk-pw-card-foot">
                <span className="tk-pw-foot-msg">
                  <kbd className="tk-pw-kbd">Space</kbd>
                  <span>{t('toolbox.pwFootHint')}</span>
                </span>
                <button
                  type="button"
                  className={`tk-pw-mini${mainCopied ? ' is-copied' : ''}`}
                  disabled={!pw}
                  onClick={() => void copyMain()}
                >
                  <DialogIcon name={mainCopied ? 'check' : 'copy'} size={12} />
                  <span>{mainCopied ? t('toolbox.copied') : t('toolbox.pwCopyMain')}</span>
                </button>
              </footer>
            </div>
          </section>

          <div className="tk-pw-cols">
            <section className="tk-s2t-shell tk-s2t-card tk-pw-list-card">
              <div className="tk-s2t-face tk-s2t-card-face">
                <header className="tk-s2t-card-head">
                  <span className="tk-s2t-card-ic">
                    <DialogIcon name="list" size={15} />
                  </span>
                  <div className="tk-pw-titles">
                    <h3>{t('toolbox.pwBatchTitle')}</h3>
                    <p>{t('toolbox.pwBatchSub')}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <label className="tk-pw-count-box">
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={count}
                      aria-label={t('toolbox.pwBatchCountAria')}
                      onChange={(event) => { setCount(event.target.value); setBatch([]) }}
                      onBlur={() => setCount(String(normalizeBatchCount(count)))}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          runBatch()
                        }
                      }}
                    />
                    <span>{t('toolbox.pwBatchUnit')}</span>
                  </label>
                  <button
                    type="button"
                    className="tk-pw-mini is-green"
                    {...tipProps({ text: t('toolbox.pwBatchTip'), placement: 'bottom' })}
                    onClick={runBatch}
                  >
                    <DialogIcon name="add" size={12} />
                    <span>{t('toolbox.pwBatchBtn')}</span>
                  </button>
                </header>
                <div className="tk-pw-list-scroll">
                  {batch.length === 0 ? (
                    <div className="tk-pw-empty">
                      {error ? t(errKey(error)) : t('toolbox.pwBatchEmptyLong')}
                    </div>
                  ) : (
                    <ul className="tk-pw-list">{renderListItems(batch, 'batch')}</ul>
                  )}
                </div>
              </div>
            </section>

            <section className="tk-s2t-shell tk-s2t-card tk-pw-list-card">
              <div className="tk-s2t-face tk-s2t-card-face">
                <header className="tk-s2t-card-head">
                  <span className="tk-s2t-card-ic">
                    <DialogIcon name="clock" size={15} />
                  </span>
                  <div className="tk-pw-titles">
                    <h3>{t('toolbox.pwHistoryTitle')}</h3>
                    <p>{t('toolbox.pwHistorySub')}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <label className="tk-pw-search-box">
                    <DialogIcon name="search" size={12} />
                    <input
                      type="search"
                      value={hq}
                      placeholder={t('toolbox.pwHistorySearchPh')}
                      aria-label={t('toolbox.pwHistorySearchPh')}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(event) => setHq(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="tk-pw-mini tk-pw-icon-btn"
                    disabled={history.length === 0}
                    aria-label={t('toolbox.pwHistoryClearTip')}
                    {...tipProps({ text: t('toolbox.pwHistoryClearTip'), placement: 'bottom' })}
                    onClick={clearHistory}
                  >
                    <DialogIcon name="trash" size={12} />
                  </button>
                </header>
                <div className="tk-pw-list-scroll">
                  {history.length === 0 ? (
                    <div className="tk-pw-empty">{t('toolbox.pwHistoryEmptyLong')}</div>
                  ) : filteredHistory.length === 0 ? (
                    <div className="tk-pw-empty">
                      {t('toolbox.pwHistoryNoMatchQuery', { q: hq.trim() })}
                    </div>
                  ) : (
                    <ul className="tk-pw-list">{renderListItems(filteredHistory, 'history')}</ul>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}