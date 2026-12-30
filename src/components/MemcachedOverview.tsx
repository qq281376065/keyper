import { useCallback, useEffect, useRef, useState } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { MetricsCard } from '@/components/MetricsCard'
import { tipProps } from '@/components/tip'
import { t as translate, useI18n } from '@/i18n'
import { formatUptime, memoryReading, overviewHitRate, useOverviewFields, useOverviewSummary, type OverviewCard, type OverviewGroup } from '@/components/overviewParts'
import { globalHolder } from '@/store/global'
import { useObservable } from '@/store/subscription'
import { useSessionFields } from '@/hooks/useSessionStore'
import { api } from '@/api'
import { useRedis } from '@/store/useRedis'
import { formatBytes } from '@/utils/format'
import { emitMcKeysChanged } from '@/utils/memcachedEvents'
import type { MsgKey } from '@shared/i18n'
import type { MemcachedOverview, MemcachedSlab } from '@shared/types'

/**
 * Memcached 服务端信息面板。
 *
 * 与 Redis 的 ServerOverview 是**两个独立组件**，不做成"一个组件里两套分支"：
 *   · 两者的页签语义完全不同（Redis 是 9 段落 INFO / 慢查询 / 内存 / Pub-Sub；
 *     Memcached 是 统计 / 设置）；
 *   · 合并会让单个文件膨胀到难以维护，且任一侧改动都要重新理解另一侧；
 *   · 隔离之后，Memcached 面板出错不会波及 Redis 面板的渲染路径。
 *
 * 设计取舍：
 *   1. Memcached 没有"库"的概念，因此不出现任何 db 相关 UI；
 *   2. 键浏览统一走左侧键栏（含 slab 分组、搜索、删除），详情页不再重复一份；
 *   3. 服务、内存、状态三组关键数字放在顶部卡片；
 *   4. 所有数值都可能因为服务端禁用而未提供，一律显示 `—` 而不是 0 ——
 *      0 会被读成"确实是零"，而 `—` 表示"没拿到"。
 */

type Tab = 'stats' | 'settings' | 'monitor'

const TABS: Array<{ key: Tab; label: MsgKey; icon: DialogIconName }> = [
  { key: 'stats', label: 'memcachedOverview.stats', icon: 'info' },
  { key: 'settings', label: 'memcachedOverview.settings', icon: 'settings' },
  { key: 'monitor', label: 'metricsCard.title', icon: 'chart' },
]

const STAT_LABELS: Record<string, MsgKey> = {
  version: 'memcachedOverview.version', pid: 'serverOverview.processId', threads: 'memcachedOverview.threads',
  uptime: 'overview.uptimeSeconds', curr_connections: 'memcachedOverview.currentConnection',
  time: 'overview.serverTime',
  pointer_size: 'overview.pointerSize',
  max_connections: 'overview.maxConnections',
  rejected_connections: 'overview.rejected',
  delete_hits: 'overview.deletes',
  delete_misses: 'overview.deleteMisses',
  bytes_read: 'overview.inputBytes', bytes_written: 'overview.outputBytes',
  total_connections: 'serverOverview.totalConnections', curr_items: 'memcachedOverview.currentEntry',
  total_items: 'memcachedOverview.totalEntries', bytes: 'memcachedOverview.used', limit_maxbytes: 'memcachedOverview.limit',
  evictions: 'memcachedOverview.evictions', get_hits: 'serverOverview.hitCount', get_misses: 'serverOverview.misses',
  cmd_get: 'overview.gets', cmd_set: 'overview.sets', reclaimed: 'overview.reclaimed',
}

