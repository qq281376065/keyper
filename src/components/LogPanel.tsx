import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { api } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useLogRecords } from '@/hooks/useLogRecords'
import { useI18n, type MsgKey } from '@/i18n'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import { globalHolder } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { ENGINES, engineMeta } from '@/utils/engine'
import { logActionKey } from '@/utils/log'
import { buildTimeline, LOG_FIELDS, type LogFilter, type LogSort, type LogTimeline } from '@/utils/logTimeline'
import { LOG_READ_LIMIT } from '@shared/limits'
import type { CacheEngine } from '@shared/types'
import '@/styles/log-panel.css'

export interface LogPanelProps {
  initialConnection?: string
  initialEngine?: CacheEngine
  closing?: boolean
  onClose: () => void
  onClosed: () => void
}

const FILTERS: [LogFilter, MsgKey][] = [
  ['all', 'logPanel.all'],
  ['changes', 'logPanel.changes'],
  ['deletes', 'common.delete'],
  ['failed', 'logPanel.failed'],
]

const FIELDS: Record<typeof LOG_FIELDS[number], MsgKey> = {
  time: 'logPanel.time',
  connection: 'logPanel.connection',
  action: 'common.operation',
  detail: 'common.details',
  result: 'logPanel.result',
  cost: 'logPanel.duration',
}

