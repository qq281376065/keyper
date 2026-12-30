import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, isElectron } from '@/api'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { ClearInput, CopyIconButton, LineEditor, useToastCopy } from './common'
import {
  compareNumericStrings,
  extractFieldsFromText,
  parseFieldNames,
  tableToCsv,
  tableToTsv,
  tableToXlsxBase64,
  type ExtractedTable,
} from './numExtractTable'

type ExtractMode = 'exact' | 'atleast' | 'split' | 'any'
type SortMode = 'none' | 'asc' | 'desc'

const PRESET_LENGTHS = [2, 3, 4, 6, 8, 10, 11, 18, 0]
const SAMPLE = `订单号 202604，金额 129950 元，验证码 884213；
服务器 192.168.10.24:6379 / 10.0.0.8:8080
批次 000731，流水 9876543210123456，工号 0457
复核 202604 / 884213，单号 302918。`
const SAMPLE_JSON = JSON.stringify(
  [
    { id: 'ORD-20260401', amount: 129950, status: 'paid', user: '陈晨' },
    { id: 'ORD-20260402', amount: 884213, status: 'pending', user: '林夏' },
    { id: 'ORD-20260403', amount: 302918, status: 'paid', user: '周舟' },
  ],
  null,
  2,
)

interface ExtractResult {
  kind: 'numbers' | 'fields'
  list: string[]
  total: number
  dropped: number
  table: ExtractedTable | null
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
  if (sort === 'asc') out.sort(compareNumericStrings)
  else if (sort === 'desc') out.sort((a, b) => compareNumericStrings(b, a))
  return { kind: 'numbers', list: out, total: raw.length, dropped, table: null }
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
  const [autoConvert, setAutoConvert] = useState(true)
  const [fieldExpr, setFieldExpr] = useState('')
  const [result, setResult] = useState<ExtractResult | null>(null)
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null)
  const [view, setView] = useState<'csv' | 'list' | 'table'>('csv')
  const [query, setQuery] = useState('')
  const exportMenuRef = useRef<HTMLDetailsElement | null>(null)

  const placeExportMenu = useCallback((details: HTMLDetailsElement) => {
    const menu = details.querySelector<HTMLElement>('.tk-ne-b-export-menu')
    if (!menu) return
    const anchor = details.getBoundingClientRect()
    const container = details.closest('.tk-ne-b-result-face')?.getBoundingClientRect()
    const leftBound = Math.max(8, container?.left ?? 8)
    const rightBound = Math.min(window.innerWidth - 8, container?.right ?? window.innerWidth - 8)
    const width = menu.offsetWidth || 152
    let left = anchor.right - width
    if (left < leftBound) left = anchor.left
    if (left + width > rightBound) left = rightBound - width
    if (left < leftBound) left = leftBound
    menu.style.left = `${Math.round(left - anchor.left)}px`
    menu.style.right = 'auto'
  }, [])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = exportMenuRef.current
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const menu = exportMenuRef.current
      if (!menu?.open) return
      event.stopPropagation()
      menu.open = false
      menu.querySelector<HTMLElement>('summary')?.focus()
    }
    const onResize = () => {
      const menu = exportMenuRef.current
      if (menu?.open) placeExportMenu(menu)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
    }
  }, [placeExportMenu])

  const fields = useMemo(() => parseFieldNames(fieldExpr), [fieldExpr])
  const fieldMode = fields.length > 0

  const effectiveLen = lenKey || Number(customLen)
  const invalidLength = !fieldMode && mode !== 'any' &&
    (!Number.isInteger(effectiveLen) || effectiveLen < 1 || effectiveLen > 40)

  const lineCount = text ? text.split(/\r?\n/).length : 0
  const tableData = result?.table ?? null
  const activeView = view === 'table' && !tableData ? 'csv' : view
  const csv = useMemo(() => {
    if (!result) return ''
    return result.table ? tableToCsv(result.table) : result.list.join(',')
  }, [result])

  const filtered = useMemo(() => {
    if (!result) return []
    const q = query.trim()
    return q ? result.list.filter((item) => item.includes(q)) : result.list
  }, [result, query])

  const filteredTableRows = useMemo(() => {
    if (!result?.table) return []
    const q = query.trim().toLowerCase()
    if (!q) return result.table.rows
    return result.table.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
  }, [result, query])

  const listItems = useMemo(() => {
    if (!result?.table) return filtered
    return filteredTableRows.map((row) => row.join(' | '))
  }, [result, filtered, filteredTableRows])

  const stats = useMemo(() => {
    if (!result) return { count: 0, unique: 0, raw: 0 }
    if (result.table) {
      return {
        count: result.table.rows.length,
        unique: new Set(result.table.rows.map((row) => JSON.stringify(row))).size,
        raw: result.total,
      }
    }
    return {
      count: result.list.length,
      unique: new Set(result.list).size,
      raw: result.total,
    }
  }, [result])

  const resultCount = result ? (result.table ? result.table.rows.length : result.list.length) : 0

  const run = useCallback(
    (silent = false) => {
      if (invalidLength) {
        setResult(null)
        setStatus({ kind: 'err', text: t('toolbox.neLen') + ' · 1–40' })
        return
      }
      if (!text.trim()) {
        setResult(null)
        setStatus(silent ? null : { kind: 'err', text: t('toolbox.neEmptyInput') })
        return
      }

      if (fields.length > 0) {
        const outcome = extractFieldsFromText(text, fields, sort, uniq)
        if (!outcome.ok) {
          setResult(null)
          setView((current) => (current === 'table' ? 'csv' : current))
          const message =
            outcome.error === 'format'
              ? t('toolbox.neFieldJsonErr')
              : outcome.error === 'empty'
                ? t('toolbox.neFieldEmpty')
                : t('toolbox.neFieldMissing', { fields: outcome.missing.join(', ') })
          setStatus({ kind: 'err', text: message })
          setQuery('')
          return
        }

        const r: ExtractResult = {
          kind: 'fields',
          list: outcome.list,
          total: outcome.total,
          dropped: 0,
          table: outcome.table,
        }
        setResult(r)
        if (r.table) {
          setView('table')
          setStatus({
            kind: 'ok',
            text: t('toolbox.neFieldOkMulti', {
              n: r.table.rows.length,
              f: r.table.headers.length,
            }),
          })
          if (!silent) {
            globalActions.notify('ok', t('toolbox.neFieldToast', { n: r.table.rows.length }))
          }
        } else {
          setView((current) => (current === 'table' ? 'csv' : current))
          setStatus({
            kind: 'ok',
            text: t('toolbox.neFieldOkSingle', { n: r.list.length, k: r.total }),
          })
          if (!silent) {
            globalActions.notify('ok', t('toolbox.neToast', { n: r.list.length }))
          }
        }
        setQuery('')
        return
      }

      const r = extractNumbers(text, effectiveLen, mode, sort, uniq)
      setResult(r)
      setView((current) => (current === 'table' ? 'csv' : current))
      if (r.list.length === 0) {
        setStatus({ kind: 'err', text: t('toolbox.neNoNumbers', { k: r.total }) })
      } else {
        setStatus({ kind: 'ok', text: t('toolbox.neOk', { n: r.list.length, m: r.dropped, k: r.total }) })
        if (!silent) globalActions.notify('ok', t('toolbox.neToast', { n: r.list.length }))
      }
      setQuery('')
    },
    [text, fields, effectiveLen, invalidLength, mode, sort, uniq, t],
  )

  useEffect(() => {
    if (autoConvert || invalidLength) run(true)
    else {
      setResult(null)
      setStatus(null)
      setQuery('')
    }
  }, [autoConvert, invalidLength, run])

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

  const ruleSummary = invalidLength ? t('toolbox.neLen') + ' · 1–40' : fieldMode
    ? t('toolbox.neFieldSummary', { fields: fields.join(', ') })
    : mode === 'exact'
      ? `${t('toolbox.neLenOpt', { n: effectiveLen })} · ${modeLabel(mode)}`
      : modeLabel(mode)

  const exportTable = useCallback(
    async (format: 'txt' | 'xlsx') => {
      if (!tableData) return
      const filename = format === 'txt' ? 'num-extract-table.txt' : 'num-extract-table.xlsx'
      try {
        if (format === 'txt') {
          const res = await api.file.saveText({
            suggestedName: filename,
            content: `\uFEFF${tableToTsv(tableData)}\r\n`,
            filters: [
              { name: 'TXT', extensions: ['txt'] },
              { name: t('ipc.allFiles'), extensions: ['*'] },
            ],
          })
          if (!res.ok) {
            globalActions.notify('err', res.error || t('toolbox.neFieldExportFail'))
            return
          }
          if (!res.data.saved) {
            globalActions.notify('ok', t('common.exportCancelled'))
            return
          }
          if (isElectron) {
            globalActions.notify(
              'ok',
              t('common.exportedPath', { path: res.data.path ?? t('common.localFile') }),
            )
          } else {
            globalActions.notify('ok', t('toolbox.downloaded', { name: filename }))
          }
          return
        }

        const base64 = tableToXlsxBase64(tableData)
        const res = await api.file.saveBytes({ base64, suggestedName: filename })
        if (!res.ok) {
          globalActions.notify('err', res.error || t('toolbox.neFieldExportFail'))
          return
        }
        if (!res.data.saved) {
          globalActions.notify('ok', t('common.exportCancelled'))
          return
        }
        if (isElectron) {
          globalActions.notify(
            'ok',
            t('common.exportedPath', { path: res.data.path ?? t('common.localFile') }),
          )
        } else {
          globalActions.notify('ok', t('toolbox.downloaded', { name: filename }))
        }
      } catch {
        globalActions.notify('err', t('toolbox.neFieldExportFail'))
      }
    },
    [tableData, t],
  )

  function copyActive() {
    if (activeView === 'table' && tableData) {
      void copy(tableToTsv(tableData))
    } else {
      void copy(csv)
    }
  }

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
                    aria-invalid={invalidLength}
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
                <span>{t('toolbox.neFieldGroup')}</span>
                <span>FIELDS</span>
              </div>
              <input
                className="tk-ne-b-field-input"
                value={fieldExpr}
                onChange={(event) => {
                  setFieldExpr(event.target.value)
                  setStatus(null)
                }}
                placeholder={t('toolbox.neFieldPh')}
                aria-label={t('toolbox.neFieldGroup')}
                autoComplete="off"
                spellCheck={false}
              />
              <span className="tk-ne-b-field-hint">{t('toolbox.neFieldHint')}</span>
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
              <div className="tk-ne-b-checks">
                <label className="tk-ne-b-check">
                  <input type="checkbox" checked={uniq} onChange={(event) => setUniq(event.target.checked)} />
                  <span className="tk-ne-b-check-box" aria-hidden="true">
                    <DialogIcon name="check" size={11} />
                  </span>
                  <span className="tk-ne-b-check-text">{t('toolbox.neUniq')}</span>
                </label>
                <label className="tk-ne-b-check">
                  <input
                    type="checkbox"
                    checked={autoConvert}
                    onChange={(event) => setAutoConvert(event.target.checked)}
                  />
                  <span className="tk-ne-b-check-box" aria-hidden="true">
                    <DialogIcon name="check" size={11} />
                  </span>
                  <span className="tk-ne-b-check-text">{t('toolbox.neAutoConvert')}</span>
                </label>
              </div>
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
                  <span>{fieldMode ? t('toolbox.neStatRecords') : t('toolbox.neStatRaw')}</span>
                </div>
              </div>
            </div>

            <div className="tk-ne-b-run">
              <button type="button" className="tk-halo" onClick={() => run()}>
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
                    <p>{fieldMode ? t('toolbox.neFieldInputDesc') : t('toolbox.neInputDesc')}</p>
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
                      setText(fieldMode ? SAMPLE_JSON : SAMPLE)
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
                placeholder={fieldMode ? t('toolbox.neFieldInputPh') : t('toolbox.neInputPh')}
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
                <span className="tk-ne-b-count">{t('toolbox.neResultBadge', { n: resultCount })}</span>
              </header>
              <div className="tk-ne-b-toolbar">
                <ClearInput
                  className="tk-ne-b-search"
                  value={query}
                  onChange={setQuery}
                  placeholder={fieldMode ? t('toolbox.neFilterPh') : t('toolbox.neSearchPh')}
                  ariaLabel={fieldMode ? t('toolbox.neFilterPh') : t('toolbox.neSearchPh')}
                />
                <div className="tk-seg tk-ne-b-view-seg" role="group">
                  <button
                    type="button"
                    className={activeView === 'csv' ? 'on' : ''}
                    aria-pressed={activeView === 'csv'}
                    onClick={() => setView('csv')}
                  >
                    {t('toolbox.neCsv')}
                  </button>
                  <button
                    type="button"
                    className={activeView === 'list' ? 'on' : ''}
                    aria-pressed={activeView === 'list'}
                    onClick={() => setView('list')}
                  >
                    {t('toolbox.neList')}
                  </button>
                  <button
                    type="button"
                    className={activeView === 'table' ? 'on' : ''}
                    aria-pressed={activeView === 'table'}
                    disabled={!tableData}
                    onClick={() => setView('table')}
                  >
                    {t('toolbox.neTable')}
                  </button>
                </div>
                <button
                  type="button"
                  className="tk-ne-b-copy-all"
                  disabled={activeView === 'table' ? !tableData : !csv}
                  onClick={copyActive}
                >
                  <DialogIcon name="copy" size={14} />
                  <span>{activeView === 'table' ? t('toolbox.neCopyTable') : t('toolbox.neCopyAll')}</span>
                </button>
                {tableData ? (
                  <details
                    ref={exportMenuRef}
                    className="tk-ne-b-export-wrap"
                    onToggle={(event) => {
                      if (event.currentTarget.open) placeExportMenu(event.currentTarget)
                    }}
                  >
                    <summary
                      className="tk-ne-b-export"
                      aria-haspopup="menu"
                      aria-label={t('toolbox.neExport')}
                    >
                      <DialogIcon name="export" size={13} />
                      <span>{t('toolbox.neExport')}</span>
                      <DialogIcon name="chevron-down" size={10} />
                    </summary>
                    <div
                      className="tk-ne-b-export-menu"
                      role="menu"
                      aria-label={t('toolbox.neExport')}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (exportMenuRef.current) exportMenuRef.current.open = false
                          void exportTable('txt')
                        }}
                      >
                        <DialogIcon name="document" size={13} />
                        <span>{t('toolbox.neExportTxt')}</span>
                        <span className="tk-ne-b-export-ext">TXT</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (exportMenuRef.current) exportMenuRef.current.open = false
                          void exportTable('xlsx')
                        }}
                      >
                        <DialogIcon name="export" size={13} />
                        <span>{t('toolbox.neExportExcel')}</span>
                        <span className="tk-ne-b-export-ext">XLSX</span>
                      </button>
                    </div>
                  </details>
                ) : null}
              </div>
              <div className="tk-ne-b-result-body">
                {!result ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neEmpty')}</div>
                ) : result.table && activeView === 'table' ? (
                  filteredTableRows.length === 0 ? (
                    <div className="tk-empty tk-ne-b-empty">{t('toolbox.neNoMatch')}</div>
                  ) : (
                    <div className="tk-ne-b-table-wrap">
                      <table className="tk-ne-b-table">
                        <thead>
                          <tr>
                            {result.table.headers.map((header, index) => (
                              <th key={`${header}-${index}`}>{header}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTableRows.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                              {result.table!.headers.map((_, colIndex) => {
                                const cell = row[colIndex] ?? ''
                                return (
                                  <td key={colIndex}>
                                    {cell ? (
                                      highlightCsv(cell, query)
                                    ) : (
                                      <span className="tk-ne-b-td-empty">—</span>
                                    )}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : !result.table && result.list.length === 0 ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neNoNumbers', { k: result.total })}</div>
                ) : activeView === 'csv' ? (
                  <pre className="tk-ne-b-csv">{highlightCsv(csv, query)}</pre>
                ) : listItems.length === 0 ? (
                  <div className="tk-empty tk-ne-b-empty">{t('toolbox.neNoMatch')}</div>
                ) : (
                  <ol className="tk-ne-b-list">
                    {listItems.map((item, index) => (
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
                  {t('toolbox.neCount', {
                    n: result?.table ? filteredTableRows.length : filtered.length,
                    total: resultCount,
                  })}
                </span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}