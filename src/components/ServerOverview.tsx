import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { KeyspaceCard } from '@/components/KeyspaceCard'
import { MemoryCard } from '@/components/MemoryCard'
import { MetricsCard } from '@/components/MetricsCard'
import { PubsubCard } from '@/components/PubsubCard'
import { SlowlogCard } from '@/components/SlowlogCard'
import { tipProps } from '@/components/tip'
import { formatUptime, memoryReading, overviewHitRate, useOverviewFields, useOverviewSummary, type OverviewCard } from '@/components/overviewParts'
import { useObservable } from '@/store/subscription'
import { globalHolder } from '@/store/global'
import { useI18n } from '@/i18n'
import type { MsgKey } from '@shared/i18n'
import { useRedis } from '@/store/useRedis'
import { useSessionFields } from '@/hooks/useSessionStore'
import type { VersionInfo } from '@shared/types'

type ServerTab = 'info' | 'slowlog' | 'memory' | 'pubsub' | 'monitor' | 'keyspace'

/*
 * 三张概览卡片固定在页签之外，卡片之下是六个不可关闭的面板页签。
 *
 * 刻意不用卸载式切换而是常驻（display 切换）：
 * - SlowlogCard 靠注册回调联动统一刷新，卸载会让回调失效；
 * - PubsubCard / KeyspaceCard 的订阅挂在组件生命周期上，切页签就断订阅属于误伤；
 * - MemoryCard 的分析结果不自动重算，切走再切回应保留上次的结论；
 * - MetricsCard 的历史采样点同样要保留，切走再切回不该从零开始。
 */
/*
 * 页签图标：只承担「这是哪一类」的快速识别。
 * 颜色随页签文字（currentColor），激活时由 .ov-tab.active 一并加深，不单独配色。
 *   info 信息卡 / clock 耗时（慢查询）/ memory 内存条 / activity 信号波（订阅）
 *   chart 折线（监控）/ bell 铃铛（键空间通知）
 */
const TABS: Array<{ key: ServerTab; label: MsgKey; short?: MsgKey; icon: DialogIconName }> = [
  { key: 'info', label: 'serverOverview.redisInfoTab', short: 'common.details', icon: 'info' },
  { key: 'slowlog', label: 'common.slowQueryLog', short: 'overview.slowlog', icon: 'clock' },
  { key: 'memory', label: 'common.keyMemoryAnalysis', short: 'common.memory', icon: 'memory' },
  { key: 'pubsub', label: 'common.pubSubSubscriptions', short: 'pubsubCard.subscribe', icon: 'activity' },
  { key: 'monitor', label: 'metricsCard.title', icon: 'chart' },
  { key: 'keyspace', label: 'keyspaceCard.title', short: 'overview.events', icon: 'bell' },
]

/**
 * 字段名中文化。
 * INFO 的键名是下划线英文，直接列出来对不熟悉 Redis 的人不友好；
 * 只翻译高频字段，未收录的原样展示 —— 强行翻译生僻项反而容易译错。
 */
