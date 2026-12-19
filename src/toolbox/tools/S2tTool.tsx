import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { convertS2t, type S2tDirection } from './s2t/engine'

const SAMPLE_S2X =
  '这个软件的服务器内存占用有点高，我们需要优化数据库查询，并检查网络连接和文件权限。\n请确认转换结果，再决定是否同步到线上环境。'
const SAMPLE_X2S =
  '這個軟體的伺服器記憶體佔用有點高，我們需要最佳化資料庫查詢，並檢查網路連線與檔案權限。\n請確認轉換結果，再決定是否同步到線上環境。'

type Pair = 's2x' | 'x2s'
type Region = 'general' | 'tw' | 'hk'

type DirMeta = {
  id: S2tDirection
  labelKey: MsgKey
  descKey: MsgKey
}

const DIR_META: DirMeta[] = [
  { id: 's2t', labelKey: 'toolbox.s2tDirS2t', descKey: 'toolbox.s2tDirDescS2t' },
  { id: 's2tw', labelKey: 'toolbox.s2tDirS2tw', descKey: 'toolbox.s2tDirDescS2tw' },
  { id: 's2hk', labelKey: 'toolbox.s2tDirS2hk', descKey: 'toolbox.s2tDirDescS2hk' },
  { id: 't2s', labelKey: 'toolbox.s2tDirT2s', descKey: 'toolbox.s2tDirDescT2s' },
  { id: 'tw2s', labelKey: 'toolbox.s2tDirTw2s', descKey: 'toolbox.s2tDirDescTw2s' },
  { id: 'hk2s', labelKey: 'toolbox.s2tDirHk2s', descKey: 'toolbox.s2tDirDescHk2s' },
]

const PAIR_META: { id: Pair; labelKey: MsgKey; icon: 'arrow-right' | 'arrow-left' }[] = [
  { id: 's2x', labelKey: 'toolbox.s2tGroupS2x', icon: 'arrow-right' },
  { id: 'x2s', labelKey: 'toolbox.s2tGroupX2s', icon: 'arrow-left' },
]

const REGION_META: { id: Region; labelKey: MsgKey }[] = [
  { id: 'general', labelKey: 'toolbox.s2tRegionGeneral' },
  { id: 'tw', labelKey: 'toolbox.s2tRegionTW' },
  { id: 'hk', labelKey: 'toolbox.s2tRegionHK' },
]

const DIR_BY: Record<Pair, Record<Region, S2tDirection>> = {
  s2x: { general: 's2t', tw: 's2tw', hk: 's2hk' },
  x2s: { general: 't2s', tw: 'tw2s', hk: 'hk2s' },
}

const PAIR_OF: Record<S2tDirection, Pair> = {
  s2t: 's2x',
  s2tw: 's2x',
  s2hk: 's2x',
  t2s: 'x2s',
  tw2s: 'x2s',
  hk2s: 'x2s',
}

const REGION_OF: Record<S2tDirection, Region> = {
  s2t: 'general',
  s2tw: 'tw',
  s2hk: 'hk',
  t2s: 'general',
  tw2s: 'tw',
  hk2s: 'hk',
}

