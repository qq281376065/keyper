import { useCallback, useMemo, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { ClearInput, CopyIconButton, LineEditor, useToastCopy } from './common'

type ExtractMode = 'exact' | 'atleast' | 'split' | 'any'
type SortMode = 'none' | 'asc' | 'desc'

const PRESET_LENGTHS = [2, 3, 4, 6, 8, 10, 11, 18, 0]
const SAMPLE = `订单号 202604，金额 129950 元，验证码 884213；
服务器 192.168.10.24:6379 / 10.0.0.8:8080
批次 000731，流水 9876543210123456，工号 0457
复核 202604 / 884213，单号 302918。`

interface ExtractResult {
  list: string[]
  total: number
  dropped: number
}

function compareNum(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

function extractNumbers(text: string, len: number, mode: ExtractMode, sort: SortMode, uniq: boolean): ExtractResult {
  const raw = text.match(/\d+/g) || []
  let out: string[] = []
  let dropped = 0
  for (const token of raw) {
    if (mode === 'any') {
      out.push(token)
    } else if (mode === 'exact') {
      if (token.length === len) out.push(token)
      else dropped++
    } else if (mode === 'atleast') {
      if (token.length >= len) out.push(token)
      else dropped++
    } else {
      if (token.length < len) {
        dropped++
      } else {
        for (let i = 0; i < token.length; i += len) {
          const chunk = token.slice(i, i + len)
          if (chunk.length === len) out.push(chunk)
          else dropped++
        }
      }
    }
  }
  if (uniq) {
    const seen = new Set<string>()
    out = out.filter((item) => {
      if (seen.has(item)) return false
      seen.add(item)
      return true
    })
  }
  if (sort === 'asc') out.sort(compareNum)
  else if (sort === 'desc') out.sort((a, b) => compareNum(b, a))
  return { list: out, total: raw.length, dropped }
}

function highlightCsv(csv: string, query: string) {
  const q = query.trim()
  if (!q) return csv
  const lower = csv.toLowerCase()
  const ql = q.toLowerCase()
  const nodes: React.ReactNode[] = []
  let from = 0
  let idx = lower.indexOf(ql, from)
  let k = 0
  while (idx >= 0) {
    if (idx > from) nodes.push(csv.slice(from, idx))
    nodes.push(
      <mark className="tk-mark" key={k++}>
        {csv.slice(idx, idx + q.length)}
      </mark>,
    )
    from = idx + q.length
    idx = lower.indexOf(ql, from)
  }
  if (from < csv.length) nodes.push(csv.slice(from))
  return nodes
}

export function NumExtractTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const [text, setText] = useState('')
  const [lenKey, setLenKey] = useState(6)
  const [customLen, setCustomLen] = useState('6')
  const [mode, setMode] = useState<ExtractMode>('exact')
  const [sort, setSort] = useState<SortMode>('none')
  const [uniq, setUniq] = useState(true)
  const [result, setResult] = useState<ExtractResult | null>(null)
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null)
  const [view, setView] = useState<'csv' | 'list'>('csv')
  const [query, setQuery] = useState('')

  const effectiveLen = useMemo(() => {
    if (lenKey !== 0) return lenKey
    const n = Math.floor(Number(customLen))
    return Number.isFinite(n) && n >= 1 ? Math.min(40, n) : 6
  }, [lenKey, customLen])

  const lineCount = text ? text.split(/\r?\n/).length : 0
  const csv = result ? result.list.join(',') : ''
  const filtered = useMemo(() => {
    if (!result) return []
    const q = query.trim()
    return q ? result.list.filter((item) => item.includes(q)) : result.list
  }, [result, query])

  const stats = useMemo(() => {
    if (!result) return { count: 0, unique: 0, raw: 0 }
    return {
      count: result.list.length,
      unique: new Set(result.list).size,
      raw: result.total,
    }
  }, [result])

  const run = useCallback(() => {
    if (!text.trim()) {
      setStatus({ kind: 'err', text: t('toolbox.neEmptyInput') })
      setResult(null)
      return
    }
    const r = extractNumbers(text, effectiveLen, mode, sort, uniq)
    setResult(r)
    if (r.list.length === 0) {
      setStatus({ kind: 'err', text: t('toolbox.neNoNumbers', { k: r.total }) })
    } else {
      setStatus({ kind: 'ok', text: t('toolbox.neOk', { n: r.list.length, m: r.dropped, k: r.total }) })
      globalActions.notify('ok', t('toolbox.neToast', { n: r.list.length }))
    }
    setQuery('')
  }, [text, effectiveLen, mode, sort, uniq, t])

  async function paste() {
    try {
      const pasted = await navigator.clipboard.readText()
      setText(pasted)
      setStatus(null)
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }

  function modeLabel(m: ExtractMode): string {
    if (m === 'exact') return t('toolbox.neModeExact')
    if (m === 'atleast') return t('toolbox.neModeAtLeast', { n: effectiveLen })
    if (m === 'split') return t('toolbox.neModeSplit', { n: effectiveLen })
    return t('toolbox.neModeAny')
  }

  const ruleSummary =
    mode === 'exact'
      ? `${t('toolbox.neLenOpt', { n: effectiveLen })} · ${modeLabel(mode)}`
      : modeLabel(mode)

  const statusClass = status
    ? status.kind === 'err'
      ? ' is-err'
      : status.kind === 'ok'
        ? ' is-ok'
        : ''
    : ''
  const statusIcons = (
    <>
      {status?.kind === 'err' && <DialogIcon name="warning" size={12} />}
      {status?.kind === 'ok' && <DialogIcon name="check" size={12} />}
    </>
  )

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-ne-b">
        <aside className="tk-ne-b-shell tk-ne-b-side" aria-label={t('toolbox.neOptionsTitle')}>
          <div className="tk-ne-b-face tk-ne-b-side-face">
            <div className="tk-ne-b-brand">
              <span className="tk-ne-b-mark" aria-hidden="true">
                <DialogIcon name="sliders" size={20} />
              </span>
              <div className="tk-ne-b-brand-titles">
                <span className="tk-ne-b-kicker">{t('toolbox.neKicker')}</span>
                <h1>{t('toolbox.numExtract')}</h1>
              </div>
            </div>

            <div className="tk-ne-b-section">
              <div className="tk-ne-b-glabel">
                <span>{t('toolbox.neLengthGroup')}</span>
                <span>LEN</span>
              </div>
              <div className="tk-ne-b-chips">
                {PRESET_LENGTHS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`tk-ne-b-chip${n === 0 ? ' is-custom' : ''}${lenKey === n ? ' on' : ''}`}
                    aria-pressed={lenKey === n}
                    onClick={() => setLenKey(n)}
                  >
                    {n === 0 ? t('toolbox.neLenCustom') : t('toolbox.neLenOpt', { n })}
                  </button>
                ))}
              </div>
              {lenKey === 0 && (
                <label className="tk-ne-b-custom">
                  <span>{t('toolbox.neLen')}</span>
                  <input
                    value={customLen}
                    inputMode="numeric"
                    aria-label={t('toolbox.neLen')}
                    onChange={(event) => setCustomLen(event.target.value.replace(/[^\d]/g, ''))}
                    maxLength={2}
                  />
                </label>
              )}
            </div>

            <div className="tk-ne-b-section">
              <div className="tk-ne-b-glabel">
                <span>{t('toolbox.neMode')}</span>
                <span>MODE</span>
              </div>
              <div className="tk-ne-b-mode-grid">
                {(['exact', 'atleast', 'split', 'any'] as ExtractMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`tk-ne-b-mode-btn${mode === m ? ' on' : ''}`}
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                  >
                    <span className="tk-ne-b-mode-dot" aria-hidden="true" />
                    <span>{modeLabel(m)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="tk-ne-b-section">
              <div className="tk-ne-b-glabel">
                <span>{t('toolbox.neSortGroup')}</span>
                <span>SORT</span>
              </div>
              <div className="tk-seg tk-ne-b-seg" role="group" aria-label={t('toolbox.neSort')}>
                {(
                  [
                    ['none', t('toolbox.neSortNone')],
                    ['asc', t('toolbox.neSortAsc')],
                    ['desc', t('toolbox.neSortDesc')],
                  ] as [SortMode, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={sort === value ? 'on' : ''}
                    aria-pressed={sort === value}
                    onClick={() => setSort(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="tk-ne-b-check">
                <input type="checkbox" checked={uniq} onChange={(event) => setUniq(event.target.checked)} />
                <span className="tk-ne-b-check-box" aria-hidden="true">
                  <DialogIcon name="check" size={11} />
                </span>
                <span className="tk-ne-b-check-text">{t('toolbox.neUniq')}</span>
              </label>
            </div>

            <div className="tk-ne-b-section">
              <div className="tk-ne-b-glabel">
                <span>{t('toolbox.neStatsGroup')}</span>
                <span>STATS</span>
              </div>
              <div className="tk-ne-b-stats">
                <div className="tk-ne-b-stat">
                  <b>{stats.count}</b>
                  <span>{t('toolbox.neStatResult')}</span>
                </div>
                <div className="tk-ne-b-stat">
                  <b>{stats.unique}</b>
                  <span>{t('toolbox.neStatUnique')}</span>
                </div>
                <div className="tk-ne-b-stat">
                  <b>{stats.raw}</b>
                  <span>{t('toolbox.neStatRaw')}</span>
                </div>
              </div>
            </div>

            <div className="tk-ne-b-run">
              <button type="button" className="tk-halo" onClick={run}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="bolt" size={14} />
                  <span>{t('toolbox.neRun')}</span>
                  <DialogIcon name="arrow-right" size={14} />
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-ne-b-right">
          <section className="tk-ne-b-shell tk-ne-b-card">
            <div className="tk-ne-b-face">
              <header className="tk-ne-b-head">
                <div className="tk-ne-b-head-l">
                  <span className="tk-ne-b-head-ico is-blue" aria-hidden="true">
                    <DialogIcon name="text" size={16} />
                  </span>
                  <div className="tk-ne-b-titles">
                    <h2>{t('toolbox.neInputTitle')}</h2>
                    <p>{t('toolbox.neInputDesc')}</p>
                  </div>
                </div>
                <div className="tk-ne-b-head-tools">
                  <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                    <DialogIcon name="import" size={13} />
                    {t('toolbox.paste')}
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini"
                    onClick={() => {
                      setText(SAMPLE)
                      setStatus(null)
                    }}
                  >
                    <DialogIcon name="document" size={13} />
                    {t('toolbox.sample')}
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini is-danger"
                    onClick={() => {
                      setText('')
                      setStatus(null)
                    }}
                  >
                    <DialogIcon name="trash" size={13} />
                    {t('toolbox.clear')}
                  </button>
                </div>
              </header>
              <LineEditor
                className="tk-ne-b-editor"
                value={text}
                onChange={(value) => {
                  setText(value)
                  setStatus(null)
                }}
                placeholder={t('toolbox.neInputPh')}
                ariaLabel={t('toolbox.neInputTitle')}
              />
              <footer className="tk-ne-b-foot">
                <span className={`tk-foot-msg${statusClass}`}>
                  {statusIcons}
                  {status?.text || ''}
                </span>
                <span className="tk-foot-msg">
                  {t('toolbox.neCharsLines', { n: text.length, lines: lineCount })}
                </span>
              </footer>
            </div>
          </section>

          <section className="tk-ne-b-shell tk-ne-b-card tk-ne-b-result-card">
            <div className="tk-ne-b-face tk-ne-b-result-face">
              <header className="tk-ne-b-head">
                <div className="tk-ne-b-head-l">
                  <span className="tk-ne-b-head-ico is-amber" aria-hidden="true">
                    <DialogIcon name="list" size={16} />
                  </span>
                  <div className="tk-ne-b-titles">
                    <h2>{t('toolbox.neOutputTitle')}</h2>
                    <p>{ruleSummary}</p>
                  </div>
                </div>
                <span className="tk-ne-b-count">
                  {t('toolbox.neResultBadge', { n: result ? result.list.length : 0 })}
                </span>
              </header>
              <div className="tk-ne-b-toolbar">
                <ClearInput
                  className="tk-ne-b-search"
                  value={query}
                  onChange={setQuery}
                  placeholder={t('toolbox.neSearchPh')}
                  ariaLabel={t('toolbox.neSearchPh')}
                />
                <div className="tk-seg tk-ne-b-view-seg" role="group">
                  <button
                    type="button"
                    className={view === 'csv' ? 'on' : ''}
                    aria-pressed={view === 'csv'}
                    onClick={() => setView('csv')}
                  >
                    {t('toolbox.neCsv')}
                  </button>
                  <button
                    type="button"
                    className={view === 'list' ? 'on' : ''}
                    aria-pressed={view === 'list'}
                    onClick={() => setView('list')}
                  >
                    {t('toolbox.neList')}
                  </button>
                </div>
                <button
                  type="button"
                  className="tk-ne-b-copy-all"
                  disabled={!csv}
                  onClick={() => void copy(csv)}
                >
                  <DialogIcon name="copy" size={14} />
                  <span>{t('toolbox.neCopyAll')}</span>
                </button>
              </div>
              <div className="tk-ne-b-result-body">
                {!result ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neEmpty')}</div>
                ) : result.list.length === 0 ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neNoNumbers', { k: result.total })}</div>
                ) : view === 'csv' ? (
                  <pre className="tk-ne-b-csv">{highlightCsv(csv, query)}</pre>
                ) : filtered.length === 0 ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neNoMatch')}</div>
                ) : (
                  <ol className="tk-ne-b-list">
                    {filtered.map((item, index) => (
                      <li key={`${item}-${index}`}>
                        <span className="tk-ne-b-idx">{String(index + 1).padStart(2, '0')}</span>
                        <code className="tk-ne-b-num">{item}</code>
                        <CopyIconButton value={item} label={t('toolbox.copy')} />
                      </li>
                    ))}
                  </ol>
                )}
              </div>
              <footer className="tk-ne-b-foot">
                <span className={`tk-foot-msg${statusClass}`}>
                  {statusIcons}
                  {status?.text || ''}
                </span>
                <span className="tk-foot-msg">
                  {t('toolbox.neCount', { n: filtered.length, total: result ? result.list.length : 0 })}
                </span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}