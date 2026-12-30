import { scrollBehavior } from '@/utils/motion'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { DevCard, DevDownloadButton, DevGroup, DevSeg, DevSendMenu, DevStatus, DevSwitch } from '../dev/ui'
import { Field, HistoryGroup, Pair, Workbench } from './ui'
import {
  buildJsonPatch,
  buildUnifiedPatch,
  compareJson,
  compareLines,
  diffCounts,
  stringifyJsonPatch,
  type ChangeRow,
} from './difference'
import { usePersistentState, useToolHistory } from '../useToolStorage'

type DiffView = 'split' | 'unified'

interface DiffHistoryPayload {
  a: string
  b: string
  ignoreSpace: boolean
  ignoreCase: boolean
  ignoreBlank: boolean
  arrayKey: string
}

function renderParts(row: ChangeRow, side: 'a' | 'b'): ReactNode {
  const left = side === 'a'
  if (!row.parts) return row[side] ?? ''
  return row.parts.map((part, i) => {
    if (left) {
      if (part.added) return null
      if (part.removed) return <mark key={i}>{part.value}</mark>
      return part.value
    }
    if (part.removed) return null
    if (part.added) return <mark key={i}>{part.value}</mark>
    return part.value
  })
}

function Cell({ row, side }: { row: ChangeRow; side: 'a' | 'b' }) {
  const left = side === 'a'
  if (row[side] === undefined) return <td className="tx-missing">—</td>
  return (
    <td className={row.kind === 'equal' ? '' : left ? 'tx-drop' : 'tx-add'}>
      {!row.path && <small>{left ? row.lineA : row.lineB}</small>}
      {renderParts(row, side)}
    </td>
  )
}

type DisplayItem =
  | { type: 'row'; row: ChangeRow; vIndex: number }
  | { type: 'gap'; count: number; gapKey: number }

const COLLAPSE_THRESHOLD = 6