function formatDay(date: string): string {
  return date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function LogStamp() {
  const gradient = useId()
  return (
    <svg className="log-stamp" width="40" height="42" viewBox="0 0 42 44" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2=".4" y2="1">
          <stop stopColor="#ff805b" />
          <stop offset="1" stopColor="#c32718" />
        </linearGradient>
      </defs>
      <rect x="5" y="5" width="27" height="34" rx="6" fill="#e77255" transform="rotate(-11 19 19)" />
      <rect x="8" y="3.4" width="29" height="36" rx="6.6" fill="#aa2a19" />
      <rect x="8" y="2" width="29" height="36" rx="6.6" fill={`url(#${gradient})`} />
      <path d="M14 10h15M14 14h9M14 31h14" stroke="#ffdfcd" strokeWidth="2" strokeLinecap="round" />
      <path className="log-pen" d="M12 23h4l3-5 4.5 9 3-6 2 2H33" stroke="white" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

interface Option<T> {
  value: T
  label: string
  note?: string
}

function LogPicker<T extends string>({ icon, label, value, options, onSelect }: {
  icon: DialogIconName
  label: string
  value: T
  options: Option<T>[]
  onSelect: (value: T) => void
}) {
  const current = options.find((item) => item.value === value)
  const sorting = icon === 'sort-direction'
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        className={sorting ? 'log-sort' : 'log-picker'}
        aria-label={`${label} ${current?.label ?? ''}`}
        disabled={!options.length}
      >
        <DialogIcon name={icon} size={sorting ? 13 : 14} />
        <span className="log-cut">{current?.label ?? label}</span>
        {current?.note && <span className="log-size">{current.note}</span>}
        {!sorting && <DialogIcon name="chevron-down" size={11} className="log-chevron" />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="log-picker-menu" sideOffset={5} collisionPadding={8} align={sorting ? 'end' : 'start'}>
          {options.map((item) => (
            <DropdownMenu.Item
              key={item.value}
              className={item.value === value ? 'is-current' : ''}
              onSelect={() => onSelect(item.value)}
            >
              <span>{item.label}</span>
              {item.note && <small>{item.note}</small>}
              {item.value === value && <DialogIcon name="check" size={13} />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

type TimelineRow = LogTimeline['rows'][number]

function LogEvent({ row, position, expanded, onToggle, onCopy }: {
  row: TimelineRow
  position: number
  expanded: boolean
  onToggle: () => void
  onCopy: (detail: string) => void
}) {
  const { t } = useI18n()
  const { entry, time, tone } = row
  const actionKey = logActionKey(entry.action)
  const action = actionKey ? t(actionKey) : entry.action
  const engine = engineMeta(entry.engine)
  const details = useRef<HTMLDivElement>(null)
  const detailsId = useId()
  useEffect(() => {
    if (expanded) details.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])
  const status = entry.ok ? 'ok' : 'fail'
  const outcome = t(entry.ok ? 'logPanel.success' : 'logPanel.failed')
  const result = entry.result || outcome
  const cost = entry.costMs == null ? '—' : `${entry.costMs} ms`
  const command = entry.detail.match(/^(?:[A-Z]+|get|stats|set)\b/)?.[0]
  return (
    <div className={`log-event tone-${tone}${entry.ok ? '' : ' is-failed'}`}>
      <time>{time.slice(0, 8)}<i>{time.slice(8)}</i></time>
      <div className="log-track" aria-hidden="true"><i /></div>
      <div className="log-event-main">
        <div className={`log-card${expanded ? ' is-open' : ''}`}
          style={position < 12 ? { animationDelay: position * 22 + 'ms' } : undefined}>
          <button type="button" className="log-card-body" onClick={onToggle}
            aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined}>
            <span className="log-line">
              <span className="log-action log-cut">{action}</span>
              <span className="log-connection">
                <span className={`log-engine ${entry.engine}`} {...tipProps(engine.label)}>{engine.short}</span>
                <span className="log-cut" {...tipProps(entry.connectionName)}>{entry.connectionName}</span>
              </span>
              {entry.costMs != null && (
                <span className={`log-cost${entry.costMs > 50 ? ' is-slow' : ''}`}>{entry.costMs}<small>ms</small></span>
              )}
              <span className={`log-status ${status}`} {...tipProps(result)}>
                <DialogIcon name={entry.ok ? 'check-circle' : 'alert-circle'} size={13} />
                <span className="log-cut">{result}</span>
              </span>
            </span>
            <span className="log-command log-cut">{entry.detail || '—'}</span>
          </button>
          <button type="button" className="log-copy" onClick={() => onCopy(entry.detail)}
            aria-label={t('error.copyDetails')} {...tipProps(t('error.copyDetails'))}>
            <DialogIcon name="copy" size={13} />
          </button>
        </div>
        {expanded && (
          <div className="log-expansion" id={detailsId} ref={details}>
            <div className="log-detail-head">
              {t('logPanel.operationDetails')}
              <button type="button" onClick={() => onCopy(entry.detail)}>
                <DialogIcon name="copy" size={13} />{t('error.copyDetails')}
              </button>
            </div>
            <pre className="log-payload">{command && <b>{command}</b>}{entry.detail.slice(command?.length ?? 0) || (!command && '—')}</pre>
            <dl className="log-kv">
              <div><dt>{t('logPanel.connection')}</dt><dd>{entry.connectionName}</dd></div>
              <div><dt>{t('logPanel.engine')}</dt><dd>{engine.label}</dd></div>
              <div><dt>{t('common.operation')}</dt><dd>{action}</dd></div>
              <div><dt>{t('logPanel.time')}</dt><dd className="log-mono">{row.timestamp}</dd></div>
              <div><dt>{t('logPanel.duration')}</dt><dd>{cost}</dd></div>
              <div><dt>{t('logPanel.result')}</dt><dd className={status}>{outcome}{result !== outcome && ' · ' + result}</dd></div>
            </dl>
          </div>
        )}
      </div>
    </div>
  )
}

/** 分批挂载时间轴。小时计数和总计基于完整查询结果，不受已渲染数量影响。 */
function Timeline({ timeline, onCopy }: { timeline: LogTimeline; onCopy: (detail: string) => void }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<number | null>(null)
  const [limit, setLimit] = useState(80)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const observer = new IntersectionObserver(([item]) => {
      if (item.isIntersecting) setLimit((n) => n + 80)
    }, { root: el.parentElement, rootMargin: '420px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [limit, timeline.rows.length])

  return (
    <div className="log-timeline">
      {timeline.rows.slice(0, limit).map((row, i) => (
        <Fragment key={row.index}>
          {row.hour && row.hour !== timeline.rows[i - 1]?.hour && (
            <div className="log-hour">
              {row.hour}<small>{t('logPanel.countEntries', { count: timeline.hours.get(row.hour) ?? 0 })}</small>
            </div>
          )}
          <LogEvent row={row} position={i} expanded={expanded === row.index}
            onToggle={() => setExpanded(expanded === row.index ? null : row.index)} onCopy={onCopy} />
        </Fragment>
      ))}
      {timeline.rows.length > limit && <div ref={sentinel} aria-hidden="true" />}
    </div>
  )
}

/** 非模态右侧抽屉。保留左侧手柄作为唯一收起入口。 */
export function LogPanel({ closing, onClose, onClosed, initialConnection, initialEngine }: LogPanelProps) {
  const { state, notify } = useRedis()
  const { t, locale } = useI18n()
  useObservable(globalHolder)
  const [date, setDate] = useState('')
  const [connection, setConnection] = useState(initialConnection ?? '')
  const [engine, setEngine] = useState<CacheEngine | ''>(initialEngine ?? '')
  const [keyword, setKeyword] = useState('')
  const [filter, setFilter] = useState<LogFilter>('all')
  const [sort, setSort] = useState<LogSort>('time-desc')
  const search = useRef<HTMLInputElement>(null)
  const drawer = useRef<HTMLElement>(null)
  const logs = useLogRecords({ date, engine: engine || undefined, connection, keyword: keyword.trim() })
  const timeline = useMemo(() => buildTimeline(logs.filtered, filter, sort, locale), [logs.filtered, filter, sort, locale])
  const names = new Set(state.connections.map((item) => item.name))
  for (const entry of logs.entries) names.add(entry.connectionName)
  if (connection) names.add(connection)
  const sortOptions = LOG_FIELDS.flatMap((key) => {
    const field = t(FIELDS[key])
    return [
      { value: `${key}-desc` as const, label: t('logPanel.sortDesc', { field }) },
      { value: `${key}-asc` as const, label: t('logPanel.sortAsc', { field }) },
    ]
  })
  const filtered = Boolean(engine || connection || keyword || filter !== 'all')
  const canReset = filtered || sort !== 'time-desc' || logs.date !== logs.dates[0]?.date
  const total = logs.capped ? `${LOG_READ_LIMIT}+` : logs.entries.length
  const count = timeline.rows.length

  function reset(): void {
    setDate('')
    setConnection('')
    setEngine('')
    setKeyword('')
    setFilter('all')
    setSort('time-desc')
  }

  async function copyDetail(detail: string): Promise<void> {
    if (!detail) {
      notify('err', t('logPanel.noDetailsCopyForRow'))
      return
    }
    const done = await copyText(detail)
    notify(done ? 'ok' : 'err', done ? t('logPanel.copiedDetails') : t('common.copyFailedCheckClipboardPermissions'))
  }

  async function openDir(): Promise<void> {
    const res = await api.log.openDir()
    if (res.ok) notify('ok', res.data.message ?? t('common.openedLogDirectory'))
    else notify('err', res.error)
  }

  useEffect(() => {
    // 打开时让快捷键在抽屉内生效。切回工作区后不抢走其他输入框的按键。
    drawer.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    function shortcut(event: KeyboardEvent): void {
      if (closing || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.target !== document.body && !drawer.current?.contains(event.target as Node)) return
      if (event.key !== '/' || event.target === search.current) return
      event.preventDefault()
      search.current?.focus()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [closing])

  return (
    <div className={`log-layer s-log-panel${closing ? ' closing' : ''}`}>
      <button type="button" className="drawer-handle" aria-label={t('logPanel.collapsePanel')}
        {...tipProps(t('logPanel.collapsePanel'))} onClick={onClose}>
        <DialogIcon name="arrow-right" size={15} />
      </button>
      <aside ref={drawer} className="log-drawer" tabIndex={-1} role="dialog" aria-label={t('common.activityLog')}
        onAnimationEnd={(event) => {
          if (closing && event.target === event.currentTarget && event.animationName === 'log-drawer-out') onClosed()
        }}>
        <div className="log-header">
          <LogStamp />
          <div className="log-heading">
            <div className="log-title">
              <h2>{t('common.activityLog')}</h2>
              <span className="log-count" {...(logs.capped ? tipProps(t('logPanel.limited', { count: LOG_READ_LIMIT })) : {})}>
                {t('logPanel.countEntries', { count: total })}
              </span>
            </div>
            <div className="log-sub">{t('logPanel.logManualActionsOnly')}</div>
          </div>
          <button type="button" className="log-square" onClick={logs.refresh} disabled={logs.loading}
            {...tipProps(t('common.refresh'))} aria-label={t('common.refresh')}>
            <DialogIcon name="refresh" size={15} />
          </button>
          <button type="button" className="log-square" onClick={openDir}
            {...tipProps(t('logPanel.openLogDirectory'))} aria-label={t('logPanel.openLogDirectory')}>
            <DialogIcon name="folder-open" size={15} />
          </button>
        </div>
        <div className="log-filters">
          <div className="log-toolbar">
            <LogPicker icon="calendar" label={t(logs.dates.length ? 'logPanel.date' : 'logPanel.noLogsYet')}
              options={logs.dates.map((d) => ({ value: d.date, label: formatDay(d.date), note: formatSize(d.size) }))}
              value={logs.date ?? ''} onSelect={setDate} />
            <LogPicker<CacheEngine | ''> icon="layers" label={t('logPanel.engine')} value={engine} onSelect={setEngine}
              options={[{ value: '', label: t('logPanel.allModules') }, ...ENGINES.map((e) => ({ value: e.key, label: e.label }))]} />
            <LogPicker icon="database" label={t('logPanel.connection')} value={connection} onSelect={setConnection}
              options={[{ value: '', label: t('logPanel.allConnections') }, ...Array.from(names, (name) => ({ value: name, label: name }))]} />
            <div className="log-find">
              <DialogIcon name="search" size={14} />
              <input ref={search} value={keyword} onChange={(event) => setKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing) setKeyword('')
                }}
                placeholder={t('logPanel.filterOperationDetailsResult')} aria-label={t('logPanel.filterOperationDetailsResult')}
                aria-keyshortcuts="/" spellCheck={false} autoComplete="off" />
              {keyword ? (
                <button type="button" aria-label={t('filterBox.clearSearch')} {...tipProps(t('filterBox.clearSearch'))}
                  onClick={() => { setKeyword(''); search.current?.focus() }}>
                  <DialogIcon name="cancel" size={12} />
                </button>
              ) : <kbd aria-hidden="true">/</kbd>}
            </div>
          </div>
          <div className="log-meta">
            <div className="log-tabs">
              {FILTERS.map(([id, key]) => (
                <button key={id} type="button" className={`log-tab is-${id}`} aria-pressed={filter === id}
                  onClick={() => setFilter(id)}>
                  {id !== 'all' && <i />}{t(key)}<b>{timeline.counts[id]}</b>
                </button>
              ))}
            </div>
            <LogPicker<LogSort> icon="sort-direction" label={t('logPanel.sort')}
              options={sortOptions} value={sort} onSelect={setSort} />
            {canReset && (
              <button type="button" className="log-reset" onClick={reset} aria-label={t('logPanel.reset')} {...tipProps(t('logPanel.reset'))}>
                <DialogIcon name="reset" size={13} /><span>{t('logPanel.reset')}</span>
              </button>
            )}
          </div>
        </div>
        <div className="log-content" aria-busy={logs.loading}>
          {logs.loading ? (
            <div className="log-empty" role="status"><span className="spinner" />{t('logPanel.loadingLogs')}</div>
          ) : count ? (
            <Timeline key={JSON.stringify([logs.date, engine, connection, keyword, filter, sort])}
              timeline={timeline} onCopy={copyDetail} />
          ) : (
            <div className="log-empty">
              <DialogIcon name="search" size={26} />
              <span>{t(filtered ? 'logPanel.noResults' : 'logPanel.noLogEntriesForDate')}</span>
              {canReset ? <button type="button" onClick={reset}>{t('logPanel.reset')}</button>
                : <small>{t('logPanel.logsAppearHereAfterYou')}</small>}
            </div>
          )}
        </div>
        <footer className="log-footer">
          <button type="button" className="log-path" {...tipProps(logs.path || t('logPanel.openLogDirectory'))}
            aria-label={t('logPanel.openLogDirectory')} onClick={openDir}>
            <DialogIcon name="folder" size={14} /><span className="log-cut">{logs.path || '—'}</span>
          </button>
          <div className="log-summary">
            <span>{t('logPanel.success')} <b>{count - timeline.failures}</b></span>
            <span>{t('logPanel.failed')} <b className={timeline.failures ? 'fail' : ''}>{timeline.failures}</b></span>
          </div>
          <span className="log-divider" />
          <span className="log-stat" aria-live="polite"><b>{count}</b> / {t('logPanel.countEntries', { count: total })}</span>
        </footer>
      </aside>
    </div>
  )
}

export default LogPanel