const FIELD_LABELS: Record<string, MsgKey> = {
  redis_version: 'serverOverview.redisVersion',
  uptime_in_seconds: 'overview.uptimeSeconds',
  server_time_usec: 'overview.serverTimeUs',
  client_recent_max_input_buffer: 'overview.inputPeak',
  client_recent_max_output_buffer: 'overview.outputPeak',
  used_memory_rss: 'overview.residentMemory',
  loading: 'overview.loadingData',
  rdb_changes_since_last_save: 'overview.rdbChanges',
  rdb_bgsave_in_progress: 'overview.rdbSaving',
  rdb_last_save_time: 'overview.rdbLastSave',
  rdb_last_bgsave_status: 'overview.rdbSaveResult',
  aof_enabled: 'overview.aofEnabled',
  aof_rewrite_in_progress: 'overview.aofRewriting',
  aof_last_bgrewrite_status: 'overview.aofRewriteResult',
  aof_last_write_status: 'overview.aofWriteResult',
  total_net_input_bytes: 'overview.inputBytes',
  total_net_output_bytes: 'overview.outputBytes',
  latest_fork_usec: 'overview.lastFork',
  master_host: 'overview.primaryHost',
  master_port: 'overview.primaryPort',
  master_link_status: 'overview.primaryStatus',
  master_last_io_seconds_ago: 'overview.primaryLastIO',
  slave_read_only: 'overview.replicaReadOnly',
  used_cpu_sys: 'overview.systemCpu',
  used_cpu_user: 'overview.userCpu',
  used_cpu_sys_children: 'overview.childSystemCpu',
  used_cpu_user_children: 'overview.childUserCpu',
  used_memory: 'serverOverview.usedMemory',
  used_memory_lua: 'serverOverview.luaUsage',
  maxmemory: 'serverOverview.maxMemory',
  redis_git_sha1: 'serverOverview.gitSha1',
  redis_git_dirty: 'serverOverview.gitChanges',
  redis_build_id: 'serverOverview.buildId',
  redis_mode: 'serverOverview.runMode',
  os: 'serverOverview.operatingSystem',
  arch_bits: 'serverOverview.architectureBits',
  process_id: 'serverOverview.processId',
  run_id: 'serverOverview.runId',
  tcp_port: 'serverOverview.listeningPort',
  uptime_in_days: 'serverOverview.uptime',
  config_file: 'serverOverview.configFile',
  executable: 'serverOverview.executable',
  connected_clients: 'serverOverview.connectedClients',
  cluster_connections: 'serverOverview.clusterConnections',
  maxclients: 'serverOverview.maxClients',
  blocked_clients: 'serverOverview.blockedClients',
  used_memory_human: 'serverOverview.usedMemory',
  used_memory_peak_human: 'serverOverview.peakMemory',
  used_memory_lua_human: 'serverOverview.luaUsage',
  maxmemory_human: 'serverOverview.maxMemory',
  maxmemory_policy: 'serverOverview.evictionPolicy',
  mem_fragmentation_ratio: 'serverOverview.memoryFragmentationRatio',
  mem_allocator: 'serverOverview.memoryAllocator',
  total_connections_received: 'serverOverview.totalConnections',
  total_commands_processed: 'serverOverview.totalCommands',
  instantaneous_ops_per_sec: 'serverOverview.operationsPerSecond',
  keyspace_hits: 'serverOverview.hitCount',
  keyspace_misses: 'serverOverview.misses',
  expired_keys: 'serverOverview.expiredKeys',
  evicted_keys: 'serverOverview.evictedKeys',
  role: 'serverOverview.role',
  connected_slaves: 'serverOverview.replicas',
  repl_backlog_active: 'serverOverview.replBacklogEnabled',
  cluster_enabled: 'serverOverview.clusterMode',
}

/** 段落名中文化 */
const SECTION_LABELS: Record<string, MsgKey> = {
  Server: 'serverOverview.server',
  Clients: 'serverOverview.client',
  Memory: 'common.memory',
  Persistence: 'serverOverview.persistence',
  Stats: 'memcachedOverview.stats',
  Replication: 'overview.replication',
  CPU: 'serverOverview.cpu',
  Cluster: 'serverOverview.cluster',
  Keyspace: 'serverOverview.keyspace',
}

/** 部署模式的中文说明：INFO 返回的是英文标识，直接展示不利于快速识别 */
const MODE_LABEL: Record<string, MsgKey> = {
  standalone: 'serverOverview.standalone',
  cluster: 'serverOverview.cluster',
  sentinel: 'serverOverview.sentinel',
}

const SECTION_ICONS: Record<string, DialogIconName> = {
  Server: 'server', Clients: 'link', Memory: 'memory', Persistence: 'archive',
  Stats: 'chart', Replication: 'copy', CPU: 'gauge', Cluster: 'layers', Keyspace: 'database',
}

/**
 * 连接成功后的服务端概览。
 *
 * 只在「已连接但尚未选中任何键」时出现，作用是让用户一眼确认
 * 连到了哪台实例、负载如何 —— 而不是面对一块空白。
 */
