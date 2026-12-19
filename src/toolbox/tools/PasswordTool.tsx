import { useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { CopyIconButton, ClearInput, useToastCopy } from './common'
import {
  PW_EX_CHARS,
  PW_PRESETS,
  crackTimeInfo,
  entropyOf,
  formatBigParts,
  generatePassword,
  strengthOf,
  type CrackKind,
  type PasswordOptions,
  type PasswordResult,
} from './password/engine'

const DEFAULT_OPTS: PasswordOptions = {
  length: 16,
  upper: true,
  lower: true,
  digits: true,
  symbols: true,
  excludeSimilar: true,
  requireEach: true,
  mode: 'exclude',
  pickedChars: [],
}

interface PwState {
  password: string
  length: number
  poolSize: number
  entropy: number
  lv: 0 | 1 | 2 | 3
}

interface PwListItem {
  pwd: string
  pool: number
}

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

function errKey(error: 'noType' | 'onlyCleared') {
  return error === 'noType' ? 'toolbox.pwErrNoType' : 'toolbox.pwErrOnlyCleared'
}

export function PasswordTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const [opts, setOpts] = useState<PasswordOptions>(DEFAULT_OPTS)
  const [pw, setPw] = useState<PwState | null>(() => toState(generatePassword(DEFAULT_OPTS)))
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<PwListItem[]>([])
  const [batch, setBatch] = useState<PwListItem[]>([])
  const [count, setCount] = useState('5')
  const [hq, setHq] = useState('')
  const regenRef = useRef<() => void>(() => {})

  const levelKey = useMemo(() => {
    const keys = ['toolbox.pwLv0', 'toolbox.pwLv1', 'toolbox.pwLv2', 'toolbox.pwLv3'] as const
    return keys[pw?.lv ?? 0]
  }, [pw?.lv])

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
    const big = formatBigParts(Math.pow(pw.poolSize, pw.length))
    if (big.kind === 'inf') return '∞'
    if (big.kind === 'num') return String(big.n ?? '')
    if (big.kind === 'wan') return t('toolbox.pwBWan', { n: big.n ?? '' })
    if (big.kind === 'yi') return t('toolbox.pwBYi', { n: big.n ?? '' })
    if (big.kind === 'wanyi') return t('toolbox.pwBWanyi', { n: big.n ?? '' })
    return t('toolbox.pwBPow', { n: big.n ?? '', e: big.e ?? 0 })
  }, [pw, t])

  function regenerate(nextOpts: PasswordOptions, record: boolean): PwState | null {
    const result = generatePassword(nextOpts)
    if ('error' in result) {
      setError(t(errKey(result.error)))
      setPw(null)
      return null
    }
    const state = toState(result)
    if (!state) return null
    setError(null)
    setPw(state)
    if (record) {
      setHistory((prev) => [{ pwd: result.password, pool: result.poolSize }, ...prev].slice(0, 12))
    }
    return state
  }

  function applyOpts(patch: Partial<PasswordOptions>, record = false): void {
    const next = { ...opts, ...patch }
    setOpts(next)
    regenerate(next, record)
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
      pickedChars: [],
    }
    setOpts(next)
    regenerate(next, true)
  }

  regenRef.current = () => {
    regenerate(opts, true)
  }

  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== ' ' && event.code !== 'Space') return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName || ''
      if (/INPUT|TEXTAREA|SELECT|BUTTON|A/.test(tag)) return
      event.preventDefault()
      regenRef.current()
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [])

  function runBatch(): void {
    const n = Math.min(50, Math.max(1, parseInt(count, 10) || 5))
    setCount(String(n))
    const list: PwListItem[] = []
    for (let i = 0; i < n; i++) {
      const result = generatePassword(opts)
      if ('error' in result) {
        setError(t(errKey(result.error)))
        return
      }
      list.push({ pwd: result.password, pool: result.poolSize })
    }
    setBatch(list)
    setHistory((prev) => [...list.slice().reverse(), ...prev].slice(0, 12))
    globalActions.notify('ok', t('toolbox.pwBatchToast', { n }))
  }

  const filteredHistory = useMemo(() => {
    const q = hq.trim().toLowerCase()
    if (!q) return history
    return history.filter((item) => item.pwd.toLowerCase().includes(q))
  }, [history, hq])

  function togglePicked(ch: string): void {
    const next = opts.pickedChars.includes(ch)
      ? opts.pickedChars.filter((item) => item !== ch)
      : [...opts.pickedChars, ch]
    applyOpts({ pickedChars: next })
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap">
        <div className="tk-pw-layout">
          <section className="tk-card tk-pw-cfg">
            <header className="tk-card-head">
              <span className="tk-chip">
                <DialogIcon name="sliders" size={15} />
              </span>
              <div className="tk-titles">
                <h2>{t('toolbox.pwCfgTitle')}</h2>
                <p>{t('toolbox.pwDesc')}</p>
              </div>
            </header>
            <div className="tk-pw-form">
              <div className="tk-fgroup">
                <span className="tk-label">{t('toolbox.pwPreset')}</span>
                <div className="tk-pw-presets">
                  {PW_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="tk-pill-btn"
                      onClick={() => applyPreset(preset.id)}
                    >
                      {t(preset.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-fgroup">
                <div className="tk-between">
                  <span className="tk-label">{t('toolbox.pwLength')}</span>
                  <span className="tk-val">{opts.length}</span>
                </div>
                <input
                  className="tk-range"
                  type="range"
                  min={4}
                  max={128}
                  value={opts.length}
                  aria-label={t('toolbox.pwLength')}
                  onChange={(event) => applyOpts({ length: Number(event.target.value) })}
                />
              </div>

              <div className="tk-fgroup">
                <span className="tk-label">{t('toolbox.pwTypes')}</span>
                <div className="tk-pw-types">
                  <label className="tk-check">
                    <input type="checkbox" checked={opts.upper} onChange={(e) => applyOpts({ upper: e.target.checked }, true)} />
                    <span>{t('toolbox.pwUpper')}</span>
                  </label>
                  <label className="tk-check">
                    <input type="checkbox" checked={opts.lower} onChange={(e) => applyOpts({ lower: e.target.checked }, true)} />
                    <span>{t('toolbox.pwLower')}</span>
                  </label>
                  <label className="tk-check">
                    <input type="checkbox" checked={opts.digits} onChange={(e) => applyOpts({ digits: e.target.checked }, true)} />
                    <span>{t('toolbox.pwDigits')}</span>
                  </label>
                  <label className="tk-check">
                    <input type="checkbox" checked={opts.symbols} onChange={(e) => applyOpts({ symbols: e.target.checked }, true)} />
                    <span>{t('toolbox.pwSymbols')}</span>
                  </label>
                </div>
              </div>

              <div className="tk-fgroup">
                <span className="tk-label">{t('toolbox.pwAdvanced')}</span>
                <div className="tk-pw-adv">
                  <label className="tk-check">
                    <input
                      type="checkbox"
                      checked={opts.excludeSimilar}
                      onChange={(e) => applyOpts({ excludeSimilar: e.target.checked })}
                    />
                    <span>{t('toolbox.pwSimilar')}</span>
                  </label>
                  <label className="tk-check">
                    <input
                      type="checkbox"
                      checked={opts.requireEach}
                      onChange={(e) => applyOpts({ requireEach: e.target.checked })}
                    />
                    <span>{t('toolbox.pwEach')}</span>
                  </label>
                </div>
              </div>

              <div className="tk-fgroup">
                <div className="tk-between">
                  <span className="tk-label">{t('toolbox.pwCharMode')}</span>
                  <span className="tk-val">{t('toolbox.pwExCount', { n: opts.pickedChars.length })}</span>
                </div>
                <div className="tk-pw-modebar">
                  <div className="tk-seg">
                    <button
                      type="button"
                      className={opts.mode === 'exclude' ? 'on' : ''}
                      onClick={() => applyOpts({ mode: 'exclude' })}
                    >
                      {t('toolbox.pwExclude')}
                    </button>
                    <button
                      type="button"
                      className={opts.mode === 'include' ? 'on' : ''}
                      onClick={() => applyOpts({ mode: 'include' })}
                    >
                      {t('toolbox.pwInclude')}
                    </button>
                  </div>
                  {opts.pickedChars.length > 0 && (
                    <button type="button" className="tk-link" onClick={() => applyOpts({ pickedChars: [] })}>
                      {t('toolbox.pwExClear')}
                    </button>
                  )}
                </div>
                <div className="tk-pw-chips">
                  {PW_EX_CHARS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      className={`tk-pw-chip ${opts.pickedChars.includes(ch) ? 'on' : ''}`}
                      onClick={() => togglePicked(ch)}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
                <p className="tk-hint">{t(opts.mode === 'exclude' ? 'toolbox.pwExcludeHint' : 'toolbox.pwIncludeHint')}</p>
              </div>
            </div>
            <footer className="tk-card-foot tk-pw-cfg-foot">
              <span className="tk-foot-msg">{t('toolbox.pwFootnote')}</span>
              <button type="button" className="tk-btn is-primary" onClick={() => regenerate(opts, true)}>
                <DialogIcon name="refresh" size={13} />
                {t('toolbox.pwGen')}
              </button>
            </footer>
          </section>

          <div className="tk-pw-right">
            <section className="tk-card tk-pw-result">
              <header className="tk-card-head">
                <span className="tk-chip">
                  <DialogIcon name="key" size={15} />
                </span>
                <div className="tk-titles">
                  <h2>{t('toolbox.pwResultTitle')}</h2>
                </div>
                <div className="tk-head-tools">
                  <button
                    type="button"
                    className="tk-btn is-ghost is-sm"
                    onClick={() => {
                      if (!pw) {
                        globalActions.notify('err', t('toolbox.pwNoPwd'))
                        return
                      }
                      void copy(pw.password)
                    }}
                  >
                    <DialogIcon name="copy" size={13} />
                    {t('toolbox.copy')}
                  </button>
                  <button type="button" className="tk-btn is-primary is-sm" onClick={() => regenerate(opts, true)}>
                    <DialogIcon name="refresh" size={13} />
                    {t('toolbox.pwRegen')}
                  </button>
                </div>
              </header>
              <div className="tk-pw-result-body">
                <div className="tk-pw-display" aria-live="polite">
                  <code>{pw?.password || '—'}</code>
                </div>
                {error ? (
                  <div className="tk-inline-msg is-err" role="alert">
                    <DialogIcon name="warning" size={13} />
                    <span>{error}</span>
                  </div>
                ) : pw ? (
                  <>
                    <div className="tk-pw-meter" data-lv={pw.lv}>
                      <div className="tk-pw-bars" aria-hidden="true">
                        {[0, 1, 2, 3].map((i) => (
                          <i key={i} className={i <= pw.lv ? 'on' : ''} />
                        ))}
                      </div>
                      <div className="tk-pw-meta">
                        <span className="tk-pw-lv">{t(levelKey)}</span>
                        <span>{t('toolbox.pwEntropy', { n: pw.entropy.toFixed(1) })}</span>
                      </div>
                    </div>
                    <div className="tk-pw-metrics">
                      <div className="tk-pw-metric">
                        <span>{t('toolbox.pwCombos')}</span>
                        <b>{combosText}</b>
                      </div>
                      <div className="tk-pw-metric">
                        <span>{t('toolbox.pwPool')}</span>
                        <b>{pw.poolSize}</b>
                      </div>
                      <div className="tk-pw-metric">
                        <span>{t('toolbox.pwCrack')}</span>
                        <b>{crackText}</b>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            </section>

            <div className="tk-pw-cols">
              <section className="tk-card tk-pw-listcard">
                <header className="tk-card-head">
                  <span className="tk-chip">
                    <DialogIcon name="list" size={15} />
                  </span>
                  <div className="tk-titles">
                    <h2>{t('toolbox.pwBatchTitle')}</h2>
                  </div>
                  <div className="tk-head-tools">
                    <input
                      className="tk-input tk-mono is-num tk-pw-count"
                      type="number"
                      min={1}
                      max={50}
                      value={count}
                      aria-label={t('toolbox.pwBatchTitle')}
                      onChange={(event) => setCount(event.target.value)}
                      onBlur={() => setCount(String(Math.min(50, Math.max(1, parseInt(count, 10) || 5))))}
                    />
                    <button type="button" className="tk-btn is-ghost is-sm" onClick={runBatch}>
                      <DialogIcon name="add" size={12} />
                      {t('toolbox.pwBatchBtn')}
                    </button>
                  </div>
                </header>
                <div className="tk-pw-listwrap">
                  {batch.length === 0 ? (
                    <div className="tk-empty">{t('toolbox.pwBatchEmpty')}</div>
                  ) : (
                    <ul className="tk-pw-list">
                      {batch.map((item, index) => (
                        <li key={`${item.pwd}-${index}`}>
                          <code>{item.pwd}</code>
                          <CopyIconButton value={item.pwd} label={t('toolbox.copy')} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              <section className="tk-card tk-pw-listcard">
                <header className="tk-card-head">
                  <span className="tk-chip">
                    <DialogIcon name="clock" size={15} />
                  </span>
                  <div className="tk-titles">
                    <h2>{t('toolbox.pwHistoryTitle')}</h2>
                  </div>
                  <div className="tk-head-tools">
                    <ClearInput
                      className="tk-pw-search"
                      value={hq}
                      onChange={setHq}
                      placeholder={t('toolbox.pwHistorySearchPh')}
                      ariaLabel={t('toolbox.pwHistorySearchPh')}
                    />
                    <button
                      type="button"
                      className="tk-btn is-ghost is-sm"
                      disabled={history.length === 0}
                      onClick={() => {
                        setHistory([])
                        globalActions.notify('ok', t('toolbox.pwHistoryCleared'))
                      }}
                    >
                      <DialogIcon name="clear" size={12} />
                      {t('toolbox.pwHistoryClear')}
                    </button>
                  </div>
                </header>
                <div className="tk-pw-listwrap">
                  {history.length === 0 ? (
                    <div className="tk-empty">{t('toolbox.pwHistoryEmpty')}</div>
                  ) : filteredHistory.length === 0 ? (
                    <div className="tk-empty">{t('toolbox.pwHistoryNoMatch')}</div>
                  ) : (
                    <ul className="tk-pw-list">
                      {filteredHistory.map((item, index) => (
                        <li key={`${item.pwd}-${index}`}>
                          <code>{item.pwd}</code>
                          <CopyIconButton value={item.pwd} label={t('toolbox.copy')} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
