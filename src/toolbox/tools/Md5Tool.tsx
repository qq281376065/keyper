import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { MD5_MAX_BYTES, groupMd5, md5Utf8 } from './dev/md5'
import { utf8ByteLength } from './dev/encoding'

type Md5Case = 'lower' | 'upper'
type Md5Format = 'plain' | 'groups'

const SAMPLE = 'Keyper 工具箱 · MD5 转换 🚀'

const CASE_OPTIONS: Array<{ value: Md5Case; labelKey: MsgKey }> = [
  { value: 'lower', labelKey: 'toolbox.md5CaseLower' },
  { value: 'upper', labelKey: 'toolbox.md5CaseUpper' },
]

const FORMAT_OPTIONS: Array<{ value: Md5Format; labelKey: MsgKey }> = [
  { value: 'plain', labelKey: 'toolbox.md5FormatPlain' },
  { value: 'groups', labelKey: 'toolbox.md5FormatGroups' },
]

export function Md5Tool() {
  const { t } = useI18n()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [input, setInput] = useState('')
  const [caseMode, setCaseMode] = useState<Md5Case>('lower')
  const [format, setFormat] = useState<Md5Format>('plain')
  const [live, setLive] = useState(true)
  const [manual, setManual] = useState<string | null>(null)
  const [autoHash, setAutoHash] = useState('')
  const [copied, setCopied] = useState(false)

  const bytes = useMemo(() => utf8ByteLength(input), [input])
  const tooLarge = bytes > MD5_MAX_BYTES
  const hasInput = input !== ''
  const debounced = hasInput && !tooLarge

  useEffect(() => {
    if (!live) return
    if (!debounced) {
      setAutoHash('')
      return
    }
    const timer = window.setTimeout(() => setAutoHash(md5Utf8(input)), 120)
    return () => window.clearTimeout(timer)
  }, [input, live, debounced])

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
    setCopied(false)
  }, [])

  const hashRaw = live ? manual ?? autoHash : manual ?? ''
  const stale = !live && hasInput && !tooLarge && !manual
  const hash = tooLarge || stale ? '' : hashRaw
  const displayHash = caseMode === 'upper' ? hash.toUpperCase() : hash
  const canCopy = !!(hash && !tooLarge && !stale)

  const statusKind: 'ok' | 'err' | 'idle' = !hasInput ? 'idle' : tooLarge ? 'err' : stale ? 'idle' : 'ok'
  const statusText = !hasInput
    ? t('toolbox.md5StatusIdle')
    : tooLarge
      ? t('toolbox.md5StatusTooLarge')
      : stale
        ? t('toolbox.md5StatusPending')
        : t('toolbox.md5StatusDone')

  const caseLabel = t(caseMode === 'upper' ? 'toolbox.md5CaseUpperLabel' : 'toolbox.md5CaseLowerLabel')
  const fmtLabel = t(format === 'groups' ? 'toolbox.md5FormatGroupsLabel' : 'toolbox.md5FormatPlainLabel')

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
    globalActions.notify('ok', t('toolbox.md5SampleLoaded'))
  }, [applyInput, focusInput, t])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const computeNow = useCallback(() => {
    if (input === '') {
      globalActions.notify('err', t('toolbox.md5NeedInput'))
      return
    }
    if (tooLarge) {
      setManual(null)
      globalActions.notify('err', t('toolbox.md5TooLargeToast'))
      return
    }
    setManual(md5Utf8(input))
    globalActions.notify('ok', t('toolbox.md5UpdatedToast'))
  }, [input, tooLarge, t])

  const changeLive = useCallback(
    (checked: boolean) => {
      setLive(checked)
      if (checked) {
        setManual(null)
        if (input !== '' && !tooLarge) setAutoHash(md5Utf8(input))
      } else {
        setManual(input !== '' && !tooLarge ? md5Utf8(input) : null)
      }
    },
    [input, tooLarge],
  )

  const copyOut = useCallback(async () => {
    if (!hash) return
    const ok = await copyText(caseMode === 'upper' ? hash.toUpperCase() : hash)
    if (!ok) {
      globalActions.notify('err', t('toolbox.copyFailed'))
      return
    }
    globalActions.notify('ok', t('toolbox.md5CopiedToast'))
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [hash, caseMode, t])

  const inputTitle = t('toolbox.md5InputTitle')
  const outputTitle = t('toolbox.md5OutputTitle')
  const charsN = t('toolbox.encCharsN', { n: input.length })
  const bytesN = t('toolbox.encBytesN', { n: bytes })

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-b64-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-b64-side" aria-label={t('toolbox.md5')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-b64-side-face">
            <div className="tk-s2t-brand tk-b64-brand">
              <span className="tk-s2t-mark">MD5</span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">HASH / 128 BIT</span>
                <h1>{t('toolbox.md5')}</h1>
              </div>
            </div>

            <div className="tk-b64-side-body">
              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5GroupCase')}</span>
                  <em>CASE</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.md5GroupCase')}>
                  {CASE_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={caseMode === item.value ? 'on' : ''}
                      aria-pressed={caseMode === item.value}
                      onClick={() => setCaseMode(item.value)}
                    >
                      {t(item.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5GroupFormat')}</span>
                  <em>FORMAT</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.md5GroupFormat')}>
                  {FORMAT_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={format === item.value ? 'on' : ''}
                      aria-pressed={format === item.value}
                      onClick={() => setFormat(item.value)}
                    >
                      {t(item.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-divider" aria-hidden="true" />

              <div className="tk-b64-switches" role="group" aria-label={t('toolbox.md5GroupOptions')}>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.md5OptLive')}</span>
                  <input type="checkbox" checked={live} onChange={(e) => changeLive(e.target.checked)} />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
              </div>

              <div className="tk-b64-rule-tip">
                <strong>{t('toolbox.md5RuleTitle')}</strong>
                <span className="tk-b64-rule-text">{t('toolbox.md5RuleText')}</span>
                <span className="tk-b64-rule-example">{t('toolbox.md5RuleExample')}</span>
              </div>

              <div className="tk-b64-stats" role="group" aria-label={t('toolbox.encGroupStats')}>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.md5StatChars')}</small>
                  <b>{charsN}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.md5StatBytes')}</small>
                  <b>{bytesN}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.md5StatLength')}</small>
                  <b>{t('toolbox.md5LengthValue')}</b>
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-b64-side-foot">
              <button type="button" className="tk-halo" onClick={computeNow}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="shield" size={14} />
                  <span>{t('toolbox.md5Compute')}</span>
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
                    <span className="tk-b64-title-sub">{t('toolbox.md5InputSub')}</span>
                  </div>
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
                      computeNow()
                    }
                  }}
                  placeholder={t('toolbox.md5InputPh')}
                  spellCheck={false}
                  aria-label={t('toolbox.md5InputAria')}
                />
                <div className="tk-b64-well-foot">
                  <span className="tk-b64-shortcut">
                    <kbd>Ctrl</kbd>
                    <span>+</span>
                    <kbd>Enter</kbd>
                    <span>{t('toolbox.md5ShortcutCompute')}</span>
                  </span>
                  <span className="tk-b64-foot-stat">
                    <span>{t('toolbox.md5InputStatPrefix')}</span>
                    <b>{charsN}</b>
                    <span>·</span>
                    <b>{bytesN}</b>
                  </span>
                </div>
              </div>
            </div>
          </section>

          <div className="tk-b64-flow">
            <span className="tk-b64-flow-line" />
            <span className="tk-b64-flow-tag">{`${t('toolbox.md5FlowTag')} · ${live ? 'LIVE' : 'MANUAL'}`}</span>
            <span className="tk-b64-flow-orb" aria-hidden="true">
              <DialogIcon name="hash" size={15} />
            </span>
            <span className="tk-b64-flow-tag">128 BIT</span>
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
                    <h3>{outputTitle}</h3>
                    <span className="tk-b64-title-sub">{t('toolbox.md5OutputSub')}</span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-head-badges">
                  <span
                    className={`tk-b64-status is-${statusKind}`}
                    role={statusKind === 'err' ? 'alert' : 'status'}
                    aria-live={statusKind === 'err' ? 'assertive' : 'polite'}
                  >
                    <i />
                    <span>{statusText}</span>
                  </span>
                  <span className="tk-b64-format">HEX</span>
                </div>
              </header>

              <div className="tk-b64-well is-out">
                <div className="tk-b64-well-body tk-b64-md5-body">
                  <code className="tk-b64-md5-value">
                    {tooLarge ? (
                      <span className="tk-md5-placeholder is-error">{t('toolbox.md5TooLargeOut')}</span>
                    ) : stale ? (
                      <span className="tk-md5-placeholder">{t('toolbox.md5Stale')}</span>
                    ) : !displayHash ? (
                      <span className="tk-md5-placeholder">{t('toolbox.md5Placeholder')}</span>
                    ) : format === 'groups' ? (
                      <span className="tk-md5-groups">
                        {groupMd5(displayHash).map((part) => (
                          <span key={part} className="tk-md5-group">
                            {part}
                          </span>
                        ))}
                      </span>
                    ) : (
                      displayHash
                    )}
                  </code>
                </div>
                <div className="tk-b64-well-foot is-result">
                  <div className="tk-b64-chips">
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipCase')}</span>
                      <b>{caseLabel}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipFormat')}</span>
                      <b>{fmtLabel}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipEncoding')}</span>
                      <b>HEX</b>
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`tk-b64-copy${copied ? ' is-copied' : ''}`}
                    disabled={!canCopy}
                    onClick={() => void copyOut()}
                  >
                    <span>{copied ? t('toolbox.copied') : t('toolbox.md5Copy')}</span>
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

export default Md5Tool