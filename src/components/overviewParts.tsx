import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { useRedis, type ConnectionItem } from '@/store/useRedis'
import { copyText } from '@/utils/clipboard'
import type { TFunction } from '@shared/i18n'

export interface OverviewCard {
  icon: 'server' | 'memory' | 'activity'
  label: string
  value: string
  unit?: string
  rows: Array<{ label: string; value: string; tone?: 'warn' | 'bad' }>
}

export interface OverviewGroup {
  section: string
  label: string
  icon: DialogIconName
  entries: Array<{ key: string; value: string; label: string }>
  /** Slab 仍展示包含数量、年龄和淘汰数的完整表格。 */
  table?: ReactNode
}

export function formatUptime(seconds: number, t: TFunction): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  if (seconds < 60) return t('bulkOpsPanel.seconds', { seconds: Math.floor(seconds) })
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return t('memcachedOverview.daysHours', { days, hours })
  if (hours > 0) return t('memcachedOverview.hoursMinutes', { hours, minutes })
  return t('memcachedOverview.minutes', { minutes })
}

/** 没有读请求时没有命中率，不能按 0% 告警。 */
export function overviewHitRate(hits?: string, misses?: string): number | undefined {
  if (!hits?.trim() || !misses?.trim()) return undefined
  const hit = Number(hits)
  const miss = Number(misses)
  const total = hit + miss
  return Number.isFinite(total) && hit >= 0 && miss >= 0 && total > 0 ? hit / total * 100 : undefined
}

/** Redis INFO 的人类可读格式有时省略 B。优先使用原始字节数绘图。 */
export function memoryReading(text?: string) {
  const parts = text?.trim().match(/^(\d+(?:\.\d+)?)\s*([KMGTPE]?)(?:i?B)?$/i)
  if (!parts) return { value: text || '—', unit: '', bytes: undefined }
  const size = parts[2].toUpperCase()
  return {
    value: parts[1],
    unit: size + 'B',
    bytes: Number(parts[1]) * 1024 ** (' KMGTPE'.indexOf(size || ' ')),
  }
}

function stackArt(mc: boolean) {
  return (
    <svg viewBox="0 0 106 78" className="vh-stack" aria-hidden="true">
      {[2, 1, 0].map((i) => (
        <g key={i} transform={`translate(0 ${i * 14})`}>
          <path d="M9 19Q6 22 10 25L49 42Q53 44 57 42L96 25Q99 23 97 19V26Q98 30 95 32L57 49Q53 51 49 49L10 32Q8 31 8 27Z"
            fill={`color-mix(in srgb,currentColor ${88 - i * 8}%,black)`} />
          <path d="M9 19 48 2Q53 0 58 2L97 19Q101 22 96 25L58 42Q53 44 48 42L9 25Q4 22 9 19Z"
            fill={`color-mix(in srgb,currentColor ${88 - i * 9}%,white)`} stroke="var(--bg-panel)" strokeWidth="1.6" />
          <path d="M53 43v7l42-18 2-6Z" fill="#0002" />
          <path d="M17 31l6 2.7" stroke="white" strokeOpacity=".86" strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
      {mc ? <path d="m32 21 14-6 7 7 8-7 14 6" stroke="white" fill="none" strokeWidth="5" strokeLinecap="round" />
        : <g fill="white"><ellipse cx="39" cy="22" rx="9" ry="4" />
          <path d="m54 7 4 4 8 1-6 3 1 4-7-3-8 2 3-4-6-3h9zm2 16 12-5 12 5-12 5zM40 29l19-1-6 7z" /></g>}
    </svg>
  )
}

function memoryChart(values: number[], gradient: string) {
  if (!values.length) return null
  const low = Math.min(...values)
  const high = Math.max(...values)
  const points = values.map((v, i) => ({
    x: values.length === 1 ? 126 : 4 + 122 * i / (values.length - 1),
    y: high === low ? 27 : 49 - 43 * (v - low) / (high - low),
  }))
  const last = points[points.length - 1]
  let path = `M${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const mid = (a.x + b.x) / 2
    path += ` C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`
  }
  return (
    <svg viewBox="0 0 130 55" preserveAspectRatio="none" className="vh-wave" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {values.length > 1 ? (
        <>
          <path d={path + 'V55H4Z'} fill={`url(#${gradient})`} />
          <path className="vh-plot" d={path} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"
            strokeWidth="1.7" pathLength={1} />
        </>
      ) : <path d="M4 27H126" stroke="currentColor" strokeOpacity=".42" strokeDasharray="3 4" />}
      <circle cx={last.x} cy={last.y} r="4" fill="currentColor" stroke="var(--bg-panel)" strokeWidth="1.5" />
    </svg>
  )
}

function hitRing(rate?: number) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="39" fill="none" stroke="var(--border)" strokeWidth="9" />
      {rate != null && (
        <circle className="vh-ring" cx="50" cy="50" r="39" fill="none" pathLength={1} stroke="currentColor"
          strokeDasharray={`${Math.max(0, Math.min(1, rate / 100))} 1`} strokeWidth="9" transform="rotate(-90 50 50)" />
      )}
      {rate == null ? <path d="M38 50H62" stroke="currentColor" strokeWidth="5" />
        : rate >= 95 ? <path d="m34 51 11 10 21-23" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="5" />
          : <path d="M50 33V53M50 65v1" stroke="currentColor" strokeLinecap="round" strokeWidth="6" />}
    </svg>
  )
}