/** 取数值，缺失时给 undefined 而不是 0 —— 让界面能区分"零"与"没数据" */
function num(stats: Record<string, string>, key: string): number | undefined {
  const raw = stats[key]
  if (raw === undefined || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/** 百分比：命中率这类指标缺失分母时返回 undefined */
function pct(hit: number | undefined, total: number | undefined): number | undefined {
  if (hit === undefined || total === undefined || total <= 0) return undefined
  return (hit / total) * 100
}

export function MemcachedOverview() {
  const { t, locale } = useI18n()
  useObservable(globalHolder)
  useSessionFields(['activeId', 'mcRefreshSeq'])
  const { state, activateAndRefresh, askConfirm, notify } = useRedis()
  const connection = state.connections.find((item) => item.id === state.activeId)
  const id = state.activeId

  const { header, cards, recordRefresh, recordMemory } = useOverviewSummary(connection)
  const [tab, setTab] = useState<Tab>('stats')
  const [overview, setOverview] = useState<MemcachedOverview | null>(null)
  const [slabs, setSlabs] = useState<MemcachedSlab[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sequence = useRef(0)
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(
    async () => {
      if (!id) return
      const seq = ++sequence.current
      setLoading(true)
      setError(null)
      try {
        const res = await api.memcached.overview(id)
        if (!aliveRef.current || seq !== sequence.current) return
        if (!res.ok) throw new Error(res.error)
        setOverview(res.data)
        recordRefresh(num(res.data.stats, 'bytes'))
        const slabRes = await api.memcached.slabs(id)
        if (!aliveRef.current || seq !== sequence.current) return
        setSlabs(slabRes.ok ? slabRes.data : [])
        if (!slabRes.ok) setError(slabRes.error)
      } catch (err) {
        if (aliveRef.current && seq === sequence.current) setError(err instanceof Error ? err.message : translate('common.loadFailed'))
      } finally {
        if (aliveRef.current && seq === sequence.current) setLoading(false)
      }
    },
    [id, recordRefresh],
  )

  const connected = connection?.status === 'connected'
  useEffect(() => {
    setOverview(null)
    setSlabs([])
    setLoading(false)
    setError(null)
    if (connected) void load()
    return () => { sequence.current++ }
  }, [connected, id, load])

  const lastRefresh = useRef(state.mcRefreshSeq)
  useEffect(() => {
    if (lastRefresh.current === state.mcRefreshSeq) return
    lastRefresh.current = state.mcRefreshSeq
    if (connected) void load()
  }, [connected, load, state.mcRefreshSeq])

  async function refreshAll(): Promise<void> {
    if (id && !loading) await activateAndRefresh(id)
  }

  async function flushAll(): Promise<void> {
    if (!id) return
    await askConfirm({
      scene: 'command',
      scope: t('confirm.instanceScope'),
      target: { connectionId: id },
      title: t('memcachedOverview.clearAllData'),
      message: t('memcachedOverview.flushAllRunClearCached'),
      details: [
        { label: t('memcachedOverview.instance'), value: `${connection?.host ?? ''}:${connection?.port ?? ''}`, mono: true },
        { label: t('memcachedOverview.currentEntry'), value: String(num(overview?.stats ?? {}, 'curr_items') ?? '—'), mono: true },
      ],
      warning: t('memcachedOverview.irreversibleAllEncompassing'),
      confirmText: t('common.clear'),
      danger: true,
      force: true,
    }, async () => {
      const res = await api.memcached.flush(id)
      if (res.ok && res.data.ok) {
        notify('ok', res.data.message ?? t('memcachedOverview.cleared'))
        await load()
        emitMcKeysChanged(id)
      } else {
        notify('err', res.ok ? (res.data.message ?? t('memcachedOverview.clearFailed')) : res.error)
      }
    })
  }

  const stats = overview?.stats ?? {}
  const usedBytes = num(stats, 'bytes')
  const limitBytes = num(stats, 'limit_maxbytes')
  const usage = pct(usedBytes, limitBytes)
  const evictions = num(stats, 'evictions')
  const currConn = num(stats, 'curr_connections')
  const version = overview?.version || connection?.version || '—'
  const uptime = num(stats, 'uptime')

  const rate = overviewHitRate(stats.get_hits, stats.get_misses)
  const memory = memoryReading(usedBytes == null ? undefined : formatBytes(usedBytes))
  const items: OverviewCard[] = [
    {
      icon: 'server', label: t('memcachedOverview.version'), value: version,
      rows: [
        { label: t('memcachedOverview.threads'), value: stats.threads ?? '—' },
        { label: t('memcachedOverview.uptime'), value: uptime == null ? '—' : formatUptime(uptime, t) },
      ],
    },
    {
      icon: 'memory', label: t('serverOverview.usedMemory'), value: memory.value, unit: memory.unit,
      rows: [
        { label: t('memcachedOverview.limit'), value: limitBytes == null ? '—' : formatBytes(limitBytes) },
        { label: t('memcachedOverview.usage'), value: usage == null ? '—' : usage.toFixed(1) + '%',
          tone: usage != null && usage > 90 ? 'warn' : undefined },
      ],
    },
    {
      icon: 'activity', label: t('serverOverview.hitRate'),
      value: rate?.toLocaleString(locale, { maximumFractionDigits: 2 }) ?? '—', unit: rate == null ? undefined : '%',
      rows: [
        { label: t('memcachedOverview.currentConnection'), value: currConn?.toLocaleString(locale) ?? '—' },
        { label: t('memcachedOverview.evictions'), value: evictions?.toLocaleString(locale) ?? '—',
          tone: evictions != null && evictions > 0 ? 'bad' : undefined },
        { label: t('memcachedOverview.totalEntries'), value: num(stats, 'total_items')?.toLocaleString(locale) ?? '—' },
      ],
    },
  ]
  const groups: OverviewGroup[] = [
    { section: 'server', label: t('memcachedOverview.service'), icon: 'server', entries: [] },
    { section: 'memory', label: t('common.memory'), icon: 'memory', entries: [] },
    { section: 'commands', label: t('overview.commands'), icon: 'terminal', entries: [] },
  ]
  for (const [key, value] of Object.entries(stats)) {
    const group = /^(?:cmd_|get_|set_|delete_|incr_|decr_|cas_|touch_|flush_|auth_)/.test(key) ? 2
      : /^(?:bytes$|limit_maxbytes|curr_items|total_items|evict|reclaim|slab_|malloc|lru_|expired_)/.test(key) ? 1 : 0
    const label = STAT_LABELS[key]
    groups[group].entries.push({ key, value, label: label ? t(label) : key.replaceAll('_', ' ') })
  }
  groups.push({
    section: 'slabs', label: t('memcachedOverview.slabDistribution'), icon: 'layers',
    entries: slabs.map((item) => ({
      key: 'items:' + item.slab + ':number', label: 'slab ' + item.slab, value: String(item.count),
    })),
    table: slabs.length ? (
      <table className="mc-table">
        <thead>
          <tr>
            <th>slab</th>
            <th>{t('memcachedOverview.entries')}</th>
            <th>{t('memcachedOverview.oldestEntry')}</th>
            <th>{t('memcachedOverview.evictions')}</th>
          </tr>
        </thead>
        <tbody>
          {slabs.map((slab) => (
            <tr key={slab.slab}>
              <td className="mono">{slab.slab}</td>
              <td className="mono">{slab.count}</td>
              <td className="mono">{formatUptime(slab.age, t)}</td>
              <td className={`mono${slab.evicted > 0 ? ' bad' : ''}`.trim()}>{slab.evicted}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="mc-empty">{t('memcachedOverview.currentInstanceNoCached')}</p>
    ),
  })
  const fields = useOverviewFields(groups, id, true)

  return (
    <div className="overview s-mc-overview s-value-home">
      <section className="ov-band">
        {header(loading, refreshAll, uptime == null ? undefined : formatUptime(uptime, t))}
        {loading && !overview ? (
          <div className="ov-loading">
            <span className="ov-badge">Memcached</span>
            <p>{t('memcachedOverview.readingStatistics')}</p>
            <p className="ov-hint">{t('memcachedOverview.ifThereNoResponseFor')}</p>
          </div>
        ) : cards(items, rate)}
      </section>

      {error ? (
        <div className="mc-error">
          <DialogIcon name="warning" size={14} />
          <span>{error}</span>
          <button className="mc-retry" onClick={() => void load()}>
            {t('memcachedOverview.retry')}
          </button>
        </div>
      ) : null}

      {!(loading && !overview) && <>

          <nav className="ov-tabs mc-tabs">
            {TABS.map((item) => (
              <button
                key={item.key}
                className={`ov-tab${tab === item.key ? ' active' : ''}`}
                aria-pressed={tab === item.key}
                onClick={() => setTab(item.key)}
              >
                <DialogIcon name={item.icon} size={13} className="ov-tab-ico" />
                {t(item.label)}
              </button>
            ))}
          </nav>

          {/* 页签常驻、display 切换：监控采样历史与统计筛选状态都靠组件存活保留 */}
          <div className="ov-tab-pane" style={tab === 'stats' ? undefined : { display: 'none' }}>
            {fields}
          </div>

          <div className="ov-tab-pane" style={tab === 'settings' ? undefined : { display: 'none' }}>
            <section className="mc-pane-card">
              <header className="mc-pane-head">
                <h4 className="mc-pane-title">{t('memcachedOverview.runtimeParameters')}</h4>
                <span className="mc-pane-count mono">{t('memcachedOverview.countItems', { count: Object.keys(overview?.settings ?? {}).length })}</span>
                <span className="spacer" />
                <button className="mc-run danger" onClick={() => void flushAll()}>
                  <DialogIcon name="trash" size={12} className="ti" />
                  {t('memcachedOverview.clearAllData')}
                </button>
              </header>
              {Object.keys(overview?.settings ?? {}).length ? (
                <div className="mc-stat-grid">
                  {Object.entries(overview!.settings).map(([key, value]) => (
                    <div key={key} className="mc-stat">
                      <span className="mc-stat-key mono">{key}</span>
                      <span className="mc-stat-val mono">{value}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mc-empty">
                  {t('memcachedOverview.instanceNotReturnSettings')}
                </p>
              )}
            </section>
          </div>

          <div className="ov-tab-pane" style={tab === 'monitor' ? undefined : { display: 'none' }}>
            <MetricsCard active={tab === 'monitor'} engine="memcached" onMemorySample={recordMemory} />
          </div>
        </>
      }
    </div>
  )
}

export default MemcachedOverview