export function ServerOverview() {
  const { t, locale } = useI18n()

  /** 已收录的字段 / 段落走字典；INFO 里新出现的字段没有译文，原样展示 */
  const labelOf = (map: Record<string, MsgKey>, raw: string | undefined): string => {
    const key = raw ? map[raw] : undefined
    return key ? t(key) : (raw ?? '-')
  }
  const { state, activeConnection, loadServerInfo } = useRedis()
  useSessionFields(['activeId', 'activeDb', 'serverInfo'])
  useObservable(globalHolder)
  const { header, cards, recordRefresh, recordMemory } = useOverviewSummary(activeConnection)

  const info = state.serverInfo
  const activeId = state.activeId
  const connected = activeConnection?.status === 'connected'

  /* ---------------------------------------------------------------- 详情 */

  /**
   * 详情数据按需加载，而不是随连接一起取。
   * 原因：INFO 全量输出在字段多的实例上有几十 KB（大 keyspace、多副本时更大），
   * 而大多数时间用户只是看概览。放进主连接流程会拖慢"连上就能用"的体感。
   */
  const [detail, setDetail] = useState<VersionInfo | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const detailSequence = useRef(0)

  async function loadDetail(): Promise<void> {
    if (!activeId) return
    const seq = ++detailSequence.current
    setDetailLoading(true)
    setDetailError(null)
    try {
      const res = await api.redis.versionInfo(activeId)
      if (seq !== detailSequence.current) return
      if (!res.ok) throw new Error(res.error)
      setDetail(res.data)
      const memory = res.data.groups.find((g) => g.section === 'Memory')?.entries
      const raw = memory?.find((entry) => entry.key === 'used_memory')?.value
      recordRefresh(raw ? Number(raw) : memoryReading(memory?.find((entry) => entry.key === 'used_memory_human')?.value).bytes)
    } catch (error) {
      if (seq !== detailSequence.current) return
      setDetailError(error instanceof Error ? error.message : t('serverOverview.failedLoadDetails'))
    } finally {
      if (seq === detailSequence.current) setDetailLoading(false)
    }
  }

  /*
   * 连接变化就重新拉取，避免显示上一个实例的字段 ——
   * 这类信息（run_id / config_file）与实例强绑定，串了会误导排查。
   *
   * ⚠️ 判定维度必须是 [activeId, connected] 两个，不能只看 activeId：
   * 启动时恢复上次的 activeId（只选中、未连接），值区随之渲染，
   * 若立即拉详情必然得到"连接不存在或已断开"。之后用户点连接成功，
   * activeId 不变、effect 不触发，错误就一直挂在页面上。
   */
  useEffect(() => {
    setDetail(null)
    setDetailError(null)
    setDetailLoading(false)
    if (activeId && connected) void loadDetail()
    return () => { detailSequence.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, connected])

  /* ---------------------------------------------------------------- 统一刷新 */

  const [refreshing, setRefreshing] = useState(false)
  /** 慢日志卡片自带数据管理，这里只拿它的 refresh 参与统一刷新 */
  const slowlogRefresh = useRef<(() => Promise<void>) | null>(null)

  /**
   * 刷新整个概览页。
   *
   * 页面上的数据块：概览卡片（INFO 摘要）与页签内的数据面板。
   * 统一从这一个入口刷新 —— 任何一块单独刷都会造成页面内数字时间点不一致。
   * 未激活页签里的面板同样要刷：面板常驻（display 切换）保证了它们的刷新入口始终有效。
   * 监控曲线的采样与键空间通知的订阅都是「持续进行」的，不参与一次性刷新。
   */
  async function refreshAll(): Promise<void> {
    if (refreshing) return
    setRefreshing(true)
    try {
      await Promise.all([loadServerInfo(), loadDetail(), slowlogRefresh.current?.() ?? null])
    } finally {
      setRefreshing(false)
    }
  }

  /* ---------------------------------------------------------------- 页签 */

  const [activeTab, setActiveTab] = useState<ServerTab>('info')
  const rootRef = useRef<HTMLDivElement | null>(null)

  function switchTab(key: ServerTab): void {
    setActiveTab(key)
    /*
     * 各面板内容高度差异极大（详情数百行、内存分析未运行时近乎空白），
     * 切换后保留旧滚动位置很容易落在空白区，统一回到顶部。
     */
    rootRef.current?.scrollTo({ top: 0 })
  }

  const fields = useOverviewFields((detail?.groups ?? []).map(({ section, entries }) => ({
    section,
    label: labelOf(SECTION_LABELS, section),
    icon: SECTION_ICONS[section] ?? 'document',
    entries: entries.map(({ key, value }) => ({
      key, value,
      label: section === 'Keyspace' && /^db\d+$/.test(key)
        ? t('overview.database', { index: key.slice(2) }) : labelOf(FIELD_LABELS, key),
    })),
  })), activeId)

  const seconds = detail?.groups.find((group) => group.section === 'Server')
    ?.entries.find((entry) => entry.key === 'uptime_in_seconds')?.value
  const uptime = seconds ? formatUptime(Number(seconds), t)
    : info ? t('overview.days', { days: info.uptimeInDays }) : undefined
  const memory = memoryReading(info?.usedMemoryHuman)
  const stats = detail?.groups.find((group) => group.section === 'Stats')?.entries
  const rate = detail ? overviewHitRate(
    stats?.find((entry) => entry.key === 'keyspace_hits')?.value,
    stats?.find((entry) => entry.key === 'keyspace_misses')?.value,
  ) : info && Number.isFinite(info.hitRate) && info.hitRate > 0 ? info.hitRate : undefined
  const items: OverviewCard[] = info ? [
    {
      icon: 'server', label: t('serverOverview.redisVersion'), value: info.version || '—',
      rows: [
        { label: t('serverOverview.runMode'), value: labelOf(MODE_LABEL, info.mode) },
        { label: t('serverOverview.processId'), value: info.processId ? String(info.processId) : '—' },
      ],
    },
    {
      icon: 'memory', label: t('serverOverview.usedMemory'), value: memory.value, unit: memory.unit,
      rows: [
        { label: t('serverOverview.luaUsage'), value: info.usedMemoryLua || '—' },
        { label: t('serverOverview.operationsPerSecond'), value: info.opsPerSec?.toLocaleString(locale) ?? '—' },
      ],
    },
    {
      icon: 'activity', label: t('serverOverview.hitRate'), value: rate?.toLocaleString(locale, { maximumFractionDigits: 2 }) ?? '—',
      unit: rate == null ? undefined : '%',
      rows: [
        { label: t('serverOverview.clientConnections'), value: info.connectedClients?.toLocaleString(locale) ?? '—' },
        { label: t('serverOverview.totalKeys'), value: info.totalKeys?.toLocaleString(locale) ?? '—' },
      ],
    },
  ] : []

  return (
    <div ref={rootRef} className="overview s-server-overview s-value-home">
      <section className="ov-band">
        {header(refreshing || detailLoading, refreshAll, uptime, state.activeDb)}
        {info ? cards(items, rate) : (
          <div className="ov-loading">
            <span className="ov-badge">Keyper</span>
            <p>{t('serverOverview.readingServerMetrics')}</p>
            <p className="ov-hint">{t('serverOverview.ifThereNoResponseFor')}</p>
          </div>
        )}
      </section>

      {/*
        ================= 面板页签 =================
        与顶部一级连接页签（TabBar）刻意区分：那里是带边框、可关闭的卡片式标签；
        这里是嵌入式二级页签 —— 固定六项、只切换、不关闭。
        窄窗口按三列排列，长译名可换行。
      */}
      <nav className="ov-tabs">
        {TABS.map((item) => (
          <button
            key={item.key}
            className={`ov-tab${activeTab === item.key ? ' active' : ''}`}
            aria-pressed={activeTab === item.key}
            aria-label={t(item.label)}
            {...tipProps(t(item.label))}
            onClick={() => switchTab(item.key)}
          >
            <DialogIcon name={item.icon} size={13} className="ov-tab-ico" />
            {item.short ? <>
              <span className="vh-tab-full">{t(item.label)}</span>
              <span className="vh-tab-short">{t(item.short)}</span>
            </> : t(item.label)}
          </button>
        ))}
      </nav>

      {/* ================= 页签：Redis 信息详情 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'info' ? undefined : { display: 'none' }}>
        {detailError && <p className="ov-detail-error" role="alert">{detailError}</p>}
        {detail ? fields : !detailError && (
          <div className="vh-empty">{detailLoading ? t('common.loading') : t('serverOverview.noDetailData')}</div>
        )}
      </div>

      {/* ================= 页签：慢查询日志 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'slowlog' ? undefined : { display: 'none' }}>
        <SlowlogCard
          active={activeTab === 'slowlog'}
          registerRefresh={(fn) => {
            slowlogRefresh.current = fn
          }}
        />
      </div>

      {/* ================= 页签：键内存分析 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'memory' ? undefined : { display: 'none' }}>
        <MemoryCard />
      </div>

      {/* ================= 页签：Pub/Sub 订阅 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'pubsub' ? undefined : { display: 'none' }}>
        <PubsubCard />
      </div>

      {/* ================= 页签：监控指标曲线 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'monitor' ? undefined : { display: 'none' }}>
        <MetricsCard active={activeTab === 'monitor'} onMemorySample={recordMemory} />
      </div>

      {/* ================= 页签：键空间通知 ================= */}
      <div className="ov-tab-pane" style={activeTab === 'keyspace' ? undefined : { display: 'none' }}>
        <KeyspaceCard />
      </div>
    </div>
  )
}

export default ServerOverview