const STATUS: Record<ConnectionItem['status'], MsgKey> = {
  connected: 'connectionTooltip.statusConnected',
  disconnected: 'connectionTooltip.statusDisconnected',
  connecting: 'connectionTooltip.statusConnecting',
  error: 'connectionTooltip.statusError',
}

/** 详情页只消费本连接已有的刷新和监控样本，不另起轮询。 */
export function useOverviewSummary(connection: ConnectionItem | null | undefined) {
  const { t, locale } = useI18n()
  const { notify } = useRedis()
  const gradient = 'vh-memory-' + useId().replace(/:/g, '')
  const mc = connection?.engine === 'memcached'
  const status = connection?.status ?? 'disconnected'
  const endpoint = connection ? `${connection.host}:${connection.port}` : ''
  const [updated, setUpdated] = useState<number>()
  const [history, setHistory] = useState<number[]>([])
  useEffect(() => {
    setHistory([])
    setUpdated(undefined)
  }, [connection?.id, status])

  const recordMemory = useCallback((bytes: number) => {
    if (Number.isFinite(bytes) && bytes >= 0) setHistory((prev) => [...prev.slice(-28), bytes])
  }, [])

  const recordRefresh = useCallback((bytes?: number) => {
    setUpdated(Date.now())
    if (bytes != null) recordMemory(bytes)
  }, [recordMemory])

  async function copyEndpoint() {
    const ok = await copyText(endpoint)
    notify(ok ? 'ok' : 'err', ok ? t('connectionActions.copiedConnectionAddress') : t('common.copyFailedCheckClipboardPermissions'))
  }

  function header(busy: boolean, refresh: () => Promise<void>, uptime?: string, db?: number) {
    const label = t(mc ? 'memcachedOverview.refreshStatistics' : 'serverOverview.refreshEverythingPage')
    return (
      <header className="ov-head">
        <div className="vh-avatar">{stackArt(mc)}</div>
        <div className="ov-ident">
          <div className="vh-name-row">
            <h2 className="ov-name" {...tipProps(connection?.name ?? '')}>{connection?.name ?? t('memcachedOverview.currentInstance')}</h2>
            <ConnectionEnvBadge environment={connection?.environment} readOnlyProtected={connection?.readOnlyProtected} />
            {!mc && db != null && <span className="vh-db mono">db{db}</span>}
          </div>
          <div className="ov-endpoint mono">
            <span>{mc ? 'Memcached' : 'Redis'} · {endpoint}</span>
            {endpoint && (
              <button className="vh-copy" onClick={() => void copyEndpoint()} aria-label={t('connectionActions.copyConnectionAddress')}
                {...tipProps(t('connectionActions.copyConnectionAddress'))}><DialogIcon name="copy" size={12} /></button>
            )}
            {connection?.sshEnabled && <span className="ov-ssh">SSH{connection.sshHost ? ' · ' + connection.sshHost : ''}</span>}
          </div>
        </div>
        <div className="vh-meta">
          <span className={`vh-status ${status}`}><i />{t(STATUS[status])}</span>
          {status === 'connected' && connection?.latency != null && (
            <span className="mono" {...tipProps(t('connectionTooltip.latency'))}>{connection.latency} ms</span>
          )}
          {status === 'connected' && uptime && <span className="vh-uptime">{t('memcachedOverview.uptime')} {uptime}</span>}
          {updated && <time className="mono" {...tipProps(t('overview.updated'))}>
            {new Date(updated).toLocaleTimeString(locale, { hour12: false })}</time>}
        </div>
        <button className="ov-refresh" disabled={busy || status !== 'connected'} {...tipProps(label)}
          aria-label={label} onClick={() => void refresh()}>
          <DialogIcon name="refresh" size={14} className={busy ? 'ti spin' : 'ti'} />
          <span>{busy ? t('memcachedOverview.refreshing') : t('common.refresh')}</span>
        </button>
      </header>
    )
  }

  function cards(items: OverviewCard[], hitRate?: number) {
    const tone = hitRate == null ? 'unknown' : hitRate >= 95 ? 'healthy' : hitRate < 90 ? 'low' : 'neutral'
    return (
      <div className={mc ? 'ov-cards mc-cards' : 'ov-cards'}>
        {items.map(({ icon, label, value, unit, rows }) => (
          <section key={icon} className={`ov-card vh-${icon} ${icon === 'activity' ? tone : ''}`}>
            <div className="vh-top">
              <div className="vh-number">
                <h3 className="ov-card-title"><DialogIcon name={icon} size={15} />{label}</h3>
                <div className="vh-figure">{value}{unit && <small>{unit}</small>}</div>
              </div>
              <div className="vh-art" {...(icon === 'memory' ? tipProps(t('overview.memoryHistory', { count: history.length })) : {})}>
                {icon === 'server' ? stackArt(mc) : icon === 'memory' ? memoryChart(history, gradient) : hitRing(hitRate)}
              </div>
            </div>
            <dl className="ov-rows">
              {rows.map((row) => (
                <div className="ov-row" key={row.label}>
                  <dt>{row.label}</dt>
                  <dd className={`mono ${row.tone ?? ''}`}>{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    )
  }

  return { header, cards, recordRefresh, recordMemory }
}

export function filterOverview(groups: OverviewGroup[], keyword: string, exact: boolean) {
  const query = keyword.trim()
  if (!query) return groups
  const needle = query.toLowerCase()
  return groups.map((group) => ({
    ...group,
    entries: group.entries.filter(({ key, value, label }) => exact ? key === query
      : [key, value, label].some((part) => part.toLowerCase().includes(needle))),
  })).filter((group) => group.entries.length)
}

/** 原始值直接用于剪贴板，空值占位符、截断和译名只影响展示。 */
export function useOverviewFields(groups: OverviewGroup[], id: string | null, mc = false) {
  const { t } = useI18n()
  const { notify } = useRedis()
  const [selected, setSelected] = useState<string>()
  const [search, setSearch] = useState('')
  const [exact, setExact] = useState(false)
  const [all, setAll] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setSelected(undefined)
    setSearch('')
    setExact(false)
    setAll(false)
    setCollapsed(new Set())
  }, [id])

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key !== '/' || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select'))) return
      if (!input.current?.getClientRects().length || document.querySelector('.s-log-panel, [role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return
      e.preventDefault()
      input.current.focus()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  async function copy(value: string) {
    const ok = await copyText(value)
    notify(ok ? 'ok' : 'err', ok ? t('toolbox.copied') : t('common.copyFailedCheckClipboardPermissions'))
  }

  function toggle(section: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(section)) next.delete(section)
      else next.add(section)
      return next
    })
  }

  const current = groups.find((g) => g.section === selected) ?? groups[0]
  const searching = !!search.trim()
  const results = searching ? filterOverview(groups, search, exact) : all ? groups : current ? [current] : []
  const count = results.reduce((n, group) => n + group.entries.length, 0)
  const countText = !all && !searching && current?.table
    ? t('memcachedOverview.countClasses', { count })
    : t('memcachedOverview.countItems', { count })
  const clearSearch = () => { setSearch(''); input.current?.focus() }
  const title = searching ? t('overview.results') : all
    ? t(mc ? 'memcachedOverview.allStats' : 'serverOverview.redisInfoDetails') : current?.label
  const placeholder = exact ? t('memcachedOverview.fullFieldName') : t('overview.search')

  return (
    <section className="ov-detail-card" aria-label={t(mc ? 'memcachedOverview.allStats' : 'serverOverview.redisInfoDetails')}>
      <nav className="ov-info-nav" aria-label={t('serverOverview.infoSectionsNav')}>
        <div className="vh-nav-title">
          <span>{t('overview.groups')}</span>
          <span className="mono" {...tipProps(t('serverOverview.countParagraphs', { count: groups.length }))}>{groups.length}</span>
        </div>
        {groups.map((group) => {
          const on = !all && !searching && group === current
          return (
            <button key={group.section} className={`ov-info-tab${on ? ' active' : ''}`} aria-pressed={on}
              onClick={() => { setSelected(group.section); setSearch(''); setAll(false) }}>
              <DialogIcon name={group.icon} size={14} />
              <span>{group.label}</span>
              <span className="ov-info-count mono">{group.entries.length}</span>
            </button>
          )
        })}
        <button className={`ov-info-tab vh-all${all && !searching ? ' active' : ''}`}
          aria-pressed={all && !searching} onClick={() => { setAll(true); setSearch(''); setCollapsed(new Set()) }}>
          <DialogIcon name="list" size={14} />{t('logPanel.all')}
        </button>
      </nav>
      <div className="vh-sheet">
        <header className="ov-detail-head">
          <h3>{title}</h3>
          <span className="mono" aria-live="polite">{countText}</span>
          <div className="vh-search">
            <DialogIcon name="search" size={13} />
            <input ref={input} type="text" placeholder={placeholder} aria-label={mc ? t('memcachedOverview.searchFieldNames') : placeholder} spellCheck={false} value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) clearSearch() }} />
            {search ? (
              <button onClick={clearSearch} aria-label={t('filterBox.clearSearch')} {...tipProps(t('memcachedOverview.clear'))}>
                <DialogIcon name="cancel" size={12} />
              </button>
            ) : <kbd>/</kbd>}
          </div>
          {mc && (
            <button className="vh-exact" aria-pressed={exact} onClick={() => setExact(!exact)}
              {...tipProps(t(exact ? 'memcachedOverview.exactMatch' : 'memcachedOverview.fuzzyMatch'))}>
              {exact && <DialogIcon name="check" size={12} />}{t('keyBrowser.exactMatch')}
            </button>
          )}
        </header>
        {!results.length && (
          <div className="vh-empty">
            <DialogIcon name="search" size={23} />
            {searching ? t('memcachedOverview.noStatsItemsMatchFilter', { filter: search }) : t('serverOverview.noDetailData')}
            {searching && exact && t('memcachedOverview.exactMatchHint')}
            {searching && <button className="btn tiny" onClick={clearSearch}>{t('filterBox.clearSearch')}</button>}
          </div>
        )}
        {results.map((group) => {
          const closed = all && !searching && collapsed.has(group.section)
          return (
            <section key={group.section} className="vh-group">
              {(all || searching) && (
                searching ? <h4 className="vh-group-title">{group.label}</h4> : (
                  <button className="vh-group-title" aria-expanded={!closed} onClick={() => toggle(group.section)}>
                    <DialogIcon name={closed ? 'chevron-right' : 'chevron-down'} size={12} />
                    {group.label} <span className="mono">{group.entries.length}</span>
                  </button>
                )
              )}
              {!closed && (group.table && !searching ? group.table : group.entries.length ? (
                <table className="vh-fields">
                  <thead>
                    <tr>
                      <th>{t('overview.metric')}</th><th>{t('editHashFieldDialog.fieldName')}</th>
                      <th>{t('overview.currentValue')}</th><th aria-label={t('common.copy')} />
                    </tr>
                  </thead>
                  <tbody>
                    {group.entries.map(({ key, label, value }) => (
                      <tr key={key} className="ov-field">
                        <th scope="row">{label}</th><td className="mono">{key}</td>
                        <td className="mono">{value || '—'}</td>
                        <td>
                          <button className="vh-copy" onClick={() => void copy(value)}
                            aria-label={t('jv.ctxCopyValue') + ' ' + key} {...tipProps(t('jv.ctxCopyValue'))}>
                            <DialogIcon name="copy" size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <div className="vh-empty">{t('serverOverview.noDetailData')}</div>)}
            </section>
          )
        })}
      </div>
    </section>
  )
}
