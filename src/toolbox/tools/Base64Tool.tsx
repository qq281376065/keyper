import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { useIncomingText } from './bridge'
import { DevDownloadButton, DevSendMenu } from './dev/ui'
import { runBase64, type Base64Options, type DevBytesFormat, type DevCharset } from './dev/utils'

const SAMPLE = 'Hello, Keyper!\n你好，世界 🌍'

const MODE_OPTIONS: Array<{ value: Base64Options['mode']; labelKey: MsgKey }> = [
  { value: 'encode', labelKey: 'toolbox.b64ModeEncode' },
  { value: 'decode', labelKey: 'toolbox.b64ModeDecode' },
  { value: 'auto', labelKey: 'toolbox.b64ModeAuto' },
]

const FORMAT_OPTIONS: Array<{ value: DevBytesFormat; label: string }> = [
  { value: 'base64', label: 'Base64' },
  { value: 'hex', label: 'Hex' },
]

const WRAP_OPTIONS: Array<{ value: 0 | 64 | 76; labelKey?: MsgKey; label?: string }> = [
  { value: 0, labelKey: 'toolbox.b64WrapNone' },
  { value: 64, label: '64' },
  { value: 76, label: '76' },
]

export function Base64Tool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const errorText = (key: string): string => {
    if (key === 'empty') return t('toolbox.b64ErrEmpty')
    if (key === 'badBase64') return t('toolbox.b64ErrBad')
    if (key === 'badHex') return t('toolbox.b64ErrBadHex')
    if (key === 'gbkEncode') return t('toolbox.b64ErrGbk')
    return t('toolbox.b64ErrUnknown')
  }

  const [input, setInput] = useState('')
  const [mode, setMode] = useState<Base64Options['mode']>('encode')
  const [format, setFormat] = useState<DevBytesFormat>('base64')
  const [charset, setCharset] = useState<DevCharset>('utf-8')
  const [wrap, setWrap] = useState<0 | 64 | 76>(0)
  const [urlSafe, setUrlSafe] = useState(false)
  const [noPadding, setNoPadding] = useState(false)
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(true)
  const [live, setLive] = useState(true)
  const [manual, setManual] = useState<ReturnType<typeof runBase64> | null>(null)
  const [copied, setCopied] = useState(false)

  const opts = useMemo<Base64Options>(
    () => ({ mode, format, charset, wrap, urlSafe, noPadding, ignoreWhitespace }),
    [mode, format, charset, wrap, urlSafe, noPadding, ignoreWhitespace],
  )

  const auto = useMemo(() => runBase64(input, opts), [input, opts])
  const res = live ? auto : manual
  const out = res?.ok ? res.out : ''
  const hasInput = input.trim().length > 0
  const ratio = res?.ok ? (res.bytesIn ? Math.round((res.bytesOut / res.bytesIn) * 100) : 0) : null

  const statusKind: 'ok' | 'err' | 'idle' = !hasInput ? 'idle' : res?.ok ? 'ok' : res ? 'err' : 'idle'
  const statusText = !hasInput
    ? t('toolbox.b64Idle')
    : res?.ok
      ? res.mode === 'encode'
        ? t('toolbox.b64DoneEncode')
        : t('toolbox.b64DoneDecode')
      : res
        ? errorText(res.error || 'failed')
        : t('toolbox.b64Pending')

  const inputTitle = mode === 'decode' ? t('toolbox.b64DecodeInput') : t('toolbox.b64InputTitle')
  const inputSub = mode === 'decode' ? t('toolbox.b64DecodeInputSub') : t('toolbox.b64InputSub')
  const flowDir = mode === 'decode' ? 'DECODE' : mode === 'auto' ? 'AUTO' : 'ENCODE'
  const flowTag = `${flowDir} · ${live ? 'LIVE' : 'MANUAL'}`

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const applyInput = useCallback((value: string) => {
    setInput(value)
    setManual(null)
  }, [])

  const receiveText = useCallback(
    (text: string) => {
      setInput(text)
      setManual(null)
      window.setTimeout(() => inputRef.current?.focus(), 0)
      globalActions.notify('ok', t('toolbox.receivedText', { name: t('toolbox.base64') }))
    },
    [t],
  )
  useIncomingText('base64', receiveText)

  const convertNow = useCallback(() => {
    setManual(runBase64(input, opts))
  }, [input, opts])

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
    applyInput(SAMPLE)
    focusInput()
  }, [applyInput, focusInput])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const swap = useCallback(() => {
    if (!out) return
    const nextMode: Base64Options['mode'] =
      mode === 'encode' ? 'decode' : mode === 'decode' ? 'encode' : mode
    setInput(out)
    setMode(nextMode)
    setManual(live ? null : runBase64(out, { ...opts, mode: nextMode }))
    focusInput()
  }, [out, mode, live, opts, focusInput])

  const copyOut = useCallback(async () => {
    if (!out) return
    const ok = await copy(out)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [copy, out])

  const changeLive = useCallback(
    (checked: boolean) => {
      setLive(checked)
      setManual(checked ? null : auto)
    },
    [auto],
  )

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-b64-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-b64-side" aria-label={t('toolbox.base64')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-b64-side-face">
            <div className="tk-s2t-brand tk-b64-brand">
              <span className="tk-s2t-mark">64</span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">ENCODE / DECODE</span>
                <h1>{t('toolbox.base64')}</h1>
              </div>
            </div>

            <div className="tk-b64-side-body">
              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.b64GroupMode')}</span>
                  <em>MODE</em>
                </span>
                <div
                  className="tk-s2t-pair tk-b64-pair-3"
                  role="group"
                  aria-label={t('toolbox.b64GroupMode')}
                >
                  {MODE_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={mode === item.value ? 'on' : ''}
                      aria-pressed={mode === item.value}
                      onClick={() => {
                        setMode(item.value)
                        setManual(null)
                      }}
                    >
                      {t(item.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.b64GroupFormat')}</span>
                  <em>FORMAT</em>
                </span>
                <div
                  className="tk-s2t-region tk-b64-region-2"
                  role="group"
                  aria-label={t('toolbox.b64GroupFormat')}
                >
                  {FORMAT_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={format === item.value ? 'on' : ''}
                      aria-pressed={format === item.value}
                      onClick={() => {
                        setFormat(item.value)
                        setManual(null)
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-group">
                <label className="tk-b64-glabel" htmlFor="tk-b64-charset">
                  <span>{t('toolbox.b64Charset')}</span>
                  <em>CHARSET</em>
                </label>
                <span className="tk-b64-select-wrap">
                  <select
                    id="tk-b64-charset"
                    className="tk-b64-select"
                    aria-label={t('toolbox.b64GroupCharset')}
                    value={charset}
                    onChange={(e) => {
                      setCharset(e.target.value as DevCharset)
                      setManual(null)
                    }}
                  >
                    <option value="utf-8">UTF-8</option>
                    <option value="utf-16le">UTF-16LE</option>
                    <option value="latin1">Latin-1</option>
                    <option value="gbk">GBK</option>
                  </select>
                </span>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.b64GroupWrap')}</span>
                  <em>WRAP</em>
                </span>
                <div
                  className="tk-s2t-region"
                  role="group"
                  aria-label={t('toolbox.b64GroupWrap')}
                >
                  {WRAP_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={wrap === item.value ? 'on' : ''}
                      aria-pressed={wrap === item.value}
                      onClick={() => {
                        setWrap(item.value)
                        setManual(null)
                      }}
                    >
                      {item.label ?? t(item.labelKey || 'toolbox.b64WrapNone')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-divider" aria-hidden="true" />

              <div className="tk-b64-switches" role="group" aria-label={t('toolbox.b64GroupOpt')}>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.b64OptUrlSafe')}</span>
                  <input
                    type="checkbox"
                    checked={urlSafe}
                    onChange={(e) => {
                      setUrlSafe(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.b64OptNoPad')}</span>
                  <input
                    type="checkbox"
                    checked={noPadding}
                    onChange={(e) => {
                      setNoPadding(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.b64OptIgnore')}</span>
                  <input
                    type="checkbox"
                    checked={ignoreWhitespace}
                    onChange={(e) => {
                      setIgnoreWhitespace(e.target.checked)
                      setManual(null)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.b64OptLive')}</span>
                  <input
                    type="checkbox"
                    checked={live}
                    onChange={(e) => changeLive(e.target.checked)}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
              </div>

              <div className="tk-b64-stats" role="group" aria-label={t('toolbox.b64GroupStats')}>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.b64StatIn')}</small>
                  <b>{res?.ok ? res.bytesIn : '—'}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.b64StatOut')}</small>
                  <b>{res?.ok ? res.bytesOut : '—'}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.b64StatRatio')}</small>
                  <b>{ratio === null ? '—' : `${ratio}%`}</b>
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-b64-side-foot">
              <button type="button" className="tk-halo" onClick={convertNow}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <span>{t('toolbox.b64Convert')}</span>
                  <DialogIcon name="arrow-right" size={14} />
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-s2t-right tk-b64-right">
          <section className="tk-s2t-shell tk-s2t-card tk-b64-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-b64-card-face">
              <header className="tk-s2t-card-head tk-b64-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="text" size={15} />
                </span>
                <div className="tk-b64-card-titles">
                  <div className="tk-b64-card-title-row">
                    <span className="tk-b64-num">01</span>
                    <h3>{inputTitle}</h3>
                  </div>
                  <p>{inputSub}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-tools">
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

              <div className="tk-b64-well">
                <textarea
                  ref={inputRef}
                  className="tk-b64-textarea"
                  value={input}
                  onChange={(e) => applyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault()
                      convertNow()
                    }
                  }}
                  placeholder={t('toolbox.b64InputPh')}
                  spellCheck={false}
                  aria-label={inputTitle}
                />
                <div className="tk-b64-well-foot">
                  <span>{t('toolbox.b64Support')}</span>
                  <span className="tk-b64-foot-stat">
                    {t('toolbox.b64StatIn')}{' '}
                    <b>{res?.ok ? res.bytesIn : '—'}</b>
                  </span>
                </div>
              </div>
            </div>
          </section>

          <div className="tk-b64-flow">
            <span className="tk-b64-flow-line" />
            <span className="tk-b64-flow-tag">{flowTag}</span>
            <button
              type="button"
              className="tk-b64-swap"
              disabled={!out}
              onClick={swap}
              aria-label={t('toolbox.b64Swap')}
              {...tipProps(t('toolbox.b64Swap'))}
            >
              <DialogIcon name="convert" size={15} />
            </button>
            <span className="tk-b64-flow-tag is-optional">CTRL ↵</span>
            <span className="tk-b64-flow-line" />
          </div>

          <section className="tk-s2t-shell tk-s2t-card tk-b64-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-b64-card-face">
              <header className="tk-s2t-card-head tk-b64-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="document" size={15} />
                </span>
                <div className="tk-b64-card-titles">
                  <div className="tk-b64-card-title-row">
                    <span className="tk-b64-num">02</span>
                    <h3>{t('toolbox.b64OutputTitle')}</h3>
                  </div>
                  <p>{t('toolbox.b64OutputSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-head-badges">
                  <span
                    className={`tk-b64-status is-${statusKind}`}
                    role={statusKind === 'err' ? 'alert' : 'status'}
                  >
                    <i />
                    <span>{statusText}</span>
                  </span>
                  <span className="tk-b64-format">{format.toUpperCase()}</span>
                </div>
              </header>

              <div className="tk-b64-well is-out">
                <textarea
                  className="tk-b64-textarea"
                  value={out}
                  readOnly
                  spellCheck={false}
                  placeholder={t('toolbox.b64OutputPh')}
                  aria-label={t('toolbox.b64OutputTitle')}
                />
                <div className="tk-b64-well-foot is-result">
                  <div className="tk-b64-chips">
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.b64StatIn')}</span>
                      <b>{res?.ok ? res.bytesIn : '—'}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.b64StatOut')}</span>
                      <b>{res?.ok ? res.bytesOut : '—'}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.b64StatRatio')}</span>
                      <b>{ratio === null ? '—' : `${ratio}%`}</b>
                    </span>
                  </div>
                  <div className="tk-md5-out-actions">
                    <DevSendMenu
                      value={out}
                      targets={[
                        { id: 'md5', label: t('toolbox.md5') },
                        { id: 'encoding', label: t('toolbox.encoding') },
                      ]}
                      disabled={!out}
                    />
                    <DevDownloadButton
                      value={out}
                      filename={`keyper-base64.${format === 'hex' ? 'hex' : 'txt'}`}
                      label={t('toolbox.exportFile')}
                      disabled={!out}
                    />
                    <button
                      type="button"
                      className={`tk-b64-copy${copied ? ' is-copied' : ''}`}
                      disabled={!out}
                      onClick={() => void copyOut()}
                    >
                      <span>{copied ? t('toolbox.copied') : t('toolbox.b64CopyResult')}</span>
                      <DialogIcon name={copied ? 'check' : 'copy'} size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}