import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { runCsvJson, type CsvNest, type CsvJsonResult } from './dev/utils'

const CSV_SAMPLE = 'name,role,active\nAlice,Admin,true\nBob,Developer,false'
const JSON_SAMPLE = '[{"name":"Alice","role":"Admin","active":true},{"name":"Bob","role":"Developer","active":false}]'

const NEST_OPTIONS: Array<{ value: CsvNest; label: MsgKey }> = [
  { value: 'flat', label: 'toolbox.csvNestFlat' },
  { value: 'json', label: 'toolbox.csvNestJson' },
  { value: 'string', label: 'toolbox.csvNestString' },
]

export function CsvJsonTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [dir, setDir] = useState<'c2j' | 'j2c'>('c2j')
  const [sep, setSep] = useState(',')
  const [header, setHeader] = useState(true)
  const [nest, setNest] = useState<CsvNest>('flat')
  const [indent, setIndent] = useState(2)
  const [input, setInput] = useState('')
  const [copied, setCopied] = useState(false)

  const res: CsvJsonResult = useMemo(
    () => runCsvJson({ dir, text: input, sep, header, nest, indent }),
    [dir, input, sep, header, nest, indent],
  )
  const out = res.ok ? res.out : ''
  const hasInput = input.trim().length > 0

  const errMsg = useMemo(() => {
    if (!hasInput || res.ok) return ''
    if (res.err === 'empty') return t('toolbox.neEmptyInput')
    if (res.err === 'badSep') return t('toolbox.csvErrSep')
    if (res.err === 'noData') return t('toolbox.csvErrNoData')
    if (res.err === 'badJson') return `${t('toolbox.csvErrJson')}${res.msg ? `: ${res.msg}` : ''}`
    if (res.err === 'badType') return t('toolbox.csvErrType')
    return t('toolbox.devError')
  }, [hasInput, res, t])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const applyInput = useCallback((value: string) => {
    setInput(value)
    setCopied(false)
  }, [])

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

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
    applyInput(dir === 'c2j' ? CSV_SAMPLE : JSON_SAMPLE)
    focusInput()
  }, [applyInput, dir, focusInput])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const swap = () => {
    if (out) setInput(out)
    setDir((d) => (d === 'c2j' ? 'j2c' : 'c2j'))
    setCopied(false)
  }

  const copyOut = useCallback(async () => {
    if (!out) return
    const ok = await copy(out)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [copy, out])

  const badgeState = res.ok ? '' : hasInput ? ' is-error' : ' is-idle'
  const badgeText = res.ok
    ? `${res.n}×${res.m}`
    : hasInput
      ? t('toolbox.csvBadgeErr')
      : t('toolbox.csvBadgeWait')

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-cj-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-cj-side" aria-label={t('toolbox.csvjson')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-cj-side-face">
            <div className="tk-s2t-brand tk-cj-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                <DialogIcon name="convert" size={20} />
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">CSV · JSON</span>
                <h1>{t('toolbox.csvjson')}</h1>
              </div>
              <span className={`tk-cj-badge${badgeState}`}>{badgeText}</span>
            </div>

            <div className="tk-cj-side-body">
              <section className="tk-cj-side-group">
                <div className="tk-cj-side-title">
                  <DialogIcon name="refresh" size={13} />
                  <span>{t('toolbox.csvGroupDir')}</span>
                </div>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.csvGroupDir')}>
                  <button
                    type="button"
                    className={dir === 'c2j' ? 'on' : ''}
                    aria-pressed={dir === 'c2j'}
                    onClick={() => {
                      setDir('c2j')
                      setCopied(false)
                    }}
                  >
                    {t('toolbox.csvDirC2j')}
                  </button>
                  <button
                    type="button"
                    className={dir === 'j2c' ? 'on' : ''}
                    aria-pressed={dir === 'j2c'}
                    onClick={() => {
                      setDir('j2c')
                      setCopied(false)
                    }}
                  >
                    {t('toolbox.csvDirJ2c')}
                  </button>
                </div>
              </section>

              <section className="tk-cj-side-group">
                <div className="tk-cj-side-title">
                  <DialogIcon name="sliders" size={13} />
                  <span>{t('toolbox.csvGroupSep')}</span>
                </div>
                <Select
                  value={sep}
                  onValueChange={(next) => {
                    setSep(next)
                    setCopied(false)
                  }}
                >
                  <SelectTrigger className="tk-cj-select-trigger" aria-label={t('toolbox.csvSep')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="tk-cj-select-menu">
                    <SelectItem value=",">{t('toolbox.csvSepComma')}</SelectItem>
                    <SelectItem value=";">{t('toolbox.csvSepSemi')}</SelectItem>
                    <SelectItem value={'\t'}>{t('toolbox.csvSepTab')}</SelectItem>
                    <SelectItem value="|">{t('toolbox.csvSepPipe')}</SelectItem>
                  </SelectContent>
                </Select>

                {dir === 'c2j' ? (
                  <Select
                    value={String(indent)}
                    onValueChange={(next) => {
                      setIndent(Number(next))
                      setCopied(false)
                    }}
                  >
                    <SelectTrigger className="tk-cj-select-trigger" aria-label={t('toolbox.csvIndent')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="tk-cj-select-menu">
                      <SelectItem value="2">{t('toolbox.csvIndent2')}</SelectItem>
                      <SelectItem value="4">{t('toolbox.csvIndent4')}</SelectItem>
                      <SelectItem value="0">{t('toolbox.csvIndentNone')}</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="tk-cj-nest">
                    <span className="tk-cj-field-label">{t('toolbox.csvNest')}</span>
                    <div className="tk-s2t-region" role="group" aria-label={t('toolbox.csvNest')}>
                      {NEST_OPTIONS.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          className={nest === item.value ? 'on' : ''}
                          aria-pressed={nest === item.value}
                          onClick={() => {
                            setNest(item.value)
                            setCopied(false)
                          }}
                        >
                          {t(item.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="tk-cj-side-group tk-cj-side-opt">
                <div className="tk-cj-side-title">
                  <DialogIcon name="list" size={13} />
                  <span>{t('toolbox.csvGroupOpt')}</span>
                </div>
                <label className="tk-s2t-check tk-cj-check">
                  <span className="tk-s2t-check-text">
                    {dir === 'c2j' ? t('toolbox.csvFirstRowHeader') : t('toolbox.csvHeader')}
                  </span>
                  <input
                    type="checkbox"
                    checked={header}
                    onChange={(e) => {
                      setHeader(e.target.checked)
                      setCopied(false)
                    }}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
              </section>
            </div>

            <div className="tk-s2t-side-foot tk-cj-side-foot">
              <button type="button" className="tk-halo" onClick={swap}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="refresh" size={14} />
                  <span>{t('toolbox.csvSwap')}</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-cj-right">
          <section className="tk-s2t-shell tk-s2t-card tk-cj-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-cj-card-face">
              <header className="tk-s2t-card-head tk-cj-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="text" size={15} />
                </span>
                <div className="tk-cj-card-titles">
                  <h3>{dir === 'c2j' ? t('toolbox.csvInputCsv') : t('toolbox.csvInputJson')}</h3>
                  <p>{t('toolbox.csvInputSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-cj-actions">
                  <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                    <DialogIcon name="import" size={12} />
                    <span>{t('toolbox.paste')}</span>
                  </button>
                  <button type="button" className="tk-card-mini" onClick={fillSample}>
                    <DialogIcon name="bolt" size={12} />
                    <span>{t('toolbox.sample')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini tk-cj-icon-btn is-danger"
                    aria-label={t('toolbox.clear')}
                    {...tipProps(t('toolbox.clear'))}
                    onClick={clearInput}
                  >
                    <DialogIcon name="trash" size={12} />
                  </button>
                </div>
              </header>

              <div className="tk-cj-card-body">
                <textarea
                  ref={inputRef}
                  className="tk-cj-textarea"
                  value={input}
                  onChange={(e) => applyInput(e.target.value)}
                  placeholder={dir === 'c2j' ? t('toolbox.csvInputPhCsv') : t('toolbox.csvInputPhJson')}
                  aria-label={dir === 'c2j' ? t('toolbox.csvInputCsv') : t('toolbox.csvInputJson')}
                  spellCheck={false}
                  wrap="soft"
                />
              </div>
            </div>
          </section>

          <section className="tk-s2t-shell tk-s2t-card tk-cj-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-cj-card-face">
              <header className="tk-s2t-card-head tk-cj-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="code" size={15} />
                </span>
                <div className="tk-cj-card-titles">
                  <h3>{dir === 'c2j' ? t('toolbox.csvOutputJson') : t('toolbox.csvOutputCsv')}</h3>
                  <p>{t('toolbox.csvOutputSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <button
                  type="button"
                  className={`tk-cj-copy${copied ? ' is-copied' : ''}`}
                  disabled={!out}
                  onClick={() => void copyOut()}
                >
                  <DialogIcon name={copied ? 'check' : 'copy'} size={13} />
                  <span>{copied ? t('toolbox.copied') : t('toolbox.copy')}</span>
                </button>
              </header>

              <div className="tk-cj-card-body">
                <textarea
                  className="tk-cj-textarea"
                  readOnly
                  value={out}
                  placeholder={t('toolbox.csvOutputPh')}
                  aria-label={dir === 'c2j' ? t('toolbox.csvOutputJson') : t('toolbox.csvOutputCsv')}
                  spellCheck={false}
                  wrap="soft"
                />
              </div>

              <footer className="tk-s2t-card-foot tk-cj-card-foot">
                {!hasInput ? (
                  <span className="tk-cj-soft-badge is-idle">{t('toolbox.neEmptyInput')}</span>
                ) : res.ok ? (
                  <span className="tk-cj-soft-badge">
                    {dir === 'c2j'
                      ? t('toolbox.csvDoneJson', { n: res.n, m: res.m })
                      : t('toolbox.csvDoneCsv', { n: res.n, m: res.m })}
                  </span>
                ) : (
                  <span className="tk-cj-soft-badge is-error" role="alert">
                    {errMsg}
                  </span>
                )}
                <span className="tk-cj-foot-hint">{t('toolbox.csvLocalOnly')}</span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}