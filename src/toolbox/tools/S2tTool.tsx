import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { convertS2t, isS2X, type S2tDirection } from './s2t/engine'

const SAMPLE_S2X = '这个软件的服务器内存占用有点高，我们需要优化数据库查询，并检查网络连接和文件权限。'
const SAMPLE_X2S = '這個軟體的伺服器記憶體佔用有點高，我們需要最佳化資料庫查詢，並檢查網路連線與檔案權限。'

type DirMeta = {
  id: S2tDirection
  labelKey: MsgKey
  descKey: MsgKey
  s2x: boolean
}

const DIR_META: DirMeta[] = [
  { id: 's2t', labelKey: 'toolbox.s2tDirS2t', descKey: 'toolbox.s2tDirDescS2t', s2x: true },
  { id: 's2tw', labelKey: 'toolbox.s2tDirS2tw', descKey: 'toolbox.s2tDirDescS2tw', s2x: true },
  { id: 's2hk', labelKey: 'toolbox.s2tDirS2hk', descKey: 'toolbox.s2tDirDescS2hk', s2x: true },
  { id: 't2s', labelKey: 'toolbox.s2tDirT2s', descKey: 'toolbox.s2tDirDescT2s', s2x: false },
  { id: 'tw2s', labelKey: 'toolbox.s2tDirTw2s', descKey: 'toolbox.s2tDirDescTw2s', s2x: false },
  { id: 'hk2s', labelKey: 'toolbox.s2tDirHk2s', descKey: 'toolbox.s2tDirDescHk2s', s2x: false },
]

const SWITCHES: {
  key: 'live' | 'terms' | 'hl' | 'quotes' | 'clean'
  icon: DialogIconName
  labelKey: MsgKey
}[] = [
  { key: 'live', icon: 'bolt', labelKey: 'toolbox.s2tLive' },
  { key: 'terms', icon: 'convert', labelKey: 'toolbox.s2tTerms' },
  { key: 'hl', icon: 'list', labelKey: 'toolbox.s2tHl' },
  { key: 'quotes', icon: 'text', labelKey: 'toolbox.s2tQuotes' },
  { key: 'clean', icon: 'clear', labelKey: 'toolbox.s2tClean' },
]

function highlightOutput(input: string, output: string) {
  const src = Array.from(input)
  const dst = Array.from(output)
  return dst.map((ch, index) => {
    const same = src[index] === ch
    return same ? (
      <span key={index}>{ch}</span>
    ) : (
      <mark className="tk-mark" key={index}>
        {ch}
      </mark>
    )
  })
}