export default function Compare({ id }: { id: string }) {
  const { t } = useI18n()
  const json = id === 'jsondiff'
  const [a, setA] = usePersistentState(id, 'a', '')
  const [b, setB] = usePersistentState(id, 'b', '')
  const [ignoreSpace, setIgnoreSpace] = usePersistentState(id, 'ignoreSpace', false)
  const [ignoreCase, setIgnoreCase] = usePersistentState(id, 'ignoreCase', false)
  const [ignoreBlank, setIgnoreBlank] = usePersistentState(id, 'ignoreBlank', false)
  const [only, setOnly] = usePersistentState(id, 'only', false)
  const [collapseEqual, setCollapseEqual] = usePersistentState(id, 'collapseEqual', true)
  const [arrayKey, setArrayKey] = usePersistentState(id, 'arrayKey', '')
  const [view, setView] = usePersistentState<DiffView>(id, 'view', 'split')
  const [page, setPage] = useState(0)
  const [cursor, setCursor] = useState(-1)
  const [focus, setFocus] = useState<{ row: number; tick: number } | null>(null)
  const [expandedGaps, setExpandedGaps] = useState<Set<number>>(() => new Set())
  const wrapRef = useRef<HTMLDivElement | null>(null)

  const resetNavigation = useCallback(() => {
    setPage(0)
    setCursor(-1)
    setFocus(null)
  }, [])

  const updateA = useCallback(
    (value: string) => {
      setA(value)
      resetNavigation()
    },
    [resetNavigation, setA],
  )
  const updateB = useCallback(
    (value: string) => {
      setB(value)
      resetNavigation()
    },
    [resetNavigation, setB],
  )

  useEffect(() => {
    setExpandedGaps(new Set())
  }, [a, b, ignoreSpace, ignoreCase, ignoreBlank, only, arrayKey, json])

  const result = useMemo(() => {
    if (a.length + b.length > 1000000) return { error: t('toolbox.limitMsg') }
    if (!a && !b) return { rows: [] as ChangeRow[] }
    try {
      const rows = json
        ? compareJson(a, b, { arrayKey: arrayKey.trim() || undefined })
        : compareLines(a, b, { ignoreSpace, ignoreCase, ignoreBlank })
      return rows && rows.length <= 10000 ? { rows } : { error: t('toolbox.limitMsg') }
    } catch (e) {
      return { error: t('toolbox.badInput') + ' · ' + String(e) }
    }
  }, [a, b, json, ignoreSpace, ignoreCase, ignoreBlank, arrayKey, t])

  const rows = 'rows' in result ? (result.rows ?? []) : []
  const resultError = 'error' in result ? result.error : ''
  const counts = useMemo(() => diffCounts(rows), [rows])
  const visible = useMemo(() => (only ? rows.filter((row) => row.kind !== 'equal') : rows), [only, rows])

  const display = useMemo<DisplayItem[]>(() => {
    if (json || !collapseEqual) {
      return visible.map((row, vIndex) => ({ type: 'row', row, vIndex }))
    }
    const items: DisplayItem[] = []
    let i = 0
    while (i < visible.length) {
      if (visible[i].kind !== 'equal') {
        items.push({ type: 'row', row: visible[i], vIndex: i })
        i++
        continue
      }
      let end = i
      while (end < visible.length && visible[end].kind === 'equal') end++
      const runLen = end - i
      if (runLen > COLLAPSE_THRESHOLD && !expandedGaps.has(i)) {
        items.push({ type: 'row', row: visible[i], vIndex: i })
        items.push({ type: 'gap', count: runLen - 2, gapKey: i })
        items.push({ type: 'row', row: visible[end - 1], vIndex: end - 1 })
      } else {
        for (let k = i; k < end; k++) items.push({ type: 'row', row: visible[k], vIndex: k })
      }
      i = end
    }
    return items
  }, [collapseEqual, expandedGaps, json, visible])

  const limit = 250
  const pages = Math.ceil(display.length / limit)
  const current = Math.min(page, Math.max(0, pages - 1))
  const pagedItems = display.slice(current * limit, (current + 1) * limit)

  const changedIndices = useMemo(
    () => visible.map((row, i) => (row.kind !== 'equal' ? i : -1)).filter((i) => i >= 0),
    [visible],
  )

  const jumpChange = useCallback(
    (direction: 1 | -1) => {
      if (!changedIndices.length) return
      let nextCursor: number
      if (cursor < 0) nextCursor = direction === 1 ? 0 : changedIndices.length - 1
      else nextCursor = (cursor + direction + changedIndices.length) % changedIndices.length
      const target = changedIndices[nextCursor]
      const itemPos = display.findIndex((item) => item.type === 'row' && item.vIndex === target)
      if (itemPos < 0) return
      setCursor(nextCursor)
      setPage(Math.floor(itemPos / limit))
      setFocus({ row: target, tick: Date.now() })
    },
    [changedIndices, cursor, display],
  )

  useEffect(() => {
    if (cursor >= changedIndices.length) setCursor(-1)
  }, [changedIndices.length, cursor])

  useEffect(() => {
    if (!focus) return
    const frame = window.requestAnimationFrame(() => {
      const el = wrapRef.current?.querySelector<HTMLElement>(`[data-row="${focus.row}"]`)
      el?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [current, focus])

  const patch = useMemo(() => {
    if (json || !rows.length) return ''
    return buildUnifiedPatch(rows, {
      context: 3,
      leftLabel: 'a/text.txt',
      rightLabel: 'b/text.txt',
    })
  }, [json, rows])

  const jsonPatch = useMemo(() => {
    if (!json || !a.trim() || !b.trim()) return ''
    try {
      return stringifyJsonPatch(buildJsonPatch(a, b))
    } catch {
      return ''
    }
  }, [a, b, json])

  const exportJson = useMemo(() => {
    if (!rows.length) return ''
    return JSON.stringify(
      rows.map((row) => ({
        kind: row.kind,
        ...(row.path ? { path: row.path } : {}),
        ...(row.lineA !== undefined ? { lineA: row.lineA } : {}),
        ...(row.lineB !== undefined ? { lineB: row.lineB } : {}),
        ...(row.a !== undefined ? { before: row.a } : {}),
        ...(row.b !== undefined ? { after: row.b } : {}),
      })),
      null,
      2,
    )
  }, [rows])

  const diffPayloadText = json ? jsonPatch : patch
  const sendTargets = useMemo(
    () => [
      { id: 'json' as const, label: t('toolbox.jsonFormat') },
      { id: 'yamljson' as const, label: t('toolbox.yamljsonTitle') },
      { id: 'base64' as const, label: t('toolbox.base64') },
    ],
    [t],
  )

  const draftPayload: DiffHistoryPayload = useMemo(
    () => ({ a, b, ignoreSpace, ignoreCase, ignoreBlank, arrayKey }),
    [a, b, ignoreSpace, ignoreCase, ignoreBlank, arrayKey],
  )
  const history = useToolHistory<DiffHistoryPayload>(id, a || b ? draftPayload : null, (item) => ({
    label: `${item.a.split(/\r?\n/).length} ↔ ${item.b.split(/\r?\n/).length}`,
    preview: `${item.a.split(/\r?\n/)[0] ?? ''} ↔ ${item.b.split(/\r?\n/)[0] ?? ''}`,
  }))
  const restore = useCallback(
    (item: DiffHistoryPayload) => {
      setA(item.a)
      setB(item.b)
      setIgnoreSpace(item.ignoreSpace)
      setIgnoreCase(item.ignoreCase)
      setIgnoreBlank(item.ignoreBlank)
      setArrayKey(item.arrayKey)
      resetNavigation()
    },
    [resetNavigation, setA, setArrayKey, setB, setIgnoreBlank, setIgnoreCase, setIgnoreSpace],
  )

  const labels: Record<ChangeRow['kind'], string> = {
    add: t('toolbox.diffAdd'),
    drop: t('toolbox.diffDrop'),
    change: t('toolbox.diffChange'),
    equal: '',
  }

  const copyLabel = json ? t('toolbox.copyJsonPatch') : t('toolbox.copyPatch')
  const viewOptions: Array<{ value: DiffView; label: string }> = [
    { value: 'split', label: t('toolbox.diffViewSplit') },
    { value: 'unified', label: t('toolbox.diffViewUnified') },
  ]

  const expandGap = (gapKey: number) => {
    setExpandedGaps((prev) => {
      const next = new Set(prev)
      next.add(gapKey)
      return next
    })
  }

  const renderUnifiedRows = (items: DisplayItem[]) =>
    items.map((item) => {
      if (item.type === 'gap') {
        return (
          <tr key={`gap-${item.gapKey}`} className="tx-diff-gap">
            <td colSpan={4}>
              <button type="button" onClick={() => expandGap(item.gapKey)}>
                {t('toolbox.diffExpandGap', { n: item.count })}
              </button>
            </td>
          </tr>
        )
      }
      const { row, vIndex } = item
      const focusClass = focus?.row === vIndex ? ' is-focus' : ''
      if (row.kind === 'equal') {
        return (
          <tr key={vIndex} data-row={vIndex} className={`tx-diff-row${focusClass}`}>
            <td className="tx-diff-no">{row.lineA ?? ''}</td>
            <td className="tx-diff-no">{row.lineB ?? ''}</td>
            <td className="tx-diff-sign"> </td>
            <td className="tx-diff-code">{row.a ?? ''}</td>
          </tr>
        )
      }
      if (row.kind === 'add') {
        return (
          <tr key={vIndex} data-row={vIndex} className={`tx-add tx-diff-row${focusClass}`}>
            <td className="tx-diff-no">—</td>
            <td className="tx-diff-no">{row.lineB ?? ''}</td>
            <td className="tx-diff-sign">+</td>
            <td className="tx-diff-code">{renderParts(row, 'b')}</td>
          </tr>
        )
      }
      if (row.kind === 'drop') {
        return (
          <tr key={vIndex} data-row={vIndex} className={`tx-drop tx-diff-row${focusClass}`}>
            <td className="tx-diff-no">{row.lineA ?? ''}</td>
            <td className="tx-diff-no">—</td>
            <td className="tx-diff-sign">−</td>
            <td className="tx-diff-code">{renderParts(row, 'a')}</td>
          </tr>
        )
      }
      return (
        <Fragment key={vIndex}>
          <tr data-row={vIndex} className={`tx-drop tx-diff-row${focusClass}`}>
            <td className="tx-diff-no">{row.lineA ?? ''}</td>
            <td className="tx-diff-no">—</td>
            <td className="tx-diff-sign">−</td>
            <td className="tx-diff-code">{renderParts(row, 'a')}</td>
          </tr>
          <tr data-row={vIndex} className={`tx-add tx-diff-row${focusClass}`}>
            <td className="tx-diff-no">—</td>
            <td className="tx-diff-no">{row.lineB ?? ''}</td>
            <td className="tx-diff-sign">+</td>
            <td className="tx-diff-code">{renderParts(row, 'b')}</td>
          </tr>
        </Fragment>
      )
    })

  const renderSplitRows = (items: DisplayItem[]) =>
    items.map((item) => {
      if (item.type === 'gap') {
        return (
          <tr key={`gap-${item.gapKey}`} className="tx-diff-gap">
            <td colSpan={json ? 3 : 2}>
              <button type="button" onClick={() => expandGap(item.gapKey)}>
                {t('toolbox.diffExpandGap', { n: item.count })}
              </button>
            </td>
          </tr>
        )
      }
      const { row, vIndex } = item
      const focusClass = focus?.row === vIndex ? ' is-focus' : ''
      return (
        <tr key={vIndex} data-row={vIndex} className={`tx-diff-row${focusClass}`}>
          {json && (
            <td className="tx-diff-path">
              <small>{labels[row.kind]}</small>
              {row.path}
            </td>
          )}
          <Cell side="a" row={row} />
          <Cell side="b" row={row} />
        </tr>
      )
    })

  return (
    <Workbench
      id={id}
      mark={json ? '{}' : '±'}
      caption={json ? 'JSON DIFF' : 'TEXT DIFF'}
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
      settings={
        <>
          <DevGroup title={t('toolbox.diffResult')} icon="list">
            {(['add', 'drop', 'change'] as const).map((kind) => (
              <div key={kind} className={'tx-metric tx-' + kind}>
                {labels[kind]}
                <b>{counts[kind]}</b>
              </div>
            ))}
          </DevGroup>
          {json ? (
            <>
              <Field
                label={t('toolbox.diffArrayKey')}
                hint="KEY"
                value={arrayKey}
                set={(value) => {
                  setArrayKey(value)
                  resetNavigation()
                }}
                placeholder="id"
              />
              <DevSwitch
                checked={only}
                onChange={(v) => {
                  setOnly(v)
                  resetNavigation()
                }}
                label={t('toolbox.onlyChanges')}
              />
              <p className="tx-note">{t('toolbox.jsonNote')}</p>
            </>
          ) : (
            <>
              <DevGroup title={t('toolbox.diffView')} icon="sliders">
                <DevSeg
                  options={viewOptions}
                  value={view}
                  onChange={(value) => {
                    setView(value)
                    resetNavigation()
                  }}
                  ariaLabel={t('toolbox.diffView')}
                />
              </DevGroup>
              <DevSwitch
                checked={ignoreSpace}
                onChange={(v) => {
                  setIgnoreSpace(v)
                  resetNavigation()
                }}
                label={t('toolbox.ignoreSpace')}
              />
              <DevSwitch
                checked={ignoreCase}
                onChange={(v) => {
                  setIgnoreCase(v)
                  resetNavigation()
                }}
                label={t('toolbox.diffIgnoreCase')}
              />
              <DevSwitch
                checked={ignoreBlank}
                onChange={(v) => {
                  setIgnoreBlank(v)
                  resetNavigation()
                }}
                label={t('toolbox.diffIgnoreBlank')}
              />
              <DevSwitch
                checked={only}
                onChange={(v) => {
                  setOnly(v)
                  resetNavigation()
                }}
                label={t('toolbox.onlyChanges')}
              />
              <DevSwitch
                checked={collapseEqual}
                onChange={(v) => {
                  setCollapseEqual(v)
                  resetNavigation()
                }}
                label={t('toolbox.diffCollapseEqual')}
              />
            </>
          )}
        </>
      }
    >
      <Pair
        left={a}
        right={b}
        setLeft={updateA}
        setRight={updateB}
        samples={
          json
            ? [
                '{\n  "id": 42,\n  "ttl": 60,\n  "old": true\n}',
                '{\n  "ttl": 90,\n  "id": 42,\n  "active": true\n}',
              ]
            : ['cache:user:42\nTTL 3600\nregion:cn', 'cache:user:42\nTTL 7200\nregion:cn\nstatus:active']
        }
      />
      <DevCard
        title={t('toolbox.diffResult')}
        icon="clone"
        tone="out"
        sub={t('toolbox.diffSummary', { a: counts.add, b: counts.drop, c: counts.change })}
        className="tx-diff-card"
        tools={
          <>
            {!json && (
              <>
                <button
                  type="button"
                  className="tk-card-mini"
                  disabled={!changedIndices.length}
                  onClick={() => jumpChange(-1)}
                  aria-label={t('toolbox.diffPrevChange')}
                >
                  <span>‹</span>
                  <span>{t('toolbox.diffPrevChange')}</span>
                </button>
                <button
                  type="button"
                  className="tk-card-mini"
                  disabled={!changedIndices.length}
                  onClick={() => jumpChange(1)}
                  aria-label={t('toolbox.diffNextChange')}
                >
                  <span>{t('toolbox.diffNextChange')}</span>
                  <span>›</span>
                </button>
              </>
            )}
            {diffPayloadText && (
              <button
                type="button"
                className="tk-card-mini"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(diffPayloadText)
                    .then(() => globalActions.notify('ok', t('toolbox.copied')))
                    .catch(() => globalActions.notify('err', t('toolbox.copyFailed')))
                }}
              >
                {copyLabel}
              </button>
            )}
            {exportJson && (
              <>
                <DevDownloadButton
                  value={diffPayloadText}
                  filename={json ? 'keyper-diff.patch.json' : 'keyper-diff.patch'}
                  label={t('toolbox.exportPatch')}
                  disabled={!diffPayloadText}
                />
                <DevSendMenu
                  value={exportJson}
                  targets={sendTargets}
                  disabled={!exportJson}
                />
                <button
                  type="button"
                  className="tk-card-mini"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(exportJson)
                      .then(() => globalActions.notify('ok', t('toolbox.copied')))
                      .catch(() => globalActions.notify('err', t('toolbox.copyFailed')))
                  }}
                >
                  {t('toolbox.diffCopyJson')}
                </button>
              </>
            )}
            {pages > 1 && (
              <>
                <button className="tk-card-mini" disabled={!current} onClick={() => setPage(current - 1)}>
                  ‹
                </button>
                {current + 1}/{pages}
                <button
                  className="tk-card-mini"
                  disabled={current + 1 === pages}
                  onClick={() => setPage(current + 1)}
                >
                  ›
                </button>
              </>
            )}
          </>
        }
      >
        {resultError ? (
          <DevStatus kind="err">{resultError}</DevStatus>
        ) : !a && !b ? (
          <DevStatus>{t('toolbox.inputHint')}</DevStatus>
        ) : (
          <>
            {!counts.add && !counts.drop && !counts.change && <DevStatus kind="ok">{t('toolbox.matchText')}</DevStatus>}
            {!!display.length && (
              <div className={`tx-table tx-diff-table-wrap${view === 'unified' && !json ? ' is-unified' : ''}`} ref={wrapRef}>
                <table className="tx-diff-table">
                  {view === 'unified' && !json ? (
                    <>
                      <thead>
                        <tr>
                          <th>{t('toolbox.diffOldLine')}</th>
                          <th>{t('toolbox.diffNewLine')}</th>
                          <th>{t('toolbox.diffSign')}</th>
                          <th>{t('toolbox.diffContent')}</th>
                        </tr>
                      </thead>
                      <tbody>{renderUnifiedRows(pagedItems)}</tbody>
                    </>
                  ) : (
                    <>
                      <thead>
                        <tr>
                          {json && <th>{t('toolbox.diffPath')}</th>}
                          <th>{t('toolbox.beforeText')}</th>
                          <th>{t('toolbox.afterText')}</th>
                        </tr>
                      </thead>
                      <tbody>{renderSplitRows(pagedItems)}</tbody>
                    </>
                  )}
                </table>
              </div>
            )}
          </>
        )}
      </DevCard>
    </Workbench>
  )
}