const SWITCHES: {
  key: 'live' | 'terms' | 'hl' | 'quotes' | 'clean'
  labelKey: MsgKey
}[] = [
  { key: 'live', labelKey: 'toolbox.s2tLive' },
  { key: 'terms', labelKey: 'toolbox.s2tTerms' },
  { key: 'hl', labelKey: 'toolbox.s2tHl' },
  { key: 'quotes', labelKey: 'toolbox.s2tQuotes' },
  { key: 'clean', labelKey: 'toolbox.s2tClean' },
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

function makeSig(
  source: string,
  direction: S2tDirection,
  options: { terms: boolean; quotes: boolean; clean: boolean; protect: string },
): string {
  return `${direction}\u0000${options.terms ? 1 : 0}${options.quotes ? 1 : 0}${options.clean ? 1 : 0}\u0000${options.protect}\u0000${source}`
}

export function S2tTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const gutterInRef = useRef<HTMLDivElement | null>(null)
  const gutterOutRef = useRef<HTMLDivElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [input, setInput] = useState('')
  const [dir, setDir] = useState<S2tDirection>('s2t')
  const [live, setLive] = useState(true)
  const [terms, setTerms] = useState(true)
  const [hl, setHl] = useState(false)
  const [quotes, setQuotes] = useState(false)
  const [clean, setClean] = useState(false)
  const [protect, setProtect] = useState('')
  const [result, setResult] = useState<{
    text: string
    changed: number
    source: string
    sig: string
  } | null>(null)
  const [stale, setStale] = useState(false)
  const [copied, setCopied] = useState(false)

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
      setResult({ ...r, source, sig: makeSig(source, direction, options) })
      return r
    },
    [],
  )

  const convertNow = useCallback(() => {
    runWith(input, dir, opts)
  }, [runWith, input, dir, opts])

  useEffect(() => {
    if (!live) return
    setStale(false)
    const timer = window.setTimeout(() => {
      runWith(input, dir, opts)
    }, 50)
    return () => window.clearTimeout(timer)
  }, [live, input, dir, opts, runWith])

  useEffect(() => {
    if (live || !result) {
      setStale(false)
      return
    }
    setStale(result.sig !== makeSig(input, dir, opts))
  }, [live, input, dir, opts, result])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      setInput(text)
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }

  async function copyAll() {
    const ok = await copy(resultText)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }

  const pair = PAIR_OF[dir]
  const region = REGION_OF[dir]
  const currentDir = DIR_META.find((item) => item.id === dir) || DIR_META[0]
  const regionLabel = (id: Region) => t(REGION_META.find((item) => item.id === id)?.labelKey || 'toolbox.s2tRegionGeneral')
  const pairLabel = (id: Pair) => t(PAIR_META.find((item) => item.id === id)?.labelKey || 'toolbox.s2tGroupS2x')

  const resultText = result?.text || ''
  const inStat = input.length
  const outStat = resultText.length
  const diffStat = result?.changed ?? 0
  const ratio = inStat > 0 ? Math.min(100, Math.round((diffStat / inStat) * 100)) : 0
  const inLines = Math.max(1, input.split('\n').length)
  const outLines = Math.max(1, resultText.split('\n').length)
  const canUseResult = !!resultText && !stale
  const dirFullLabel = t(currentDir.labelKey)
  const dirDesc = t(currentDir.descKey)

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app">
        <aside className="tk-s2t-shell tk-s2t-side" aria-label={t('toolbox.s2tOptionsTitle')}>
          <div className="tk-s2t-face tk-s2t-side-face">
            <div className="tk-s2t-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                译
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">{t('toolbox.s2tKicker')}</span>
                <h1>{t('toolbox.s2tTitle')}</h1>
              </div>
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-glabel">
                <DialogIcon name="convert" size={12} />
                <span>{t('toolbox.s2tDir')}</span>
                <em>DIRECTION</em>
              </div>
              <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.s2tDir')}>
                {PAIR_META.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={pair === item.id ? 'on' : ''}
                    aria-pressed={pair === item.id}
                    onClick={() => setDir(DIR_BY[item.id][region])}
                  >
                    <DialogIcon name={item.icon} size={13} />
                    <span>{t(item.labelKey)}</span>
                  </button>
                ))}
              </div>
              <div className="tk-s2t-region" role="group" aria-label={t('toolbox.s2tRegion')}>
                {REGION_META.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={region === item.id ? 'on' : ''}
                    aria-pressed={region === item.id}
                    onClick={() => setDir(DIR_BY[pair][item.id])}
                  >
                    {t(item.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-glabel">
                <DialogIcon name="sliders" size={12} />
                <span>{t('toolbox.s2tGroupOpt')}</span>
                <em>OPTIONS</em>
              </div>
              <div className="tk-s2t-checks">
                {SWITCHES.map((item) => (
                  <label className="tk-s2t-check" key={item.key}>
                    <span className="tk-s2t-check-text">{t(item.labelKey)}</span>
                    <input
                      type="checkbox"
                      checked={switchValues[item.key]}
                      onChange={(event) => switchSetters[item.key](event.target.checked)}
                    />
                    <span className="tk-s2t-switch" aria-hidden="true" />
                  </label>
                ))}
              </div>
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-glabel">
                <DialogIcon name="shield" size={12} />
                <span>{t('toolbox.s2tProtect')}</span>
                <em>{t('toolbox.s2tProtectEm')}</em>
              </div>
              <label className="tk-s2t-protect">
                <input
                  value={protect}
                  onChange={(event) => setProtect(event.target.value)}
                  placeholder={t('toolbox.s2tProtectPh')}
                  spellCheck={false}
                />
              </label>
            </div>

            <div className="tk-s2t-group">
              <div className="tk-s2t-glabel">
                <DialogIcon name="chart" size={12} />
                <span>{t('toolbox.s2tGroupStats')}</span>
                <em>STATS</em>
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
              <div className="tk-s2t-ratio">
                <div className="tk-s2t-ratio-head">
                  <span>{t('toolbox.s2tRatio')}</span>
                  <b>{ratio}%</b>
                </div>
                <div className="tk-s2t-ratio-bar">
                  <i style={{ width: `${ratio}%` }} />
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot">
              <button type="button" className="tk-halo" onClick={convertNow}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="bolt" size={15} />
                  <span>{t('toolbox.s2tConvert')}</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-s2t-right">
          <section className="tk-s2t-shell tk-s2t-card">
            <div className="tk-s2t-face tk-s2t-card-face">
              <header className="tk-s2t-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="document" size={15} />
                </span>
                <h3>{t('toolbox.s2tInputTitle')}</h3>
                <span className="tk-s2t-grow" />
                <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                  <DialogIcon name="import" size={13} />
                  <span>{t('toolbox.paste')}</span>
                </button>
                <button
                  type="button"
                  className="tk-card-mini"
                  onClick={() => setInput(pair === 's2x' ? SAMPLE_S2X : SAMPLE_X2S)}
                >
                  <DialogIcon name="document" size={13} />
                  <span>{t('toolbox.sample')}</span>
                </button>
                <button
                  type="button"
                  className="tk-card-mini is-danger"
                  onClick={() => {
                    setInput('')
                    setResult(null)
                    setStale(false)
                    areaRef.current?.focus()
                  }}
                >
                  <DialogIcon name="trash" size={13} />
                  <span>{t('toolbox.clear')}</span>
                </button>
              </header>
              <div className="tk-s2t-card-body">
                <div className="tk-s2t-gutter" ref={gutterInRef} aria-hidden="true">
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
              <footer className="tk-s2t-card-foot">
                <span>
                  {t('toolbox.s2tStatIn')} <span className="tk-s2t-foot-num">{inStat}</span>
                </span>
              </footer>
            </div>
          </section>

          <section className="tk-s2t-shell tk-s2t-card">
            <div className="tk-s2t-face tk-s2t-card-face">
              <header className="tk-s2t-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="text" size={15} />
                </span>
                <h3>{t('toolbox.s2tOutputTitle')}</h3>
                <span
                  className="tk-s2t-pill"
                  {...tipProps(`${dirFullLabel} · ${dirDesc}`)}
                >
                  <DialogIcon name={pair === 's2x' ? 'arrow-right' : 'arrow-left'} size={11} />
                  <span>
                    {pairLabel(pair)} · {regionLabel(region)}
                  </span>
                </span>
                {stale && (
                  <span className="tk-s2t-stale">
                    <i />
                    <span>{t('toolbox.s2tStale')}</span>
                  </span>
                )}
                <span className="tk-s2t-grow" />
                <button
                  type="button"
                  className="tk-card-mini"
                  disabled={!canUseResult}
                  onClick={() => {
                    const next = resultText
                    setInput(next)
                    runWith(next, dir, opts)
                  }}
                >
                  <DialogIcon name="arrow-up" size={13} />
                  <span>{t('toolbox.s2tMoveBack')}</span>
                </button>
                <button
                  type="button"
                  className={`tk-s2t-copy-all${copied ? ' is-copied' : ''}`}
                  disabled={!canUseResult}
                  onClick={() => void copyAll()}
                >
                  <DialogIcon name={copied ? 'check' : 'copy'} size={13} />
                  <span>{copied ? t('toolbox.copied') : t('toolbox.copyAll')}</span>
                </button>
              </header>
              <div className="tk-s2t-card-body">
                <div className="tk-s2t-gutter" ref={gutterOutRef} aria-hidden="true">
                  {Array.from({ length: outLines }, (_, index) => (
                    <span key={index}>{index + 1}</span>
                  ))}
                </div>
                <div
                  className="tk-s2t-out-wrap"
                  onScroll={(event) => {
                    if (gutterOutRef.current) gutterOutRef.current.scrollTop = event.currentTarget.scrollTop
                  }}
                >
                  {!resultText ? (
                    <div className="tk-s2t-empty">
                      <DialogIcon name="list" size={27} />
                      <span>{t('toolbox.s2tEmpty')}</span>
                    </div>
                  ) : hl ? (
                    <div
                      className={`tk-s2t-output${stale ? ' is-stale' : ''}`}
                      aria-label={t('toolbox.s2tOutputTitle')}
                    >
                      {highlightOutput(result?.source || '', resultText)}
                    </div>
                  ) : (
                    <pre
                      className={`tk-s2t-output${stale ? ' is-stale' : ''}`}
                      aria-label={t('toolbox.s2tOutputTitle')}
                    >
                      {resultText}
                    </pre>
                  )}
                </div>
              </div>
              <footer className="tk-s2t-card-foot">
                <span>
                  {t('toolbox.s2tStatOut')} <span className="tk-s2t-foot-num">{outStat}</span>
                </span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}