export function S2tTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const gutterInRef = useRef<HTMLDivElement | null>(null)
  const gutterOutRef = useRef<HTMLDivElement | null>(null)
  const outRef = useRef<HTMLDivElement | null>(null)
  const dirBoxRef = useRef<HTMLDivElement | null>(null)
  const dirTriggerRef = useRef<HTMLButtonElement | null>(null)

  const [input, setInput] = useState('')
  const [dir, setDir] = useState<S2tDirection>('s2t')
  const [live, setLive] = useState(true)
  const [terms, setTerms] = useState(true)
  const [hl, setHl] = useState(false)
  const [quotes, setQuotes] = useState(false)
  const [clean, setClean] = useState(false)
  const [protect, setProtect] = useState('')
  const [result, setResult] = useState<{ text: string; changed: number; source: string } | null>(null)
  const [dirOpen, setDirOpen] = useState(false)
  const [dirMenu, setDirMenu] = useState<{ top: number; left: number; width: number } | null>(null)

  const switchValues = { live, terms, hl, quotes, clean }
  const switchSetters = {
    live: setLive,
    terms: setTerms,
    hl: setHl,
    quotes: setQuotes,
    clean: setClean,
  }

  const opts = useMemo(
    () => ({ terms, quotes, clean, protect }),
    [terms, quotes, clean, protect],
  )

  const runWith = useCallback(
    (source: string, direction: S2tDirection, options: typeof opts) => {
      const r = convertS2t(source, direction, options)
      setResult({ ...r, source })
      return r
    },
    [],
  )

  const convertNow = useCallback(() => {
    runWith(input, dir, opts)
  }, [runWith, input, dir, opts])

  useEffect(() => {
    if (!live) return
    const timer = window.setTimeout(() => {
      runWith(input, dir, opts)
    }, 50)
    return () => window.clearTimeout(timer)
  }, [live, input, dir, opts, runWith])

  useEffect(() => {
    if (!dirOpen) return
    const onDown = (event: MouseEvent) => {
      if (dirBoxRef.current && !dirBoxRef.current.contains(event.target as Node)) setDirOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDirOpen(false)
    }
    const onResize = () => setDirOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [dirOpen])

  function toggleDirMenu() {
    if (dirOpen) {
      setDirOpen(false)
      return
    }
    const r = dirTriggerRef.current?.getBoundingClientRect()
    if (!r) return
    const panelH = 326
    let top = r.bottom + 6
    if (top + panelH > window.innerHeight - 8) top = Math.max(8, r.top - panelH - 6)
    setDirMenu({ top, left: r.left, width: r.width })
    setDirOpen(true)
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      setInput(text)
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }

  const resultText = result?.text || ''
  const inStat = input.length
  const outStat = resultText.length
  const diffStat = result?.changed ?? 0
  const inLines = Math.max(1, input.split('\n').length)
  const outLines = Math.max(1, resultText.split('\n').length)
  const currentDir = DIR_META.find((item) => item.id === dir) || DIR_META[0]

  function dirLabel(d: S2tDirection): string {
    const meta = DIR_META.find((item) => item.id === d) || DIR_META[0]
    return t(meta.labelKey)
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app">
        <aside className="tk-card tk-s2t-side" aria-label={t('toolbox.s2tOptionsTitle')}>
          <div className="tk-s2t-brand">
            <div className="tk-s2t-logo" aria-hidden="true">
              <DialogIcon name="convert" size={20} />
            </div>
            <div className="tk-s2t-brand-text">
              <h2>{t('toolbox.s2t')}</h2>
              <span>{t('toolbox.s2tDesc')}</span>
            </div>
          </div>

          <div className="tk-s2t-side-scroll">
            <div className="tk-s2t-group">
              <div className="tk-s2t-gtitle">
                <DialogIcon name="convert" size={13} />
                {t('toolbox.s2tDir')}
              </div>
              <div className="tk-s2t-dirbox" ref={dirBoxRef}>
                <button
                  type="button"
                  ref={dirTriggerRef}
                  className={`tk-s2t-dir-trigger${dirOpen ? ' is-open' : ''}`}
                  aria-haspopup="listbox"
                  aria-expanded={dirOpen}
                  onClick={toggleDirMenu}
                >
                  <span className="tk-s2t-dir-ico">
                    <DialogIcon name={isS2X(dir) ? 'arrow-right' : 'arrow-left'} size={15} />
                  </span>
                  <span className="tk-s2t-dir-text">
                    <b>{dirLabel(dir)}</b>
                    <small>{t(currentDir.descKey)}</small>
                  </span>
                  <span className="tk-s2t-dir-arrow">
                    <DialogIcon name="chevron-down" size={14} />
                  </span>
                </button>
                {dirOpen && dirMenu && (
                  <div
                    className="tk-s2t-dir-panel"
                    role="listbox"
                    style={{ top: dirMenu.top, left: dirMenu.left, width: dirMenu.width }}
                  >
                    <div className="tk-s2t-dir-glabel">{t('toolbox.s2tGroupS2x')}</div>
                    {DIR_META.filter((item) => item.s2x).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={dir === item.id}
                        className={`tk-s2t-dir-opt${dir === item.id ? ' is-active' : ''}`}
                        onClick={() => {
                          setDir(item.id)
                          setDirOpen(false)
                        }}
                      >
                        <span className="tk-s2t-dir-opt-ico">
                          <DialogIcon name="arrow-right" size={13} />
                        </span>
                        <span className="tk-s2t-dir-opt-main">
                          <b>{t(item.labelKey)}</b>
                          <small>{t(item.descKey)}</small>
                        </span>
                        {dir === item.id && (
                          <span className="tk-s2t-dir-check">
                            <DialogIcon name="check" size={14} />
                          </span>
                        )}
                      </button>
                    ))}
                    <div className="tk-s2t-dir-glabel">{t('toolbox.s2tGroupX2s')}</div>
                    {DIR_META.filter((item) => !item.s2x).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={dir === item.id}
                        className={`tk-s2t-dir-opt${dir === item.id ? ' is-active' : ''}`}
                        onClick={() => {
                          setDir(item.id)
                          setDirOpen(false)
                        }}
                      >
                        <span className="tk-s2t-dir-opt-ico">
                          <DialogIcon name="arrow-left" size={13} />
                        </span>
                        <span className="tk-s2t-dir-opt-main">
                          <b>{t(item.labelKey)}</b>
                          <small>{t(item.descKey)}</small>
                        </span>
                        {dir === item.id && (
                          <span className="tk-s2t-dir-check">
                            <DialogIcon name="check" size={14} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-gtitle">
                <DialogIcon name="sliders" size={13} />
                {t('toolbox.s2tGroupOpt')}
              </div>
              {SWITCHES.map((item) => (
                <label className="tk-s2t-switch-row" key={item.key}>
                  <span className="tk-s2t-switch-label">
                    <DialogIcon name={item.icon} size={15} />
                    {t(item.labelKey)}
                  </span>
                  <input
                    type="checkbox"
                    checked={switchValues[item.key]}
                    onChange={(event) => switchSetters[item.key](event.target.checked)}
                  />
                  <i className="sw" />
                </label>
              ))}
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-gtitle">
                <DialogIcon name="shield" size={13} />
                {t('toolbox.s2tProtect')}
                <em>{t('toolbox.s2tProtectEm')}</em>
              </div>
              <input
                className="tk-input"
                value={protect}
                onChange={(event) => setProtect(event.target.value)}
                placeholder={t('toolbox.s2tProtectPh')}
                spellCheck={false}
              />
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-gtitle">
                <DialogIcon name="chart" size={13} />
                {t('toolbox.s2tGroupStats')}
              </div>
              <div className="tk-s2t-stats">
                <div className="tk-s2t-stat">
                  <b>{inStat}</b>
                  <span>{t('toolbox.s2tStatIn')}</span>
                </div>
                <div className="tk-s2t-stat">
                  <b>{outStat}</b>
                  <span>{t('toolbox.s2tStatOut')}</span>
                </div>
                <div className="tk-s2t-stat">
                  <b>{diffStat}</b>
                  <span>{t('toolbox.s2tStatDiff')}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="tk-s2t-actions">
            <button type="button" className="tk-btn is-primary tk-s2t-convert" onClick={convertNow}>
              <DialogIcon name="bolt" size={15} />
              {t('toolbox.s2tConvert')}
            </button>
          </div>
        </aside>

        <div className="tk-s2t-panels">
          <section className="tk-card tk-s2t-panel">
            <header className="tk-s2t-panel-head">
              <span className="tk-s2t-dot" />
              <h3>{t('toolbox.s2tInputTitle')}</h3>
              <span className="tk-s2t-spacer" />
              <button
                type="button"
                className="tk-btn is-sm tk-s2t-mini"
                onClick={() => {
                  areaRef.current?.focus()
                  areaRef.current?.select()
                }}
              >
                <DialogIcon name="check" size={13} />
                {t('toolbox.s2tSelectAll')}
              </button>
              <button type="button" className="tk-btn is-sm tk-s2t-mini" onClick={() => void paste()}>
                <DialogIcon name="import" size={13} />
                {t('toolbox.paste')}
              </button>
              <button
                type="button"
                className="tk-btn is-sm tk-s2t-mini"
                onClick={() => setInput(isS2X(dir) ? SAMPLE_S2X : SAMPLE_X2S)}
              >
                <DialogIcon name="document" size={13} />
                {t('toolbox.sample')}
              </button>
              <button
                type="button"
                className="tk-btn is-sm tk-s2t-mini is-danger"
                onClick={() => {
                  setInput('')
                  setResult(null)
                }}
              >
                <DialogIcon name="trash" size={13} />
                {t('toolbox.clear')}
              </button>
            </header>
            <div className="tk-s2t-panel-body">
              <div className="tk-gutter tk-s2t-gutter" ref={gutterInRef} aria-hidden="true">
                {Array.from({ length: inLines }, (_, index) => (
                  <span key={index}>{index + 1}</span>
                ))}
              </div>
              <textarea
                ref={areaRef}
                className="tk-s2t-ta"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onScroll={(event) => {
                  if (gutterInRef.current) gutterInRef.current.scrollTop = event.currentTarget.scrollTop
                }}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault()
                    convertNow()
                  }
                }}
                placeholder={t('toolbox.s2tInputPh')}
                spellCheck={false}
                aria-label={t('toolbox.s2tInputTitle')}
              />
            </div>
          </section>

          <section className="tk-card tk-s2t-panel">
            <header className="tk-s2t-panel-head">
              <span className="tk-s2t-dot is-out" />
              <h3>{t('toolbox.s2tOutputTitle')}</h3>
              <span className="tk-dir-pill">
                <DialogIcon name={isS2X(dir) ? 'arrow-right' : 'arrow-left'} size={12} />
                {dirLabel(dir)}
              </span>
              <span className="tk-s2t-spacer" />
              <button
                type="button"
                className="tk-btn is-sm tk-s2t-mini"
                disabled={!resultText}
                onClick={() => {
                  setInput(resultText)
                  runWith(resultText, dir, opts)
                }}
              >
                <DialogIcon name="arrow-up" size={13} />
                {t('toolbox.s2tMoveBack')}
              </button>
              <button
                type="button"
                className="tk-btn is-sm tk-s2t-mini"
                disabled={!resultText}
                onClick={() => void copy(resultText)}
              >
                <DialogIcon name="copy" size={13} />
                {t('toolbox.copy')}
              </button>
            </header>
            <div className="tk-s2t-panel-body">
              <div className="tk-gutter tk-s2t-gutter" ref={gutterOutRef} aria-hidden="true">
                {Array.from({ length: outLines }, (_, index) => (
                  <span key={index}>{index + 1}</span>
                ))}
              </div>
              <div
                ref={outRef}
                className="tk-s2t-output"
                aria-label={t('toolbox.s2tOutputTitle')}
                onScroll={(event) => {
                  if (gutterOutRef.current) gutterOutRef.current.scrollTop = event.currentTarget.scrollTop
                }}
              >
                {!resultText ? (
                  <div className="tk-empty tk-s2t-empty">
                    <DialogIcon name="list" size={28} />
                    <span>{t('toolbox.s2tEmpty')}</span>
                  </div>
                ) : hl ? (
                  <div className="tk-s2t-pre">{highlightOutput(result?.source || '', resultText)}</div>
                ) : (
                  <pre className="tk-s2t-pre">{resultText}</pre>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}