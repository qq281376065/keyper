import { renameTargets } from '@shared/renameTargets'
import { createLogMatcher } from '@shared/log-query'
import type { RedisDesktopApi } from '@shared/api'
import { detectLocale, t, type MsgKey } from '@shared/i18n'
import { classifyRedisCliCommand } from '@shared/cli-readonly'
import { isConnectionEnvironment, isReadonlyLocked } from '@shared/connection-policy'
import {
  MAX_TRANSFER_CONNECTIONS,
  MAX_TRANSFER_FILE_BYTES,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  buildExportPayload,
  buildPreviewItems,
  mergeImported,
  parseTransferText,
  type ParsedTransfer,
} from '@shared/connection-transfer'
import { APP_VERSION } from '@/services/errorReport'
import { memoryPrefixOf, MEMORY_BUCKET_LIMIT } from '@shared/keyspace'
import { classifyCompareText } from '@shared/compare'
import {
  FAVORITES_LIMIT,
  CLI_HISTORY_LIMIT,
  COMPARE_HASH_MAX_FIELDS,
  VALUE_STRING_MAX_BYTES,
  CONTENT_SEARCH_MAX_CONTEXTS,
} from '@shared/limits'
import { buildContentSnippet, matchesKeyword } from '@shared/content-search'
import { clampSearchResultLimit } from '@shared/settings-bounds'
import { lookupZsetEntries, rangeZsetEntries } from '@/utils/zsetRange'
import { redactCliSecrets } from '@shared/cli-redact'
import type {
  ApiResponse,
  AppSettings,
  CliResult,
  ConnectionState,
  DatabaseInfo,
  EnvInfo,
  ErrorReport,
  FavoriteEntry,
  KeyValue,
  KeyspaceConfig,
  KeyspaceEvent,
  LogEntry,
  LogFileInfo,
  LogQuery,
  MemcachedKeyList,
  MemcachedOverview,
  MemcachedSlab,
  MemcachedValue,
  MemoryAnalysis,
  MemoryBucket,
  MetricsSample,
  OperationResult,
  UpdateCheckResult,
  UpdateDownloadState,
  CacheConnectionConfig,
  RedisConnectionConfig,
  RedisKeyItem,
  RedisValueType,
  ScanResult,
  SearchAllOptions,
  BulkOpOptions,
  BulkOpResult,
  BulkProgress,
  SearchAllResult,
  ContentSearchContext,
  ContentSearchHit,
  ContentSearchOptions,
  ContentSearchProgress,
  ContentSearchResult,
  ContentSearchScope,
  SearchHistoryEntry,
  SearchProgress,
  ServerInfo,
  SlowlogEntry,
  SlowlogOverview,
  PubsubMessage,
  PubsubState,
  VersionInfo,
  ValuePageOptions,
  ValuePageResult,
  ValueReadOptions,
  ValueBinaryOptions,
  ValueBinaryResult,
  ZsetEntry,
  ZsetLookupOptions,
  ZsetMemberLookupResult,
  ZsetOrder,
  ZsetRangeQueryOptions,
  ZsetRangeQueryResult,
  SaveBytesOptions,
  SaveBytesResult,
  StreamGroup,
  StreamConsumer,
  StreamPendingSummary,
  StreamPendingPage,
  StreamPendingEntry,
  StreamPendingOptions,
  StreamMutationResult,
  StreamTrimOptions,
  LuaScript,
  LuaSaveRequest,
  EvalOptions,
  RefreshKeysOptions,
  RefreshKeysResult,
  CompareReadTarget,
  CompareSnapshot,
  CompareSourceInfo,
} from '@shared/types'

/**
 * 纯浏览器预览用的 Mock 实现。
 * 当应用运行在 Electron 容器内时不会加载此文件；
 * 目的是让 `npm run dev` 直接在浏览器打开也能看到完整交互效果。
 */

const delay = (ms = 120): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * UTF-8 字节数。
 *
 * ⚠️ 不能用 Buffer.byteLength：mock 同时运行在浏览器（dev:web 预览）
 * 与 Electron 渲染进程里，而浏览器没有 Node 的 Buffer 全局 ——
 * 直接调用会抛 "Buffer is not defined"，整个面板变成错误态。
 * TextEncoder 是两边都有的标准 API，且在 UTF-8 下与 Buffer 结果一致。
 */
const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length
const ok = <T>(data: T): ApiResponse<T> => ({ ok: true, data })
const fail = (error: string): ApiResponse<never> => ({ ok: false, error })
const readonlyFail = (error: string): ApiResponse<never> => ({
  ok: false,
  error,
  code: 'readonly-protected',
})

/*
 * 演示连接：两种引擎混排，用于验证
 *   ① 连接列表的引擎角标能一眼区分；
 *   ② 两个引擎的配置、状态、面板互不干扰。
 * Memcached 的端口用 11211（默认端口），不写 db —— 它没有库的概念。
 */
const CONNECTIONS: CacheConnectionConfig[] = [
  { id: 'local', engine: 'redis', name: '本地开发', host: '127.0.0.1', port: 6379, db: 0, environment: 'development' },
  { id: 'staging', engine: 'redis', name: '测试环境', host: '192.168.1.45', port: 6379, db: 2, username: 'default', environment: 'staging' },
  { id: 'prod', engine: 'redis', name: '生产（只读）', host: 'redis-prod.internal', port: 6380, db: 0, tls: true, environment: 'production', readOnlyProtected: true },
  { id: 'modern', engine: 'redis', name: '新版演示 (7.4+)', host: '127.0.0.1', port: 6381, db: 0 },
  { id: 'mc-local', engine: 'memcached', name: '本地缓存', host: '127.0.0.1', port: 11211, poolSize: 4, environment: 'development' },
  { id: 'mc-session', engine: 'memcached', name: '会话缓存（生产）', host: 'mc-session.internal', port: 11211, poolSize: 8, environment: 'production', readOnlyProtected: true },
]

function mockConnection(id: string): CacheConnectionConfig | undefined {
  return CONNECTIONS.find((item) => item.id === id)
}

/** Mock 双引擎只读保护：行为与主进程一致，返回 ApiResponse 失败并说明原因 */
function readonlyBlock(id: string, command: string): ApiResponse<never> | null {
  const target = mockConnection(id)
  if (!isReadonlyLocked(target)) return null
  return readonlyFail(t('readonly.blocked', { command, name: target?.name ?? id }))
}

function cliReadonlyBlock(id: string, raw: string): ApiResponse<never> | null {
  const target = mockConnection(id)
  if (!isReadonlyLocked(target)) return null
  const verdict = classifyRedisCliCommand(raw)
  if (verdict.readOnly) return null
  const command = verdict.command || String(raw ?? '').trim() || '(empty)'
  const key: MsgKey =
    verdict.reason === 'script'
      ? 'readonly.blockedScript'
      : verdict.reason === 'write'
        ? 'readonly.blockedCliWrite'
        : 'readonly.blockedCliUnknown'
  return readonlyFail(t(key, { command, name: target?.name ?? id }))
}

/*
 * 拖拽排序的"跨重启"持久化（浏览器预览模拟）。
 * 真实实现落在 connections.json 的数组顺序里；mock 没有磁盘，
 * 用 localStorage 存 id 序列，模块加载时应用 —— CDP 验证「刷新后顺序保留」依赖这一点。
 */
const ORDER_KEY = 'rd-mock-conn-order'
try {
  const saved = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as string[]
  if (Array.isArray(saved) && saved.length) {
    const known = new Set(CONNECTIONS.map((item) => item.id))
    const byId = new Map(CONNECTIONS.map((item) => [item.id, item]))
    const ordered = saved.filter((id) => known.has(id)).map((id) => byId.get(id)!)
    for (const item of CONNECTIONS) if (!saved.includes(item.id)) ordered.push(item)
    CONNECTIONS.splice(0, CONNECTIONS.length, ...ordered)
  }
} catch {
  /* localStorage 不可用（隐私模式等）就回到默认顺序 */
}

/*
 * 导入导出的浏览器预览实现。
 *
 * 解析 / 合并规则全部复用 @shared/connection-transfer，与主进程一致；
 * 这里只补浏览器没有的两个能力：文件下载与文件选择。
 */
const CONNECTED_IDS = new Set<string>()
const PENDING_IMPORTS = new Map<string, ParsedTransfer>()
let importTokenSeq = 0

function downloadJson(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  /* 立刻 revoke 会让部分浏览器来不及下载；延迟释放是常见做法 */
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function pickJsonFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    /*
     * 挂进 DOM 再点：不挂载的 input 在 Chrome 里也能弹出选择框，
     * 但预览环境的自动化测试找不到它，无法注入文件。
     */
    input.style.display = 'none'
    document.body.appendChild(input)
    const cleanup = (): void => input.remove()
    input.addEventListener(
      'change',
      () => {
        const file = input.files?.[0] ?? null
        cleanup()
        resolve(file)
      },
      { once: true },
    )
    input.addEventListener(
      'cancel',
      () => {
        cleanup()
        resolve(null)
      },
      { once: true },
    )
    input.click()
  })
}

/**
 * 预览环境的服务端版本。
 * 通过连接 id 区分版本，用于演示「按 redis_version 决定字段级 TTL 是否可用」：
 * modern 连接为 7.4.4（支持 HEXPIRE/HTTL），其余为 7.2.4（不支持）。
 */
const MOCK_VERSIONS: Record<string, string> = {
  local: '7.2.4',
  staging: '7.2.4',
  prod: '7.2.4',
  modern: '7.4.4',
}

const DEFAULT_VERSION = '7.2.4'

/** 当前连接 id 对应的模拟版本（connect 时记录） */
let activeVersion = DEFAULT_VERSION

function versionOf(connectionId?: string): string {
  if (connectionId && MOCK_VERSIONS[connectionId]) return MOCK_VERSIONS[connectionId]
  return activeVersion
}

/** 该连接是否支持字段级 TTL（Redis >= 7.4） */
export function supportsFieldTtl(connectionId?: string): boolean {
  const matched = /^(\d+)\.(\d+)/.exec(versionOf(connectionId))
  if (!matched) return false
  const major = Number(matched[1])
  const minor = Number(matched[2])
  return major > 7 || (major === 7 && minor >= 4)
}

/** hash 字段的模拟 TTL 表：仅 modern 连接有值 */
const HASH_FIELD_TTLS: Record<string, Record<string, number>> = {
  'user:1001:profile': { id: 1800, name: 1800, role: 900, level: -1, city: 45, createdAt: -1 },
  'user:1002:profile': { id: 600, name: -1, role: -1, level: 120, city: -1, createdAt: -1 },
  'config:feature:flags': { newCheckout: 3600, aiSearch: -1, darkMode: -1, grayScale: 300 },
}

/*
 * 慢查询日志的可变数据：RESET 必须真的清空，否则「清空后列表为空」
 * 只能靠界面假动作骗过 CDP（与批次 3 setTtl/rename 真实化同一教训）。
 * 时间戳相对当前时刻生成，保证预览里永远是"几分钟前"的真实观感。
 *
 * 数据量按 100 条窗口准备：60 条重复 GET 用来验证指纹聚合、明细虚拟滚动
 * 与「每次再加载 50 条」，其余命令覆盖不同耗时档位和客户端。
 */
const nowSec = () => Math.floor(Date.now() / 1000)

const SLOWLOG_CLIENTS: Array<[string, string]> = [
  ['api-gateway', '10.20.3.7'],
  ['web-front', '10.20.8.21'],
  ['mobile-api', '10.20.6.9'],
  ['session-worker', '10.20.4.33'],
  ['partner-api', '10.20.7.12'],
  ['admin-console', '10.20.9.3'],
]

const SLOWLOG_GET_NORM_MS = [
  9.6, 12.4, 15.8, 18.2, 21.7, 24.3, 27.9, 31.6, 35.4, 39.8, 44.1, 48.7, 53.2, 58.9, 64.3, 69.7,
  74.2, 79.6, 84.3, 88.6,
]
const SLOWLOG_GET_WARN_MS = [104, 118, 132, 147, 163, 179, 196, 214, 233, 253, 274, 296, 319, 343, 368]

const SLOWLOG_OTHERS: Array<{
  ago: number
  ms: number
  command: string[]
  client: string
  ip: string
  port: number
}> = [
  { ago: 8, ms: 2840, command: ['KEYS', 'user:*'], client: 'billing-worker', ip: '10.20.3.18', port: 51244 },
  { ago: 372, ms: 1920, command: ['KEYS', 'user:*'], client: 'admin-console', ip: '10.20.9.3', port: 60122 },
  { ago: 942, ms: 892, command: ['KEYS', 'user:*'], client: 'billing-worker', ip: '10.20.3.18', port: 51246 },
  {
    ago: 668,
    ms: 7320,
    command: ['EVAL', 'order-lock.lua', '2', 'lock:order:9912', 'lock:stock:88'],
    client: 'order-service',
    ip: '10.20.5.4',
    port: 49322,
  },
  { ago: 42, ms: 184.3, command: ['HGETALL', 'user:profile:88421'], client: 'api-gateway', ip: '10.20.3.7', port: 46610 },
  { ago: 1460, ms: 31.6, command: ['HGETALL', 'cart:88421'], client: 'api-gateway', ip: '10.20.3.7', port: 46612 },
  {
    ago: 186,
    ms: 856,
    command: ['ZRANGE', 'ranking:2026-11', '0', '-1', 'WITHSCORES'],
    client: 'leaderboard-job',
    ip: '10.20.4.11',
    port: 40218,
  },
  { ago: 2380, ms: 220, command: ['MGET', 'user:1', '…', 'user:50'], client: 'report-builder', ip: '10.20.6.2', port: 39014 },
  { ago: 3540, ms: 64.9, command: ['DEL', 'temp:export:2026-11-05'], client: 'report-builder', ip: '10.20.6.2', port: 39016 },
  { ago: 73, ms: 12.9, command: ['SMEMBERS', 'online:users'], client: 'ws-presence', ip: '10.20.4.22', port: 58302 },
]

const SLOWLOG: SlowlogEntry[] = []
{
  const base = nowSec()
  const raw: Array<Omit<SlowlogEntry, 'id'>> = []
  let normIndex = 0
  let warnIndex = 0
  for (let i = 0; i < 60; i++) {
    const client = SLOWLOG_CLIENTS[i % SLOWLOG_CLIENTS.length]
    const ms =
      i % 4 === 0
        ? SLOWLOG_GET_WARN_MS[warnIndex++ % SLOWLOG_GET_WARN_MS.length]
        : SLOWLOG_GET_NORM_MS[normIndex++ % SLOWLOG_GET_NORM_MS.length]
    raw.push({
      timestamp: base - (20 + i * 52),
      duration: Math.round(ms * 1000),
      command: ['GET', 'user:profile:88421'],
      client: `${client[1]}:${40000 + i * 7}`,
      clientName: client[0],
    })
  }
  for (const item of SLOWLOG_OTHERS) {
    raw.push({
      timestamp: base - item.ago,
      duration: Math.round(item.ms * 1000),
      command: item.command,
      client: `${item.ip}:${item.port}`,
      clientName: item.client,
    })
  }
  raw.sort((a, b) => b.timestamp - a.timestamp)
  raw.forEach((entry, index) => SLOWLOG.push({ id: 100 - index, ...entry }))
}

/*
 * Pub/Sub 模拟：订阅状态与消息监听都存模块级（按连接 id 隔离）。
 * publish 的回声语义 —— 自己订阅的频道自己发布也能收到 ——
 * 是 CDP 验证「订阅 → 发布 → 消息流出现记录」闭环的唯一手段：
 * mock 必须在 publish 后把消息推给已注册的监听者（延迟模拟网络往返）。
 */
const PUBSUB_SUBS = new Map<string, { channels: Set<string>; patterns: Set<string> }>()
const pubsubListeners = new Set<(message: PubsubMessage) => void>()

/*
 * 全库搜索模拟：取消令牌 + 进度监听都存模块级（与真实主进程同构）。
 * searchAll 分两段延迟 —— 100ms 推一次进度、260ms 返回 —— 让 CDP 能在
 * 扫描「进行中」点停止：令牌失效后返回已找到的前一半 + cancelled=true，
 * 对齐真实主进程「取消时返回已扫到的部分」的语义。
 */
const searchTokens = new Map<string, number>()
const searchProgressListeners = new Set<(progress: SearchProgress) => void>()

function emitSearchProgress(progress: SearchProgress): void {
  for (const listener of searchProgressListeners) listener(progress)
}

/*
 * 内容全库搜索模拟：独立取消令牌 + 进度监听（与主进程 contentSearch 同构）。
 * 按前缀过滤 mock 键，模拟分批扫描（每批 70ms）并推送本轮新增命中；
 * 取消后返回已扫到的命中，便于验证「停止 / 后台扫描 / 流式追加」。
 */
const contentSearchTokens = new Map<string, number>()
const contentSearchProgressListeners = new Set<(progress: ContentSearchProgress) => void>()

function emitContentSearchProgress(progress: ContentSearchProgress): void {
  for (const listener of contentSearchProgressListeners) listener(progress)
}

/*
 * 批量操作模拟：与真实主进程同构 —— 取消令牌 + 进度推送 + 真实改 KEYS。
 * mock 契约同 setTtl：必须真实改数据，否则批量面板的验证全是假通过。
 */
const bulkTokens = new Map<string, number>()
const bulkProgressListeners = new Set<(progress: BulkProgress) => void>()

function emitBulkProgress(progress: BulkProgress): void {
  for (const listener of bulkProgressListeners) listener(progress)
}

/** PSUBSCRIBE 的 glob 语义：* 任意串、? 单字符，其余原样 */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`)
}

function pubsubStateOf(id: string): PubsubState {
  const subs = PUBSUB_SUBS.get(id)
  return {
    channels: subs ? [...subs.channels] : [],
    patterns: subs ? [...subs.patterns] : [],
  }
}

/*
 * 键空间通知模拟：配置、订阅与事件监听都按连接 id 隔离。
 * 订阅后启动一个合成事件定时器 —— 浏览器预览里没有真实 Redis 写操作，
 * 不合成事件的话「事件流」永远是空的，无法验证界面闭环。
 * 合成事件同样受 notify-keyspace-events 配置约束（E/A 通道 + 事件类型位）。
 */
const KEYSPACE_CONFIG = new Map<string, string>()
const KEYSPACE_SUBS = new Map<string, Set<string>>()
const KEYSPACE_TIMERS = new Map<string, ReturnType<typeof setInterval>>()
const keyspaceListeners = new Set<(event: KeyspaceEvent) => void>()
const MOCK_KEYSPACE_TYPES: Array<{ flag: string; event: string }> = [
  { flag: '$', event: 'set' },
  { flag: 'g', event: 'del' },
  { flag: 'g', event: 'expire' },
  { flag: 'g', event: 'rename_from' },
  { flag: 'h', event: 'hset' },
  { flag: 'l', event: 'rpush' },
  { flag: 's', event: 'sadd' },
  { flag: 'z', event: 'zadd' },
  { flag: 'x', event: 'expired' },
  { flag: 'e', event: 'evicted' },
]

function keyspaceEventsOf(id: string): string {
  if (!KEYSPACE_CONFIG.has(id)) KEYSPACE_CONFIG.set(id, 'KEA')
  return KEYSPACE_CONFIG.get(id)!
}

function emitKeyspaceEvent(event: KeyspaceEvent): void {
  for (const listener of keyspaceListeners) listener(event)
}

function stopKeyspaceTicker(id: string): void {
  const timer = KEYSPACE_TIMERS.get(id)
  if (timer === undefined) return
  clearInterval(timer)
  KEYSPACE_TIMERS.delete(id)
}

function startKeyspaceTicker(id: string): void {
  if (KEYSPACE_TIMERS.has(id)) return
  const timer = setInterval(() => {
    const patterns = KEYSPACE_SUBS.get(id)
    if (!patterns || patterns.size === 0) return
    const config = keyspaceEventsOf(id)
    /* 只有 E（keyevent）或 A 才会推事件；K 是镜像通道，界面不订阅 */
    if (!/[AE]/.test(config)) return
    const all = config.includes('A')
    const pool = MOCK_KEYSPACE_TYPES.filter((item) => all || config.includes(item.flag))
    if (pool.length === 0) return
    const picked = pool[Math.floor(Math.random() * pool.length)]!
    const item = KEYS[Math.floor(Math.random() * KEYS.length)]!
    const channel = `__keyevent@0__:${picked.event}`
    if (![...patterns].some((pattern) => globToRegExp(pattern).test(channel))) return
    emitKeyspaceEvent({
      connectionId: id,
      db: 0,
      event: picked.event,
      key: item.key,
      channel,
      timestamp: Date.now(),
    })
  }, 2400)
  KEYSPACE_TIMERS.set(id, timer)
}

interface MockKey {
  key: string
  type: RedisValueType
  ttl: number
}

const KEYS: MockKey[] = [
  { key: 'user:1001:profile', type: 'hash', ttl: -1 },
  { key: 'user:1002:profile', type: 'hash', ttl: -1 },
  { key: 'user:1001:token', type: 'string', ttl: 1842 },
  { key: 'cache:home:feed', type: 'string', ttl: 62 },
  { key: 'cache:product:8891', type: 'string', ttl: 305 },
  { key: 'session:9f2a1c7e', type: 'string', ttl: 7180 },
  { key: 'session:3b8d0f51', type: 'string', ttl: 6015 },
  { key: 'queue:email:pending', type: 'list', ttl: -1 },
  { key: 'queue:sms:retry', type: 'list', ttl: -1 },
  { key: 'online:users:sh', type: 'set', ttl: 24 },
  { key: 'tag:product:hot', type: 'set', ttl: -1 },
  { key: 'ranking:hot:2026-10-16', type: 'zset', ttl: 86400 },
  { key: 'ranking:sales:weekly', type: 'zset', ttl: 61200 },
  { key: 'queue:jobs', type: 'zset', ttl: -1 },
  { key: 'ratelimit:api:10.0.3.22', type: 'string', ttl: 43 },
  { key: 'lock:order:20261016-8842', type: 'string', ttl: 9 },
  { key: 'config:feature:flags', type: 'hash', ttl: -1 },
  { key: 'config:app:settings', type: 'hash', ttl: -1 },
  { key: 'config:pay:channels', type: 'hash', ttl: -1 },
  { key: 'stats:dau:20261015', type: 'string', ttl: -1 },
  { key: 'geo:shops:cs', type: 'zset', ttl: -1 },
  { key: 'stream:orders:events', type: 'stream', ttl: -1 },
  // 无冒号的键：用于验证树形视图在没有分隔符时的展示与分组行为
  { key: 'healthcheck', type: 'string', ttl: -1 },
  { key: 'app-version', type: 'string', ttl: -1 },
  { key: 'maintenance_mode', type: 'string', ttl: -1 },
  { key: 'feature.rollout', type: 'string', ttl: 5400 },
  { key: 'config:tree:demo', type: 'string', ttl: -1 },
  { key: 'counter2026', type: 'string', ttl: -1 },

  /*
   * 以下为「批量删除」面板准备的演示数据。
   *
   * 原有数据每个顶层前缀只有 1–3 个键，达不到批量删除的阈值，
   * 导致该功能在演示环境里完全无法触达 —— 不是功能没实现，
   * 而是数据量不够。这里给 bulkdemo 前缀补 60 个键，
   * 超过 50 的阈值，可完整验证清单滚动、搜索、逐个删除与进度。
   */
  ...Array.from({ length: 60 }, (_, index) => ({
    key: `bulkdemo:item:${String(index + 1).padStart(3, '0')}`,
    type: (['string', 'hash', 'list', 'set', 'zset'] as const)[index % 5],
    ttl: index % 3 === 0 ? -1 : 600 + index * 37,
  })),

  /*
   * 全库搜索（方案 A）演示数据：PARTY: 前缀下覆盖 string / hash / list /
   * set / zset / stream 六种类型，关键字 598153 同时命中键名与数据。
   */
  { key: 'PARTY:20261231:profile', type: 'hash', ttl: 7200 },
  { key: 'PARTY:20261231:coupon:2026', type: 'string', ttl: 3600 },
  { key: 'PARTY:20261231:members', type: 'set', ttl: -1 },
  { key: 'PARTY:20261231:rank', type: 'zset', ttl: -1 },
  { key: 'PARTY:20261231:queue', type: 'list', ttl: 1800 },
  { key: 'PARTY:20261231:events', type: 'stream', ttl: -1 },
  { key: 'PARTY:7788:referral', type: 'hash', ttl: -1 },
  { key: 'PARTY:598153:invite', type: 'string', ttl: 86400 },
  { key: 'PARTY:598153:settings', type: 'hash', ttl: -1 },
]

/*
 * mock 的 MEMORY USAGE 字节数：必须**确定可算**（CDP 断言依赖精确值，
 * 不掺随机数）—— 基础开销按类型近似真实 Redis + 键名长度。
 */
const MOCK_MEMORY_BASE: Record<string, number> = {
  string: 56,
  hash: 120,
  list: 140,
  set: 130,
  zset: 160,
  stream: 200,
}

const STRINGS: Record<string, string> = {
  'user:1001:token': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOjEwMDEsImV4cCI6MTc2MTAwMDAwMH0.Kx7fQ2mT9vLp',
  'cache:home:feed': JSON.stringify(
    { feedId: 8891, items: 24, generatedAt: '2026-10-16T08:12:03+08:00', ttlHint: 60 },
    null,
    2,
  ),
  'cache:product:8891': '{"sku":"8891","name":"机械键盘 87 键","price":42900,"stock":132}',
  'session:9f2a1c7e': '{"uid":1001,"ip":"10.0.3.22","ua":"Chrome/141","loginAt":1760668000}',
  'session:3b8d0f51': '{"uid":1002,"ip":"10.0.3.99","ua":"Safari/18","loginAt":1760661200}',
  'ratelimit:api:10.0.3.22': '37',
  'lock:order:20261016-8842': '1',
  'stats:dau:20261015': '428193',
  // 无冒号的键对应的值
  healthcheck: '{"status":"ok","uptime":186432,"version":"1.14.2"}',
  'app-version': '1.14.2',
  maintenance_mode: 'false',
  'feature.rollout': '{"newCheckout":0.25,"aiSearch":0.05}',
  /* 树形结构演示键：嵌套对象/数组 + 超长字符串（验证截断与「查看」弹窗） */
  'config:tree:demo': JSON.stringify({
    service: 'checkout',
    replicas: 3,
    healthy: true,
    limits: { cpu: 2.5, memoryMb: 2048, tags: ['prod', 'cn-east'] },
    endpoints: [
      { path: '/api/order', method: 'POST', timeoutMs: 3000 },
      { path: '/api/pay', method: 'POST', timeoutMs: 5000 },
    ],
    readme: '这是一段用于演示树形视图长值截断的说明文本。'.repeat(8),
    owner: null,
  }),
  counter2026: '1284401',
  'PARTY:20261231:coupon:2026': JSON.stringify({
    id: 'CPN-2026-598153',
    uid: 598153,
    title: '跨年派对入场券',
    discount: 30,
    expireAt: '2026-12-31T23:59:59+08:00',
  }),
  'PARTY:598153:invite': JSON.stringify({
    code: 'INVITE-2026-X',
    inviter: 'guest',
    reward: '200 积分',
    status: 'active',
  }),
}

const HASHS: Record<string, Record<string, string>> = {
  'user:1001:profile': { id: '1001', name: '张伟', role: 'admin', level: '7', city: '长沙', createdAt: '2024-03-11', lastSeen: '1797640205' },
  'user:1002:profile': { id: '1002', name: '李娜', role: 'member', level: '3', city: '深圳', createdAt: '2025-07-02' },
  'config:feature:flags': { newCheckout: 'true', aiSearch: 'false', darkMode: 'true', grayScale: '0.15' },
  'config:pay:channels': { wechat: 'enabled', alipay: 'enabled', unionpay: 'disabled' },
  /** 字段较多的大 hash，用于验证长表格的滚动与表头吸顶 */
  'config:app:settings': Object.fromEntries(
    [
      'theme', 'locale', 'timezone', 'pageSize', 'autoSave', 'autoSaveInterval', 'editorFont',
      'editorFontSize', 'tabSize', 'wordWrap', 'lineNumbers', 'minimap', 'smoothScroll',
      'confirmDelete', 'recentLimit', 'historyDepth', 'telemetry', 'updateChannel',
      'proxyEnabled', 'proxyHost', 'proxyPort', 'cacheDir', 'logLevel', 'logRetentionDays',
      'pluginAutoUpdate',
    ].map((key, index) => [key, `value-${index + 1}`]),
  ),
  'PARTY:20261231:profile': {
    ownerId: '598153',
    partyId: '20261231',
    title: '跨年派对 · 长沙站',
    bio: '发起人 598153，联系微信 party598153',
    city: '长沙',
    status: 'open',
  },
  'PARTY:7788:referral': {
    referrerId: '598153',
    inviteeId: '600021',
    channel: 'wechat',
    createdAt: '2026-12-18T20:12:00+08:00',
  },
  'PARTY:598153:settings': {
    joinApproval: 'off',
    showMemberList: 'on',
    maxGuests: '200',
    theme: 'aurora',
  },
}

const LISTS: Record<string, string[]> = {
  'queue:email:pending': ['{"to":"a@x.com","tpl":"welcome"}', '{"to":"b@x.com","tpl":"reset"}', '{"to":"c@x.com","tpl":"invoice"}'],
  'queue:sms:retry': ['13800001111|code:8821', '13900002222|code:4417'],
  'PARTY:20261231:queue': [
    '{"uid":598153,"action":"join","at":"2026-12-23T20:01:00+08:00"}',
    '{"uid":600021,"action":"join","at":"2026-12-23T20:02:14+08:00"}',
    '{"uid":598153,"action":"checkin","at":"2026-12-31T21:30:00+08:00"}',
  ],
}

const SETS: Record<string, string[]> = {
  'online:users:sh': ['1001', '1002', '1108', '1240', '1388'],
  'tag:product:hot': ['8891', '8892', '9013', '9102'],
  'PARTY:20261231:members': ['598153', '600021', '600088', '600102', '600153'],
}

const ZSETS: Record<string, ZsetEntry[]> = {
  'ranking:hot:2026-10-16': [
    { member: '8891', score: '9821' },
    { member: '9013', score: '8744' },
    { member: '8892', score: '7310' },
    { member: '9102', score: '6288' },
  ],
  'ranking:sales:weekly': [
    { member: '9013', score: '15220' },
    { member: '8891', score: '12980' },
    { member: '9102', score: '9440' },
  ],
  'queue:jobs': [
    { member: '1797640205', score: '42' },
    { member: 'task:1', score: '1797640205' },
    { member: 'task:2', score: '1797732823028' },
  ],
  'geo:shops:cs': [
    { member: 'shop:001', score: '112.9388' },
    { member: 'shop:002', score: '112.9812' },
    { member: 'shop:003', score: '113.0211' },
  ],
  'PARTY:20261231:rank': [
    { member: '598153', score: '9821' },
    { member: '600021', score: '8744' },
    { member: '598153:team', score: '7310' },
    { member: '600088', score: '6288' },
  ],
}

const STREAMS: Record<string, string[]> = {
  'stream:orders:events': [
    '1760668800123-0 :: {"event":"created","orderId":"8842"}',
    '1760668801456-0 :: {"event":"paid","orderId":"8842"}',
    '1760668802778-0 :: {"event":"shipped","orderId":"8841"}',
    // 长字段：用于验证「单行截断 + 悬停看全文」
    '1760668803091-0 :: {"event":"notified","orderId":"8842","channel":"sms","payload":"{\\"template\\":\\"order_paid\\",\\"merchant\\":\\"长沙德思勤广场旗舰店\\",\\"items\\":[{\\"sku\\":\\"SKU-8842-01\\",\\"name\\":\\"无线降噪耳机 Pro\\",\\"qty\\":2},{\\"sku\\":\\"SKU-8842-02\\",\\"name\\":\\"便携充电底座\\",\\"qty\\":1}],\\"amount\\":\\"¥1,299.00\\",\\"remark\\":\\"用户备注：工作日 18 点后配送，请提前电话联系\\"}"}',
    // 扁平 key=value 形式：真实 XADD 的常见形态，无 JSON 结构可美化
    '1760668804120-0 :: user_id=1001 page=/checkout/confirm ip=203.0.113.42 ua=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    // 多字段 + 极长单值
    '1760668805333-0 :: trace_id=7f3a9b2c-4d51-4e88-9a10-6c2b8f7e1d40 level=error service=payment-gateway message=上游渠道返回超时，已触发重试（第 3 次），本批次共 128 笔订单受影响，请运维核查渠道健康状态与限流配置',
    // 纯短值：与长值对照，验证表格行高一致
    '1760668806444-0 :: status=ok',
    // 序号带两位数的边界样本：验证 entry ID 按数值排序（…-10 应大于 …-9）
    '1760668807999-9 :: status=ok',
    '1760668807999-10 :: status=ok',
    // 空字段边界
    '1760668808888-0 :: ',
  ],
  'PARTY:20261231:events': [
    '1798065600123-0 :: {"event":"join","uid":"598153","channel":"coupon"}',
    '1798065660456-0 :: {"event":"share","uid":"600021","target":"598153"}',
    '1798065720778-0 :: {"event":"join","uid":"600088","channel":"direct"}',
  ],
}

const DATABASES: DatabaseInfo[] = [
  { db: 0, keys: 1284 },
  { db: 1, keys: 0 },
  { db: 2, keys: 316 },
  { db: 3, keys: 42 },
  { db: 4, keys: 0 },
  { db: 5, keys: 7 },
]

const SERVER_INFO: ServerInfo = {
  version: '7.2.4',
  mode: 'standalone',
  os: 'Linux 5.10.0-28-amd64 x86_64',
  processId: 31274,
  uptimeInDays: 63,
  connectedClients: 18,
  usedMemoryHuman: '184.62M',
  usedMemoryLua: '1.12M',
  totalKeys: 1284,
  hitRate: 98.7,
  opsPerSec: 412,
}

const CLI_HISTORY: Record<string, CliResult> = {
  ping: { output: 'PONG', costMs: 1 },
  info: { output: '# Server\r\nredis_version:7.2.4\r\nredis_mode:standalone', costMs: 3 },
  dbsize: { output: '1284', costMs: 1 },
}

/** ---------------------------------------------------------------- 键搜索历史（预览用） */

/**
 * 与 electron/services/search-history-store.ts 同语义的 localStorage 版：
 * 按「连接 id @ 库号」分桶、LRU、30 条上限。
 * 两份实现的常量与行为必须保持一致 ——
 * scripts/check-search-history.mjs 会同时锁两边。
 */
const MOCK_HISTORY_KEY = 'redisdesktop:mock:searchHistory'
const MOCK_HISTORY_LIMIT = 30

type MockHistoryFile = Record<string, SearchHistoryEntry[]>

function loadMockHistory(): MockHistoryFile {
  try {
    const saved = JSON.parse(localStorage.getItem(MOCK_HISTORY_KEY) ?? 'null') as MockHistoryFile | null
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  } catch {
    return {}
  }
}

function saveMockHistory(data: MockHistoryFile): void {
  try {
    localStorage.setItem(MOCK_HISTORY_KEY, JSON.stringify(data))
  } catch {
    /* 落盘失败不影响当前会话 */
  }
}

function mockBucketKey(connId: string, db: number): string {
  return `${connId}@${db}`
}

function mockHistoryOf(connId: string, db: number): SearchHistoryEntry[] {
  return loadMockHistory()[mockBucketKey(connId, db)] ?? []
}

function mockRecordHistory(connId: string, db: number, term: string): SearchHistoryEntry[] {
  const q = term.trim()
  if (!q) return mockHistoryOf(connId, db)
  const key = mockBucketKey(connId, db)
  const data = loadMockHistory()
  const bucket = data[key] ?? []
  const now = Date.now()
  const i = bucket.findIndex((e) => e.q === q)
  if (i >= 0) {
    const [hit] = bucket.splice(i, 1)
    bucket.unshift({ q: hit.q, count: hit.count + 1, at: now })
  } else {
    bucket.unshift({ q, count: 1, at: now })
    if (bucket.length > MOCK_HISTORY_LIMIT) bucket.length = MOCK_HISTORY_LIMIT
  }
  data[key] = bucket
  saveMockHistory(data)
  return bucket
}

function mockRemoveHistory(connId: string, db: number, term: string): SearchHistoryEntry[] {
  const key = mockBucketKey(connId, db)
  const data = loadMockHistory()
  const bucket = data[key]
  if (!bucket) return []
  const next = bucket.filter((e) => e.q !== term)
  if (next.length) data[key] = next
  else delete data[key]
  saveMockHistory(data)
  return next
}

function mockClearHistory(connId: string, db: number): SearchHistoryEntry[] {
  const key = mockBucketKey(connId, db)
  const data = loadMockHistory()
  if (key in data) {
    delete data[key]
    saveMockHistory(data)
  }
  return []
}

/* ---------------------------------------------------------------- 收藏（预览模式） */

const mockFavorites: Record<string, FavoriteEntry[]> = {
  local: [{ key: 'user:1001:profile', db: 0, at: Date.now() }],
}

function mockFavoritesOf(connId: string): FavoriteEntry[] {
  return [...(mockFavorites[connId] ?? [])]
}

function mockToggleFavorite(connId: string, db: number, key: string): FavoriteEntry[] {
  const bucket = mockFavorites[connId] ?? []
  const index = bucket.findIndex((entry) => entry.key === key && entry.db === db)
  if (index >= 0) {
    bucket.splice(index, 1)
  } else {
    bucket.unshift({ key, db, at: Date.now() })
    if (bucket.length > FAVORITES_LIMIT) bucket.length = FAVORITES_LIMIT
  }
  if (bucket.length) mockFavorites[connId] = bucket
  else delete mockFavorites[connId]
  return [...bucket]
}

function mockRemoveFavorite(connId: string, db: number, key: string): FavoriteEntry[] {
  const bucket = (mockFavorites[connId] ?? []).filter(
    (entry) => !(entry.key === key && entry.db === db),
  )
  if (bucket.length) mockFavorites[connId] = bucket
  else delete mockFavorites[connId]
  return [...bucket]
}

function mockClearFavorites(connId: string): FavoriteEntry[] {
  delete mockFavorites[connId]
  return []
}

/* ---------------------------------------------------------------- CLI 历史（预览模式） */

const mockCliHistory: Record<string, string[]> = {
  local: ['GET user:1001:profile', 'SCAN 0 MATCH user:* COUNT 100', 'INFO memory'],
}

function mockCliHistoryOf(connId: string): string[] {
  return [...(mockCliHistory[connId] ?? [])]
}

function mockRecordCliHistory(connId: string, command: string): string[] {
  const trimmed = redactCliSecrets(command)
  if (!trimmed) return mockCliHistoryOf(connId)
  const bucket = mockCliHistory[connId] ?? []
  const lower = trimmed.toLowerCase()
  const index = bucket.findIndex((entry) => entry.toLowerCase() === lower)
  if (index >= 0) bucket.splice(index, 1)
  bucket.unshift(trimmed)
  if (bucket.length > CLI_HISTORY_LIMIT) bucket.length = CLI_HISTORY_LIMIT
  mockCliHistory[connId] = bucket
  return [...bucket]
}

function mockClearCliHistory(connId: string): string[] {
  delete mockCliHistory[connId]
  return []
}

/* ---------------------------------------------------------------- Lua 脚本（预览模式） */

let mockLuaScripts: LuaScript[] = [
  {
    id: 'sample-counter',
    name: '原子计数器',
    script: 'local n = redis.call("INCR", KEYS[1])\nreturn n',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  },
]

/* ---------------------------------------------------------------- Stream 管理（预览模式） */

interface MockStreamState {
  groups: StreamGroup[]
  consumers: Record<string, StreamConsumer[]>
  pending: Record<string, StreamPendingEntry[]>
}

const mockStreamStates: Record<string, MockStreamState> = {}

function ensureStreamState(key: string): MockStreamState {
  if (mockStreamStates[key]) return mockStreamStates[key]
  const state: MockStreamState = {
    groups: [
      {
        name: 'notify-workers',
        consumers: 2,
        pending: 4,
        lastDeliveredId: '1760668800000-0',
        entriesRead: 18,
        lag: 2,
      },
      {
        name: 'audit',
        consumers: 1,
        pending: 2,
        lastDeliveredId: '1760668700000-0',
        entriesRead: 12,
        lag: 8,
      },
    ],
    consumers: {
      'notify-workers': [
        { name: 'worker-a', pending: 3, idleMs: 12000, inactiveMs: 12000 },
        { name: 'worker-b', pending: 1, idleMs: 64000, inactiveMs: 64000 },
      ],
      audit: [{ name: 'auditor', pending: 2, idleMs: 300000, inactiveMs: 300000 }],
    },
    pending: {
      'notify-workers': [
        { id: '1760668790000-0', consumer: 'worker-a', idleMs: 12000, deliveries: 1 },
        { id: '1760668791000-0', consumer: 'worker-a', idleMs: 18000, deliveries: 2 },
        { id: '1760668792000-0', consumer: 'worker-a', idleMs: 26000, deliveries: 1 },
        { id: '1760668793000-0', consumer: 'worker-b', idleMs: 64000, deliveries: 3 },
      ],
      audit: [
        { id: '1760668700000-0', consumer: 'auditor', idleMs: 300000, deliveries: 1 },
        { id: '1760668701000-0', consumer: 'auditor', idleMs: 360000, deliveries: 2 },
      ],
    },
  }
  mockStreamStates[key] = state
  return state
}

function mockSyncPendingCount(state: MockStreamState, group: string): void {
  const target = state.groups.find((item) => item.name === group)
  const pending = state.pending[group] ?? []
  if (target) target.pending = pending.length
  state.consumers[group] = (state.consumers[group] ?? []).map((consumer) => ({
    ...consumer,
    pending: pending.filter((entry) => entry.consumer === consumer.name).length,
  }))
}

function mockStreamGroups(key: string): StreamGroup[] {
  return ensureStreamState(key).groups.map((item) => ({ ...item }))
}

function mockStreamConsumers(key: string, group: string): StreamConsumer[] {
  return (ensureStreamState(key).consumers[group] ?? []).map((item) => ({ ...item }))
}

function mockStreamPendingSummary(key: string, group: string): StreamPendingSummary {
  const pending = ensureStreamState(key).pending[group] ?? []
  return {
    count: pending.length,
    minId: pending[0]?.id ?? null,
    maxId: pending[pending.length - 1]?.id ?? null,
  }
}

function mockStreamPending(
  key: string,
  group: string,
  options: StreamPendingOptions = {},
): StreamPendingPage {
  const state = ensureStreamState(key)
  const count = Math.min(Math.max(Number(options.count) || 50, 1), 200)
  const all = (state.pending[group] ?? []).filter(
    (entry) => !options.consumer || entry.consumer === options.consumer,
  )
  const startIndex = options.cursor ? all.findIndex((entry) => entry.id === options.cursor) + 1 : 0
  const page = all.slice(Math.max(startIndex, 0), Math.max(startIndex, 0) + count)
  const nextIndex = Math.max(startIndex, 0) + page.length
  return {
    entries: page.map((entry) => ({ ...entry })),
    nextCursor: nextIndex < all.length && page.length ? page[page.length - 1].id : null,
  }
}

function mockStreamGroupCreate(
  key: string,
  group: string,
  startId: string,
  mkstream: boolean,
): OperationResult {
  const state = ensureStreamState(key)
  if (!mkstream && !STREAMS[key]) return { ok: false, message: 'no such key' }
  if (state.groups.some((item) => item.name === group)) {
    return { ok: false, message: 'BUSYGROUP' }
  }
  state.groups.push({
    name: group,
    consumers: 0,
    pending: 0,
    lastDeliveredId: startId,
    entriesRead: 0,
    lag: null,
  })
  state.consumers[group] = []
  state.pending[group] = []
  return { ok: true, message: group }
}

function mockStreamGroupDestroy(key: string, group: string): OperationResult {
  const state = ensureStreamState(key)
  state.groups = state.groups.filter((item) => item.name !== group)
  delete state.consumers[group]
  delete state.pending[group]
  return { ok: true, message: group }
}

function mockStreamAck(key: string, group: string, ids: string[]): StreamMutationResult {
  const state = ensureStreamState(key)
  const before = state.pending[group] ?? []
  state.pending[group] = before.filter((entry) => !ids.includes(entry.id))
  mockSyncPendingCount(state, group)
  return { ok: true, affected: before.length - (state.pending[group]?.length ?? 0), message: '' }
}

function mockStreamClaim(
  key: string,
  group: string,
  consumer: string,
  ids: string[],
): StreamMutationResult {
  const state = ensureStreamState(key)
  let affected = 0
  for (const entry of state.pending[group] ?? []) {
    if (ids.includes(entry.id)) {
      entry.consumer = consumer
      entry.deliveries += 1
      affected++
    }
  }
  if (affected) {
    if (!state.consumers[group]) state.consumers[group] = []
    if (!state.consumers[group].some((item) => item.name === consumer)) {
      state.consumers[group].push({ name: consumer, pending: 0, idleMs: 0, inactiveMs: null })
    }
    mockSyncPendingCount(state, group)
  }
  return { ok: true, affected, message: '' }
}

function mockStreamTrim(key: string, options: StreamTrimOptions): StreamMutationResult {
  const list = STREAMS[key] ?? []
  let kept = list
  if (options.strategy === 'MAXLEN') {
    const max = Math.max(Number(options.value) || 0, 0)
    kept = list.slice(Math.max(list.length - max, 0))
  } else {
    kept = list.filter((entry) => (entry.split(' :: ')[0] ?? '') >= options.value)
  }
  STREAMS[key] = kept
  return { ok: true, affected: list.length - kept.length, message: '' }
}

/** ---------------------------------------------------------------- 设置与日志（预览用） */

/**
 * 设置的 localStorage 落盘：真实实现持久化到 settings.json，
 * 浏览器预览没有文件系统，用同一份存储模拟「重启后设置保留」——
 * CDP 验证刷新后主题/字号等不回默认依赖这一点。
 */
const MOCK_SETTINGS_KEY = 'redisdesktop:mock:settings'

const DEFAULT_MOCK_SETTINGS: AppSettings = {
  fontSize: 13,
  /* 与桌面端一致：没有历史设置时跟随系统语言 */
  locale: detectLocale(typeof navigator === 'undefined' ? undefined : navigator.language),
  followSystemLocale: true,
  uiFont: 'system',
  monoFont: 'jetbrains-mono',
  density: 'compact',
  reduceMotion: false,
  pageSize: 200,
  keySeparator: ':',
  confirmDelete: true,
  logRetentionDays: 30,
  confirmDangerousCommands: true,
  metricsIntervalSec: 2,
  slowlogAutoSec: 15,
  searchResultLimit: 1000,
  valueAutoRefreshSec: 5,
  probeIntervalSec: 15,
  slowlogWindow: 100,
  defaultPoolSize: 4,
  connectTimeoutSec: 8,
  commandTimeoutSec: 15,
  autoCheckUpdates: true,
  proxy: { mode: 'off', url: '' },
  theme: 'system',
  viewMode: 'tree',
  cliCollapsed: true,
  sidebarCollapsed: false,
  keyBrowserWidth: 450,
  lastConnectionId: null,
  lastDb: 0,
  expandedPaths: {},
  toolboxOrder: [],
}

function loadMockSettings(): AppSettings {
  try {
    const saved = JSON.parse(
      localStorage.getItem(MOCK_SETTINGS_KEY) ?? 'null',
    ) as Partial<AppSettings> | null
    if (saved) return { ...DEFAULT_MOCK_SETTINGS, ...saved }
  } catch {
    /* localStorage 不可用（隐私模式等）就回到默认 */
  }
  return { ...DEFAULT_MOCK_SETTINGS }
}

let mockSettings: AppSettings = loadMockSettings()

function dayKey(offsetDays = 0): string {
  const date = new Date(Date.now() - offsetDays * 86400_000)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}${month}${day}`
}

const MOCK_LOG_PRESETS: Array<Omit<LogEntry, 'timestamp' | 'connectionId'>> = [
  { engine: 'redis', connectionName: '本地开发', action: '命令', detail: 'SET cache:home:feed {...}', ok: true, result: 'OK', costMs: 2 },
  { engine: 'redis', connectionName: '本地开发', action: '新建键', detail: 'order:20261016:8842 (hash)', ok: true, result: '已创建 order:20261016:8842', costMs: 6 },
  { engine: 'memcached', connectionName: '本地缓存', action: '写入键', detail: 'session:3b8d0f51 (expire 1800s)', ok: true, result: 'STORED', costMs: 3 },
  { engine: 'redis', connectionName: '测试环境', action: '命令', detail: 'FLUSHDB ASYNC', ok: true, result: 'OK', costMs: 8 },
  { engine: 'memcached', connectionName: '本地缓存', action: '命令', detail: 'get user:1001:profile', ok: true, result: '1 个键命中', costMs: 1 },
  { engine: 'redis', connectionName: '测试环境', action: '删除键', detail: 'session:3b8d0f51', ok: true, result: '已删除 1 个键', costMs: 5 },
  { engine: 'memcached', connectionName: '会话缓存（生产）', action: '删除键', detail: 'session:expired:88f1', ok: true, result: 'DELETED', costMs: 2 },
  { engine: 'redis', connectionName: '生产（只读）', action: '建立连接', detail: 'redis-prod.internal:6380/0', ok: false, result: '连接超时', costMs: 8001 },
  { engine: 'memcached', connectionName: '本地缓存', action: '命令', detail: 'flush_all', ok: true, result: 'OK', costMs: 12 },
]

function mockLogsFor(date: string): LogEntry[] {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(4, 6)) - 1
  const d = Number(date.slice(6, 8))
  const base = new Date(y, m, d, 17, 30, 0).getTime()

  return MOCK_LOG_PRESETS.map((preset, index) => ({
    ...preset,
    timestamp: base - index * 917_137,
    /* 连接 id 按名称映射到演示配置，保证日志筛选能对上列表 */
    connectionId:
      preset.connectionName === '本地开发'
        ? 'local'
        : preset.connectionName === '本地缓存'
          ? 'mc-local'
          : preset.connectionName === '会话缓存（生产）'
            ? 'mc-session'
            : 'staging',
  }))
}

/*
 * 注意：返回时必须拷贝，不能直接交出数据源的引用。
 * 否则调用方（如本地插入 / 删除）在"服务端已改过数据源"之后再改动返回值，
 * 会作用到同一个数组上，表现为同一次操作插入两遍。
 */
/** 按首个 "::" 切分 stream 的复合行（与前端 splitPair 语义一致） */
function splitPairMock(raw: string): [string, string] {
  const index = raw.indexOf('::')
  if (index < 0) return [raw.trim(), '']
  return [raw.slice(0, index).trim(), raw.slice(index + 2).trim()]
}

/** mock 内模拟 Redis 的 zset 升序排列：分数数值升序，同分按成员字典序升序 */
function sortMockZset(entries: ZsetEntry[]): ZsetEntry[] {
  return [...entries].sort((a, b) => {
    const diff = Number(a.score) - Number(b.score)
    if (diff !== 0 && !Number.isNaN(diff)) return diff
    return a.member < b.member ? -1 : a.member > b.member ? 1 : 0
  })
}

/** mock zset 分页：desc 为 asc 的逆序，排名按全局降序从 1 开始 */
function paginateMockZset(
  entries: ZsetEntry[],
  offset: number,
  limit: number,
  order: ZsetOrder,
): { value: ZsetEntry[]; nextCursor: string | null } {
  const asc = sortMockZset(entries)
  const total = asc.length
  const ordered = order === 'asc' ? asc : [...asc].reverse()
  const page = ordered.slice(offset, offset + limit).map((entry, index) => ({
    ...entry,
    rank: order === 'desc' ? offset + index + 1 : total - (offset + index),
  }))
  const end = offset + page.length
  return { value: page, nextCursor: page.length > 0 && end < total ? String(end) : null }
}

/**
 * 浏览器预览的对比演示覆盖：仅用于 staging 连接的两个键，
 * 让「生产（只读） / 本地开发」与「测试环境」对比时能看到真实的 JSON / Hash 差异。
 * 其它连接、其它键与真实值读取保持原样。
 */
const MOCK_REDIS_OVERLAYS: Record<
  string,
  { strings?: Record<string, string>; hashes?: Record<string, Record<string, string>> }
> = {
  staging: {
    strings: {
      'cache:home:feed': JSON.stringify(
        { feedId: 8891, items: 23, generatedAt: '2026-10-16T08:12:03+08:00', ttlHint: 60 },
        null,
        2,
      ),
    },
    hashes: {
      'user:1001:profile': {
        id: '1001',
        name: '张伟',
        role: 'admin',
        level: '6',
        city: '武汉',
        createdAt: '2024-03-11',
        lastSeen: '1797640175',
      },
    },
  },
}

function mockValue(key: string, connectionId?: string): KeyValue {
  const meta = KEYS.find((item) => item.key === key)
  const type = meta?.type ?? 'string'
  const ttl = meta?.ttl ?? -1
  const overlay = connectionId ? MOCK_REDIS_OVERLAYS[connectionId] : undefined

  if (type === 'string') {
    const value = overlay?.strings?.[key] ?? STRINGS[key] ?? ''
    return { key, type, ttl, encoding: 'embstr', length: utf8Bytes(value), value }
  }
  if (type === 'hash') {
    const value = { ...(overlay?.hashes?.[key] ?? HASHS[key] ?? {}) }
    return { key, type, ttl, encoding: 'listpack', length: Object.keys(value).length, value }
  }
  if (type === 'list') {
    const value = [...(LISTS[key] ?? [])]
    return { key, type, ttl, encoding: 'quicklist', length: value.length, value }
  }
  if (type === 'set') {
    const value = [...(SETS[key] ?? [])]
    return { key, type, ttl, encoding: 'listpack', length: value.length, value }
  }
  if (type === 'zset') {
    const value = (ZSETS[key] ?? []).map((entry) => ({ ...entry }))
    return { key, type, ttl, encoding: 'skiplist', length: value.length, value, order: 'desc' }
  }
  if (type === 'stream') {
    const value = [...(STREAMS[key] ?? [])]
    return { key, type, ttl, encoding: 'stream', length: value.length, value }
  }
  return { key, type: 'none', ttl: -2, value: null }
}

/** mock 内容搜索：判断单个键是否命中，并收集最多 2 处数据命中上下文 */
function buildMockContentHit(
  meta: MockKey,
  keywordLower: string,
  scope: ContentSearchScope,
): ContentSearchHit | null {
  const base = { key: meta.key, type: meta.type, ttl: meta.ttl }
  const keyHit = scope !== 'data' && meta.key.toLowerCase().includes(keywordLower)
  if (scope === 'key') return keyHit ? { ...base, keyHit: true, dataHits: [] } : null

  /*
   * scope=all 时即使键名已命中，也必须继续检查数据：
   * 同一个键可能同时命中键名与数据，只返回 keyHit 会让「数据」页签漏掉它。
   */
  const value = mockValue(meta.key).value
  const contexts: ContentSearchContext[] = []
  const push = (where: string, text: string): boolean => {
    if (contexts.length >= CONTENT_SEARCH_MAX_CONTEXTS) return true
    if (!matchesKeyword(text, keywordLower)) return false
    const snippet = buildContentSnippet(text, keywordLower)
    if (snippet == null) return false
    contexts.push({ where, snippet })
    return contexts.length >= CONTENT_SEARCH_MAX_CONTEXTS
  }
  const full = (): boolean => contexts.length >= CONTENT_SEARCH_MAX_CONTEXTS

  if (meta.type === 'string' && typeof value === 'string') {
    push('string', value)
  } else if (meta.type === 'hash' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [field, fieldValue] of Object.entries(value as Record<string, string>)) {
      if (push(`hash.${field}`, field)) break
      if (push(`hash.${field}`, String(fieldValue))) break
      if (full()) break
    }
  } else if (meta.type === 'set' && Array.isArray(value)) {
    for (const member of value as string[]) {
      if (push('set.member', String(member)) || full()) break
    }
  } else if (meta.type === 'zset' && Array.isArray(value)) {
    for (const entry of value as ZsetEntry[]) {
      if (push('zset.member', String(entry.member))) break
      if (push('zset.score', String(entry.score))) break
      if (full()) break
    }
  } else if (meta.type === 'list' && Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (push(`list[${index}]`, String(value[index])) || full()) break
    }
  } else if (meta.type === 'stream' && Array.isArray(value)) {
    for (const raw of value as string[]) {
      const text = String(raw)
      const sep = text.indexOf(' :: ')
      const entryId = sep >= 0 ? text.slice(0, sep) : ''
      const body = sep >= 0 ? text.slice(sep + 4) : text
      if (push(`stream.${entryId}`, body) || full()) break
    }
  }

  if (!keyHit && !contexts.length) return null
  return {
    ...base,
    keyHit,
    dataHits: contexts.slice(0, CONTENT_SEARCH_MAX_CONTEXTS),
  }
}

/** mock 分页：游标统一用「下一个偏移量」，与真实实现的类型差异见 ValuePageOptions */
function paginateMockValue(full: KeyValue, limit: number, order: ZsetOrder = 'desc'): KeyValue {
  const size = Math.min(Math.max(Math.floor(limit || 500), 1), 20000)
  const raw = full.value
  if (full.type === 'zset' && Array.isArray(raw)) {
    const page = paginateMockZset(raw as ZsetEntry[], 0, size, order)
    return { ...full, value: page.value, order, nextCursor: page.nextCursor }
  }
  if (Array.isArray(raw)) {
    const page = raw.slice(0, size)
    return { ...full, value: page, nextCursor: raw.length > page.length ? String(page.length) : null }
  }
  if (raw && typeof raw === 'object') {
    const entries = Object.entries(raw)
    const page = entries.slice(0, size)
    return {
      ...full,
      value: Object.fromEntries(page),
      nextCursor: entries.length > page.length ? String(page.length) : null,
    }
  }
  return { ...full, nextCursor: null }
}

/* ---------------------------------------------------------------------------
 * 浏览器预览：?mockUpdate=1 时的自动更新与下载模拟
 * 只影响 dev 预览（生产构建 mock 会被整体剥离），用于不启动 Electron 也能
 * 查看自动更新横幅、下载进度与完成态的交互。
 * ------------------------------------------------------------------------- */
function previewUpdateRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('mockUpdate') === '1'
  } catch {
    return false
  }
}

function idleMockUpdate(version: string | null = null): UpdateDownloadState {
  return {
    phase: 'idle',
    version,
    percent: null,
    transferred: 0,
    total: null,
    bytesPerSecond: null,
    message: null,
  }
}

let mockUpdateState: UpdateDownloadState = idleMockUpdate()
let mockDownloadTimer: number | null = null
const mockDownloadListeners = new Set<(state: UpdateDownloadState) => void>()

function emitMockUpdateState(next: UpdateDownloadState): void {
  mockUpdateState = next
  for (const listener of mockDownloadListeners) {
    try {
      listener(next)
    } catch {
      /* 预览监听异常不影响模拟进度 */
    }
  }
}

export const mockApi: RedisDesktopApi = {
  app: {
    getVersion: async () => ok(APP_VERSION),
    getEnvInfo: async (): Promise<ApiResponse<EnvInfo>> =>
      ok({
        appVersion: APP_VERSION,
        electron: '未运行（浏览器预览）',
        chrome: /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '-',
        node: '未运行（浏览器预览）',
        v8: '-',
        platform: navigator.userAgent.includes('Windows') ? 'win32 x64' : '浏览器环境',
        arch: '-',
        locale: navigator.language,
        inElectron: false,
      }),
  },

  update: {
    check: async (): Promise<ApiResponse<UpdateCheckResult>> => {
      await delay(450)
      if (mockUpdateState.phase === 'error') mockUpdateState = idleMockUpdate()
      const result = await mockApi.update.autoResult()
      if (result.ok && result.data) return ok(result.data)
      return ok({
        currentVersion: APP_VERSION, latestVersion: APP_VERSION, hasUpdate: false,
        notes: null, pageUrl: 'https://github.com/qq281376065/keyper/releases',
        checkedAt: new Date().toISOString(), notice: null, canAutoUpdate: false, packageSize: null,
      })
    },
    openPage: async () => ok({ ok: true, message: '预览模式下不打开浏览器' }),
    /* 浏览器里没有安装包可下载：默认保持空闲态；?mockUpdate=1 时模拟后台下载进度 */
    state: async (): Promise<ApiResponse<UpdateDownloadState>> => ok(mockUpdateState),
    download: async (version: string): Promise<ApiResponse<UpdateDownloadState>> => {
      if (!previewUpdateRequested()) return ok(idleMockUpdate(version))
      if (mockDownloadTimer !== null) {
        window.clearInterval(mockDownloadTimer)
        mockDownloadTimer = null
      }
      const total = 86.4 * 1024 * 1024
      const speed = total / 6
      let transferred = 0
      emitMockUpdateState({
        phase: 'downloading',
        version,
        percent: 0,
        transferred: 0,
        total,
        bytesPerSecond: speed,
        message: null,
      })
      mockDownloadTimer = window.setInterval(() => {
        transferred = Math.min(total, transferred + total / 40)
        const done = transferred >= total
        const percent = done ? 100 : Math.round((transferred / total) * 1000) / 10
        emitMockUpdateState({
          phase: done ? 'downloaded' : 'downloading',
          version,
          percent,
          transferred,
          total,
          bytesPerSecond: done ? null : speed,
          message: null,
        })
        if (done && mockDownloadTimer !== null) {
          window.clearInterval(mockDownloadTimer)
          mockDownloadTimer = null
        }
      }, 150)
      return ok(mockUpdateState)
    },
    install: async (version) => {
      if (mockUpdateState.phase !== 'downloaded' || mockUpdateState.version !== version) return ok({ ok: false })
      emitMockUpdateState(idleMockUpdate())
      return ok({ ok: true, message: '预览模式下不会重启应用' })
    },
    onStateChange: (listener) => {
      mockDownloadListeners.add(listener)
      return () => {
        mockDownloadListeners.delete(listener)
      }
    },
    autoResult: async (): Promise<ApiResponse<UpdateCheckResult | null>> => {
      if (!previewUpdateRequested()) return ok(null)
      return ok({
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION.replace(/\d+$/, (n) => String(Number(n) + 1)),
        hasUpdate: true,
        notes: [
          '新增：支持拖动工作区页签，调整连接顺序。',
          '优化：重排实例概览，集中查看内存与命中率。',
          '修复：修正长字段换行时相邻记录重叠的问题。',
          '优化：操作日志按事件时间分组，便于定位命令。',
          '修复：修正有序集合中排名数字的对齐。',
        ].join('\n'),
        pageUrl: 'https://github.com/qq281376065/keyper/releases',
        checkedAt: new Date().toISOString(),
        notice: null,
        canAutoUpdate: true,
        packageSize: 86.4 * 1024 * 1024,
      })
    },
    onAutoChecked: () => () => {},
  },

  window: {
    // 浏览器预览没有窗口概念，全部 no-op（自绘按钮点了无反馈即正确行为）
    minimize: async () => ok(null),
    maxToggle: async () => ok(null),
    close: async () => ok(null),
    state: async () => ok({ maximized: false }),
    onStateChange: () => () => {},
    /* 浏览器里没有"窗口关闭"这回事，订阅一个永不触发的空监听 */
    onBeforeClose: () => () => {},
    closeHandled: () => {},
    confirmClose: () => {},
  },

  settings: {
    get: async (): Promise<ApiResponse<AppSettings>> => {
      await delay(60)
      return ok({ ...mockSettings })
    },
    save: async (patch: Partial<AppSettings>): Promise<ApiResponse<AppSettings>> => {
      await delay(120)
      mockSettings = { ...mockSettings, ...patch }
      try {
        localStorage.setItem(MOCK_SETTINGS_KEY, JSON.stringify(mockSettings))
      } catch {
        /* 写失败不影响当前会话（与 useTheme 的副本写法一致） */
      }
      return ok({ ...mockSettings })
    },
    // 浏览器预览没有真实文件系统，给一个示意路径
    configInfo: async () =>
      ok({ dir: '（浏览器预览无配置文件）', portable: false, reason: '当前运行在浏览器预览模式' }),
    /* 浏览器预览：模拟检测到一个本地代理，便于验证填充交互 */
    detectProxy: async () => {
      await delay(400)
      return ok({ found: true, url: 'http://127.0.0.1:7890', source: 'system' as const })
    },
  },

  searchHistory: {
    get: async (connId: string, db: number) => ok(mockHistoryOf(connId, db)),
    record: async (connId: string, db: number, term: string) =>
      ok(mockRecordHistory(connId, db, term)),
    remove: async (connId: string, db: number, term: string) =>
      ok(mockRemoveHistory(connId, db, term)),
    clear: async (connId: string, db: number) => ok(mockClearHistory(connId, db)),
  },

  favorites: {
    list: async (connId: string) => ok(mockFavoritesOf(connId)),
    toggle: async (connId: string, db: number, key: string) =>
      ok(mockToggleFavorite(connId, db, key)),
    remove: async (connId: string, db: number, key: string) =>
      ok(mockRemoveFavorite(connId, db, key)),
    clear: async (connId: string) => ok(mockClearFavorites(connId)),
  },

  cliHistory: {
    get: async (connId: string) => ok(mockCliHistoryOf(connId)),
    record: async (connId: string, command: string) => ok(mockRecordCliHistory(connId, command)),
    clear: async (connId: string) => ok(mockClearCliHistory(connId)),
  },

  luaScripts: {
    list: async () => ok(mockLuaScripts.map((item) => ({ ...item }))),
    save: async (request: LuaSaveRequest) => {
      const now = Date.now()
      const name = request.name.trim()
      if (!name) return { ok: false, error: 'script name is required' }
      if (request.id) {
        mockLuaScripts = mockLuaScripts.map((item) =>
          item.id === request.id
            ? { ...item, name, script: request.script, updatedAt: now }
            : item,
        )
      } else {
        mockLuaScripts = [
          { id: `mock-${now}`, name, script: request.script, createdAt: now, updatedAt: now },
          ...mockLuaScripts,
        ]
      }
      return ok(mockLuaScripts.map((item) => ({ ...item })))
    },
    remove: async (id: string) => {
      mockLuaScripts = mockLuaScripts.filter((item) => item.id !== id)
      return ok(mockLuaScripts.map((item) => ({ ...item })))
    },
    removeMany: async (ids: string[]) => {
      const remove = new Set(ids)
      mockLuaScripts = mockLuaScripts.filter((item) => !remove.has(item.id))
      return ok(mockLuaScripts.map((item) => ({ ...item })))
    },
  },

  log: {
    dates: async (): Promise<ApiResponse<LogFileInfo[]>> =>
      ok([
        { date: dayKey(0), size: 4096 },
        { date: dayKey(1), size: 3584 },
        { date: dayKey(2), size: 2048 },
      ]),
    read: async (query: LogQuery): Promise<ApiResponse<LogEntry[]>> => {
      await delay(140)
      const date = query?.date && /^\d{8}$/.test(query.date) ? query.date : dayKey(0)
      const list = mockLogsFor(date)
        .filter(createLogMatcher(query))
        .sort((a, b) => b.timestamp - a.timestamp)
      return ok(list)
    },
    dir: async (): Promise<ApiResponse<string>> => ok('（浏览器预览模式无本地日志目录）'),
    openDir: async (): Promise<ApiResponse<OperationResult>> =>
      ok({ ok: true, message: '预览模式不打开目录' }),
    /**
     * 错误落盘的浏览器模式对齐：无文件系统，console 留痕 +
     * sessionStorage 存 20 条（与 main.ts errorHandler 的旧兜底同源），
     * CDP / 排查时翻 sessionStorage 也能看到与产品一致的错误流。
     */
    reportError: async (report: ErrorReport): Promise<ApiResponse<OperationResult>> => {
      console.error(
        `[错误日志] [${report.source}] ${report.message}${report.stack ? '\n' + report.stack : ''}`,
      )
      try {
        const KEY = 'redisdesktop:error-reports'
        const list = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as ErrorReport[]
        list.unshift({ ...report, stack: report.stack?.slice(0, 2000) })
        sessionStorage.setItem(KEY, JSON.stringify(list.slice(0, 20)))
      } catch {
        /* sessionStorage 不可用不影响主流程 */
      }
      return ok({ ok: true, message: '预览模式已记录到控制台' })
    },
  },

  file: {
    saveText: async (options: {
      suggestedName?: string
      content: string
      filters?: { name: string; extensions: string[] }[]
    }) => {
      const filename = options.suggestedName || 'value.txt'
      const blob = new Blob([options.content], { type: 'text/plain;charset=utf-8' })
      // Chromium 支持文件系统访问 API 时，优先让用户选择保存路径（需保留用户手势，不能在弹窗前 await）
      const picker = (
        window as unknown as {
          showSaveFilePicker?: (opts: { suggestedName?: string }) => Promise<{
            name?: string
            createWritable: () => Promise<{
              write: (data: Blob) => Promise<void>
              close: () => Promise<void>
            }>
          }>
        }
      ).showSaveFilePicker
      if (typeof picker === 'function') {
        try {
          const handle = await picker({ suggestedName: filename })
          const writable = await handle.createWritable()
          await writable.write(blob)
          await writable.close()
          return ok({ saved: true, path: handle.name || filename })
        } catch (e) {
          if (e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError') {
            return ok({ saved: false })
          }
          // 权限或环境限制导致无法弹窗时，回退到浏览器下载
        }
      }
      await delay(120)
      // 浏览器环境用下载方式模拟主进程的保存对话框
      try {
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        link.click()
        URL.revokeObjectURL(url)
        return ok({ saved: true, path: '（浏览器预览：已触发下载）' })
      } catch {
        return ok({ saved: false })
      }
    },
    saveBytes: async (options: SaveBytesOptions): Promise<ApiResponse<SaveBytesResult>> => {
      await delay(120)
      try {
        const binary = atob(options.base64)
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
        const blob = new Blob([bytes], { type: 'application/octet-stream' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = options.suggestedName || 'value.bin'
        link.click()
        URL.revokeObjectURL(url)
        return ok({ saved: true, path: '（浏览器预览：已触发下载）' })
      } catch {
        return ok({ saved: false })
      }
    },
  },

  connection: {
    list: async () => {
      await delay(60)
      return ok(CONNECTIONS)
    },
    /**
     * 保存连接：真写回 CONNECTIONS（新增或覆盖同名 id）。
     *
     * 原实现只返回 [...CONNECTIONS, config] 的副本、不改数据源 ——
     * 保存后 bootstrap() 重新 list() 拿到的仍是旧列表，
     * 界面表现为"点了仅保存，弹窗关了但连接没出现"。
     * 与 remove 的教训同源：演示性返回会让闭环验证形同虚设。
     */
    save: async (config: CacheConnectionConfig) => {
      const index = CONNECTIONS.findIndex((item) => item.id === config.id)
      const next = { ...config } as CacheConnectionConfig
      if (next.environment !== undefined && !isConnectionEnvironment(next.environment)) {
        delete next.environment
      }
      if (next.readOnlyProtected !== undefined && typeof next.readOnlyProtected !== 'boolean') {
        delete next.readOnlyProtected
      }
      /* 与主进程一致：已有保护但载荷缺字段时保守保留；显式 false 才解除 */
      if (index >= 0 && CONNECTIONS[index]!.readOnlyProtected === true && next.readOnlyProtected === undefined) {
        next.readOnlyProtected = true
      }
      if (index >= 0) CONNECTIONS[index] = next
      else CONNECTIONS.push(next)
      return ok([...CONNECTIONS])
    },
    remove: async (id: string) => {
      // 与真实实现对齐：删除连接时清掉其全部历史桶（所有 db）
      const data = loadMockHistory()
      for (const key of Object.keys(data)) {
        if (key.startsWith(`${id}@`)) delete data[key]
      }
      saveMockHistory(data)
      /*
       * 真实删除 CONNECTIONS 元素（2026-10 批量删除需求）：原先是演示性
       * filter 返回（列表永远不变），置顶/排序同款教训 —— 单删走 UI 菜单
       * 时 CDP 断言只看 toast 没暴露；批量删除要验「列表真的变短」，
       * 假实现会让闭环验证形同虚设。同时清掉 order 持久化里的残留 id
       * （下次模块加载按旧 order 重排时，已删 id 不应再出现）。
       */
      const index = CONNECTIONS.findIndex((item) => item.id === id)
      if (index >= 0) CONNECTIONS.splice(index, 1)
      CONNECTED_IDS.delete(id)
      try {
        const order = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as string[]
        if (order.includes(id)) {
          localStorage.setItem(ORDER_KEY, JSON.stringify(order.filter((x) => x !== id)))
        }
      } catch {
        /* localStorage 不可用不影响删除主流程 */
      }
      return ok(CONNECTIONS.filter((item) => item.id !== id))
    },
    // 置顶必须真实变更 CONNECTIONS：save/remove 在 mock 里只是演示性返回，
    // 但置顶要看得到排序变化，list 返回时才能反映出来（CDP 验证依赖这一点）
    setPinned: async (id: string, pinned: boolean) => {
      const target = CONNECTIONS.find((item) => item.id === id)
      if (target) target.pinned = pinned || undefined
      return ok(CONNECTIONS)
    },
    // 拖拽排序：真实重排数组 + localStorage 落盘，刷新页面（模拟重启）后顺序保留
    reorder: async (ids: string[]) => {
      const byId = new Map(CONNECTIONS.map((item) => [item.id, item]))
      const ordered = ids.map((id) => byId.get(id)).filter((item): item is CacheConnectionConfig => !!item)
      for (const item of CONNECTIONS) if (!ids.includes(item.id)) ordered.push(item)
      CONNECTIONS.splice(0, CONNECTIONS.length, ...ordered)
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(ordered.map((item) => item.id)))
      } catch {
        /* 落盘失败不影响本次会话内的排序 */
      }
      return ok(CONNECTIONS)
    },
    exportToFile: async (options) => {
      await delay(80)
      if (!CONNECTIONS.length) return fail(t('connectionTransfer.noConnectionsToExport'))
      const { file, missingCredentials } = buildExportPayload(
        CONNECTIONS,
        { includeCredentials: options.includeCredentials === true },
        APP_VERSION,
      )
      const now = new Date()
      const pad = (value: number): string => String(value).padStart(2, '0')
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
      const fileName = `keyper-connections-${stamp}.json`
      downloadJson(fileName, `${JSON.stringify(file, null, 2)}\n`)
      return ok({ saved: true, path: fileName, exported: file.connections.length, missingCredentials })
    },
    importPick: async () => {
      const picked = await pickJsonFile()
      if (!picked) return ok(null)
      if (picked.size > MAX_TRANSFER_FILE_BYTES) {
        return fail(
          t('connectionTransfer.fileTooLarge', {
            max: Math.round(MAX_TRANSFER_FILE_BYTES / 1024 / 1024),
          }),
        )
      }
      try {
        const parsed = parseTransferText(await picked.text())
        const items = buildPreviewItems(parsed.configs, {
          existing: CONNECTIONS,
          isConnected: (id) => CONNECTED_IDS.has(id),
        })
        const token = `mock-import-${(importTokenSeq += 1)}`
        PENDING_IMPORTS.set(token, parsed)
        return ok({
          token,
          fileName: picked.name,
          formatVersion: parsed.formatVersion,
          ...(parsed.exportedAt ? { exportedAt: parsed.exportedAt } : {}),
          ...(parsed.appVersion ? { appVersion: parsed.appVersion } : {}),
          includesCredentials: parsed.includesCredentials,
          total: parsed.total,
          valid: parsed.configs.length,
          items,
          issues: parsed.issues,
        })
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error))
      }
    },
    importApply: async (token, options) => {
      const pending = PENDING_IMPORTS.get(token)
      PENDING_IMPORTS.delete(token)
      if (!pending) return fail(t('connectionTransfer.previewExpired'))
      const { next, summary, skippedConnected } = mergeImported(CONNECTIONS, pending.configs, {
        overwrite: options.overwrite === true,
        connectedIds: CONNECTED_IDS,
      })
      CONNECTIONS.splice(0, CONNECTIONS.length, ...next)
      return ok({ connections: [...CONNECTIONS], summary, skippedConnected })
    },
    importCancel: async (token) => {
      PENDING_IMPORTS.delete(token)
      return ok({ ok: true })
    },
    saveMany: async (configs) => {
      if (!configs.length) return fail(t('connectionTransfer.noConnections'))
      if (configs.length > MAX_TRANSFER_CONNECTIONS) {
        return fail(
          t('connectionTransfer.tooManyConnections', {
            max: MAX_TRANSFER_CONNECTIONS,
            count: configs.length,
          }),
        )
      }
      try {
        const parsed = parseTransferText(
          JSON.stringify({
            format: TRANSFER_FORMAT,
            version: TRANSFER_VERSION,
            exportedAt: new Date().toISOString(),
            appVersion: APP_VERSION,
            includesCredentials: true,
            connections: configs,
          }),
        )
        if (parsed.issues.length) return fail(parsed.issues[0]!.message)
        if (!parsed.configs.length) return fail(t('connectionTransfer.noConnections'))
        const { next, summary, skippedConnected } = mergeImported(CONNECTIONS, parsed.configs, {
          overwrite: false,
          connectedIds: new Set(),
        })
        CONNECTIONS.splice(0, CONNECTIONS.length, ...next)
        return ok({ connections: [...CONNECTIONS], summary, skippedConnected })
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error))
      }
    },
    test: async () => {
      await delay(420)
      return ok({ ok: true, message: '连接成功 · Redis 7.2.4 · 2ms' })
    },
    // 浏览器预览没有主进程推送，订阅为 no-op（返回取消函数）
    onStatusChange: () => () => {},
    connect: async (config: CacheConnectionConfig): Promise<ApiResponse<ConnectionState>> => {
      await delay(360)
      /*
       * 按引擎分流：返回的状态形状必须与该引擎的子类型一致。
       * 两个分支各自挑字段，不做 {...config} 展开 ——
       * 否则 Redis 的 db / Memcached 的 poolSize 会互相串到对方状态里，
       * 界面上就会出现"Memcached 连上后还显示 db0"这类脏数据。
       */
      if (config.engine === 'memcached') {
        CONNECTED_IDS.add(config.id)
        return ok({
          id: config.id,
          name: config.name,
          engine: 'memcached',
          host: config.host,
          port: config.port,
          poolSize: config.poolSize ?? 4,
          sshEnabled: !!(config.sshEnabled && config.ssh),
          sshHost: config.sshEnabled && config.ssh ? config.ssh.host : undefined,
          status: 'connected',
          latency: 1,
          version: '1.6.21',
        })
      }
      // 记录当前版本，后续 info / TTL 相关接口按此返回
      activeVersion = versionOf(config.id)
      CONNECTED_IDS.add(config.id)
      /*
       * 与主进程 connect 的 identity 同构：只挑字段，不做 {...config} 全展开。
       * 曾用全展开让 pinned/ssh 意外"顺带"保留，掩盖了主进程挑字段漏传
       * （连接成功置顶丢失）——mock 必须对齐真实实现的字段集，
       * 渲染端的补回逻辑（useRedis.connect 合并 pinned/ssh）才能被 CDP 验证到。
       */
      return ok({
        id: config.id,
        name: config.name,
        engine: 'redis',
        host: config.host,
        port: config.port,
        username: config.username,
        db: config.db,
        tls: config.tls,
        sshEnabled: config.sshEnabled && !!config.ssh,
        status: 'connected',
        latency: 2,
        version: activeVersion,
        mode: 'standalone',
      })
    },
    disconnect: async (id?: string): Promise<ApiResponse<OperationResult>> => {
      /* 对齐主进程：断开时一并清掉 Pub/Sub 与键空间订阅（不留幽灵订阅） */
      if (id) CONNECTED_IDS.delete(id)
      else CONNECTED_IDS.clear()
      PUBSUB_SUBS.clear()
      KEYSPACE_SUBS.clear()
      for (const id of [...KEYSPACE_TIMERS.keys()]) stopKeyspaceTicker(id)
      return ok({ ok: true })
    },
    status: async () => ok(true),
  },

  redis: {
    info: async () => {
      await delay(180)
      return ok({ ...SERVER_INFO, version: activeVersion })
    },
    /*
     * 监控采样：用时间驱动的平滑波形合成，两次采样之间单调字段（命中/淘汰）
     * 只增不减 —— 与真实 INFO 的累计语义一致，曲线与「区间增量」都能演示。
     */
    metrics: async (): Promise<ApiResponse<MetricsSample>> => {
      await delay(40)
      const now = Date.now()
      const tick = now / 1000
      const wave = (period: number, phase = 0): number => Math.sin((tick / period) * Math.PI * 2 + phase)
      const baseMemory = 193_600_000
      return ok({
        at: now,
        usedMemory: Math.round(baseMemory + wave(30) * 3_000_000 + wave(7) * 900_000),
        usedMemoryPeak: Math.round(baseMemory + 34_000_000),
        maxMemory: 2_147_483_648,
        opsPerSec: Math.max(0, Math.round(412 + wave(13) * 180 + wave(3) * 46)),
        connectedClients: Math.max(0, Math.round(18 + wave(45) * 5)),
        blockedClients: 0,
        totalKeys: 1284,
        hitRate: Math.round((98.7 + wave(19) * 0.5) * 10) / 10,
        keyspaceHits: 8_912_440 + Math.round((now % 86_400_000) / 70),
        keyspaceMisses: 118_764 + Math.round((now % 86_400_000) / 5200),
        evictedKeys: 1204 + Math.round((now % 86_400_000) / 20_000),
        expiredKeys: 48_210 + Math.round((now % 86_400_000) / 240_000),
        totalCommands: 9_824_410 + Math.round((now % 86_400_000) / 60),
        netInputBytes: 1_284_000_000 + Math.round((now % 86_400_000) * 14),
        netOutputBytes: 8_640_000_000 + Math.round((now % 86_400_000) * 92),
      })
    },
    versionInfo: async (): Promise<ApiResponse<VersionInfo>> => {
      await delay(200)
      return ok({
        version: activeVersion,
        mode: SERVER_INFO.mode,
        groups: [
          {
            section: 'Server',
            entries: [
              { key: 'redis_version', value: SERVER_INFO.version },
              { key: 'redis_git_sha1', value: 'c6f9e1a4' },
              { key: 'redis_git_dirty', value: '0' },
              { key: 'redis_build_id', value: 'a1b2c3d4e5f60718' },
              { key: 'redis_mode', value: SERVER_INFO.mode },
              { key: 'os', value: SERVER_INFO.os },
              { key: 'arch_bits', value: '64' },
              { key: 'process_id', value: String(SERVER_INFO.processId) },
              { key: 'run_id', value: '7f3c9a12b8e44d0fa5c6d1e29b3f8a70c4d5e612' },
              { key: 'tcp_port', value: '6379' },
              { key: 'uptime_in_days', value: String(SERVER_INFO.uptimeInDays) },
              { key: 'config_file', value: '/etc/redis/redis.conf' },
            ],
          },
          {
            section: 'Clients',
            entries: [
              { key: 'connected_clients', value: String(SERVER_INFO.connectedClients) },
              { key: 'maxclients', value: '10000' },
              { key: 'blocked_clients', value: '0' },
            ],
          },
          {
            section: 'Memory',
            entries: [
              { key: 'used_memory_human', value: SERVER_INFO.usedMemoryHuman },
              { key: 'used_memory_lua_human', value: SERVER_INFO.usedMemoryLua },
              { key: 'used_memory_peak_human', value: '256.18M' },
              { key: 'maxmemory_human', value: '2.00G' },
              { key: 'maxmemory_policy', value: 'allkeys-lru' },
              { key: 'mem_fragmentation_ratio', value: '1.12' },
              { key: 'mem_allocator', value: 'jemalloc-5.3.0' },
            ],
          },
          {
            section: 'Stats',
            entries: [
              { key: 'total_connections_received', value: '128442' },
              { key: 'total_commands_processed', value: '9824410' },
              { key: 'instantaneous_ops_per_sec', value: String(SERVER_INFO.opsPerSec) },
              { key: 'keyspace_hits', value: '8912440' },
              { key: 'keyspace_misses', value: '118764' },
              { key: 'expired_keys', value: '48210' },
              { key: 'evicted_keys', value: '1204' },
            ],
          },
          {
            section: 'Replication',
            entries: [
              { key: 'role', value: 'master' },
              { key: 'connected_slaves', value: '1' },
              { key: 'repl_backlog_active', value: '1' },
            ],
          },
          {
            section: 'Keyspace',
            entries: [
              { key: 'db0', value: 'keys=1284,expires=182,avg_ttl=1842000' },
              { key: 'db2', value: 'keys=316,expires=94,avg_ttl=924000' },
            ],
          },
        ],
        raw:
          '# Server\r\nredis_version:7.2.4\r\nredis_mode:standalone\r\n' +
          `os:${SERVER_INFO.os}\r\nuptime_in_days:${SERVER_INFO.uptimeInDays}\r\n`,
      })
    },
    databases: async () => ok(DATABASES),
    slowlog: async (_id: string, count = 10): Promise<ApiResponse<SlowlogOverview>> => {
      await delay(140)
      /* 与真实实现一致：RESET 后 len 与 entries 同步归零 */
      return ok({
        len: SLOWLOG.length,
        entries: SLOWLOG.slice(0, Math.max(0, count)).map((item) => ({
          ...item,
          command: [...item.command],
        })),
      })
    },
    /*
     * mock 契约：RESET 真清空 SLOWLOG，清空后再次查询必须返回空 ——
     * 「清空按钮真的生效」这一行为只有 mock 持久化状态才能在 CDP 里验证。
     */
    slowlogReset: async (id: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SLOWLOG RESET')
      if (blocked) return blocked
      await delay(80)
      SLOWLOG.length = 0
      return ok({ ok: true, message: '慢查询日志已清空' })
    },
    /*
     * mock 契约：与主进程共用 shared/keyspace 的 memoryPrefixOf
     * （聚合口径两处各写一套必然漂移）；字节数走确定公式，
     * 「某前缀共多少键、多少字节」可以被 CDP 精确断言。
     * mock 键量远低于扫描上限，truncated 恒 false（截断行为靠静态断言把关）。
     */
    memoryAnalysis: async (_id: string, depth = 1): Promise<ApiResponse<MemoryAnalysis>> => {
      await delay(200)
      const level = Math.min(Math.max(Math.floor(depth) || 1, 1), 4)
      const buckets = new Map<string, MemoryBucket>()
      let totalBytes = 0
      for (const item of KEYS) {
        const bytes = (MOCK_MEMORY_BASE[item.type] ?? 64) + item.key.length
        const prefix = memoryPrefixOf(item.key, level)
        const bucket = buckets.get(prefix) ?? { prefix, keys: 0, bytes: 0 }
        bucket.keys += 1
        bucket.bytes += bytes
        buckets.set(prefix, bucket)
        totalBytes += bytes
      }
      /* 桶上限与主进程同款截断（mock 键量恒低于 200，永不触发，行为靠静态断言把关） */
      const sorted = [...buckets.values()].sort((a, b) => b.bytes - a.bytes || a.prefix.localeCompare(b.prefix))
      const bucketsTruncated = sorted.length > MEMORY_BUCKET_LIMIT
      return ok({
        depth: level,
        scanned: KEYS.length,
        truncated: false,
        bucketsTruncated,
        totalBytes,
        buckets: bucketsTruncated ? sorted.slice(0, MEMORY_BUCKET_LIMIT) : sorted,
      })
    },
    /*
     * Pub/Sub mock：订阅状态真实记录（重复订阅幂等跳过），
     * publish 按「精确命中 or 模式命中」计算接收者并回声推送。
     */
    pubsubSubscribe: async (id: string, targets: string[], pattern = false): Promise<ApiResponse<PubsubState>> => {
      await delay(60)
      let subs = PUBSUB_SUBS.get(id)
      if (!subs) {
        subs = { channels: new Set(), patterns: new Set() }
        PUBSUB_SUBS.set(id, subs)
      }
      for (const target of targets) {
        const name = target.trim()
        if (name) (pattern ? subs.patterns : subs.channels).add(name)
      }
      return ok(pubsubStateOf(id))
    },
    pubsubUnsubscribe: async (id: string, targets: string[], pattern = false): Promise<ApiResponse<PubsubState>> => {
      await delay(60)
      const subs = PUBSUB_SUBS.get(id)
      if (subs) {
        for (const target of targets) {
          const name = target.trim()
          if (name) (pattern ? subs.patterns : subs.channels).delete(name)
        }
      }
      return ok(pubsubStateOf(id))
    },
    pubsubPublish: async (id: string, channel: string, message: string): Promise<ApiResponse<number>> => {
      const blocked = readonlyBlock(id, 'PUBLISH')
      if (blocked) return blocked
      await delay(60)
      const subs = PUBSUB_SUBS.get(id)
      const channelHit = !!subs?.channels.has(channel)
      const hitPattern = subs ? [...subs.patterns].find((p) => globToRegExp(p).test(channel)) : undefined
      if (!subs || (!channelHit && !hitPattern)) return ok(0)
      const kind: PubsubMessage['kind'] = channelHit ? 'message' : 'pmessage'
      const pattern = channelHit ? '' : (hitPattern ?? '')
      const payload: PubsubMessage = { connectionId: id, kind, channel, pattern, payload: message, timestamp: Date.now() }
      /* 回声延迟模拟真实网络往返，也让界面能演示「先发布后到达」的过程 */
      setTimeout(() => {
        for (const listener of pubsubListeners) listener(payload)
      }, 80)
      return ok(1)
    },
    pubsubStop: async (id: string): Promise<ApiResponse<OperationResult>> => {
      await delay(40)
      PUBSUB_SUBS.delete(id)
      return ok({ ok: true })
    },
    onPubsubMessage: (listener: (message: PubsubMessage) => void): (() => void) => {
      pubsubListeners.add(listener)
      return () => {
        pubsubListeners.delete(listener)
      }
    },
    keyspaceConfig: async (id: string): Promise<ApiResponse<KeyspaceConfig>> => {
      await delay(60)
      return ok({ events: keyspaceEventsOf(id) })
    },
    setKeyspaceConfig: async (id: string, events: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'CONFIG SET notify-keyspace-events')
      if (blocked) return blocked
      await delay(80)
      KEYSPACE_CONFIG.set(id, events)
      return ok({ ok: true })
    },
    keyspaceSubscribe: async (id: string, patterns: string[]): Promise<ApiResponse<PubsubState>> => {
      await delay(60)
      const subs = KEYSPACE_SUBS.get(id) ?? new Set<string>()
      for (const target of patterns) {
        const name = target.trim()
        if (name) subs.add(name)
      }
      KEYSPACE_SUBS.set(id, subs)
      startKeyspaceTicker(id)
      return ok({ channels: [], patterns: [...subs] })
    },
    keyspaceUnsubscribe: async (id: string, patterns: string[]): Promise<ApiResponse<PubsubState>> => {
      await delay(60)
      const subs = KEYSPACE_SUBS.get(id)
      if (subs) {
        for (const target of patterns) {
          const name = target.trim()
          if (name) subs.delete(name)
        }
        if (subs.size === 0) stopKeyspaceTicker(id)
      }
      return ok({ channels: [], patterns: subs ? [...subs] : [] })
    },
    keyspaceStop: async (id: string): Promise<ApiResponse<OperationResult>> => {
      await delay(40)
      KEYSPACE_SUBS.delete(id)
      stopKeyspaceTicker(id)
      return ok({ ok: true })
    },
    onKeyspaceEvent: (listener: (event: KeyspaceEvent) => void): (() => void) => {
      keyspaceListeners.add(listener)
      return () => {
        keyspaceListeners.delete(listener)
      }
    },
    scan: async (_id: string, options): Promise<ApiResponse<ScanResult>> => {
      await delay(150)
      const match = options?.match?.trim()
      let list = KEYS
      if (match && match !== '*') {
        /*
         * 与真实 Redis glob 语义对齐：
         * 无通配符 → 精确匹配（对应精确模式转义后的键名）；
         * 含 * → 子串包含（对应模糊模式的 *kw* 包夹）。
         */
        list = match.includes('*')
          ? KEYS.filter((item) => item.key.includes(match.replace(/\*/g, '')))
          : KEYS.filter((item) => item.key === match)
      }
      return ok({
        cursor: '0',
        db: options?.db ?? 0,
        keys: list.map((item) => ({ ...item })),
      })
    },
    lookupKey: async (_id: string, key: string): Promise<ApiResponse<RedisKeyItem | null>> => {
      await delay(60)
      const found = KEYS.find((item) => item.key === key)
      return ok(found ? { ...found } : null)
    },
    refreshKeys: async (_id: string, options?: RefreshKeysOptions): Promise<ApiResponse<RefreshKeysResult>> => {
      await delay(120)
      const match = options?.match?.trim() || '*'
      const matched =
        match === '*'
          ? KEYS
          : match.includes('*')
            ? KEYS.filter((item) => item.key.includes(match.replace(/\*/g, '')))
            : KEYS.filter((item) => item.key === match)
      const limit = options?.limit && options.limit > 0 ? Math.min(Math.floor(options.limit), 20000) : 0
      const keys = (limit ? matched.slice(0, limit) : matched).map((item) => ({ ...item }))
      return ok({ keys, cursor: '0', db: options?.db ?? 0 })
    },
    /*
     * 全库搜索：SCAN 循环下沉主进程后的渲染层新入口。
     * mock 对齐三件事：glob 语义与 scan 一致（*kw* → 子串包含）、
     * limit 截断 capped、取消令牌（searchCancel 递增，这里检查后返回部分结果）。
     */
    searchAll: async (
      id: string,
      options?: SearchAllOptions,
    ): Promise<ApiResponse<SearchAllResult>> => {
      const match = options?.match?.trim() || '*'
      const limit = clampSearchResultLimit(mockSettings.searchResultLimit)
      const token = (searchTokens.get(id) ?? 0) + 1
      searchTokens.set(id, token)
      const matched =
        match === '*'
          ? KEYS
          : match.includes('*')
            ? KEYS.filter((item) => item.key.includes(match.replace(/\*/g, '')))
            : KEYS.filter((item) => item.key === match)

      // 第一段延迟：扫描进行中，推一次进度（渲染层「已找到 N 条」的数据源）
      await delay(100)
      if (searchTokens.get(id) === token) {
        emitSearchProgress({ connectionId: id, found: Math.ceil(matched.length / 2) })
      }
      await delay(160)

      // 令牌失效（停止/新搜索/断开）：返回已找到的前一半 + cancelled，对齐真实取消语义
      if (searchTokens.get(id) !== token) {
        const half = matched.slice(0, Math.ceil(matched.length / 2))
        return ok({ keys: half.map((item) => ({ ...item })), capped: false, cancelled: true })
      }

      const capped = matched.length > limit
      const keys = (capped ? matched.slice(0, limit) : matched).map((item) => ({ ...item }))
      emitSearchProgress({ connectionId: id, found: keys.length })
      return ok({ keys, capped, cancelled: false })
    },
    searchCancel: async (id: string): Promise<ApiResponse<OperationResult>> => {
      searchTokens.set(id, (searchTokens.get(id) ?? 0) + 1)
      return ok({ ok: true })
    },
    contentSearch: async (
      id: string,
      options: ContentSearchOptions,
    ): Promise<ApiResponse<ContentSearchResult>> => {
      const keyword = String(options?.keyword ?? '').trim()
      const keywordLower = keyword.toLowerCase()
      const prefix = String(options?.prefix ?? '').trim()
      const scope: ContentSearchScope =
        options?.scope === 'key' || options?.scope === 'data' ? options.scope : 'all'
      const searchId = options?.searchId || `mock-cs-${Date.now()}`
      const limit = clampSearchResultLimit(mockSettings.searchResultLimit)
      const startedAt = Date.now()

      const token = (contentSearchTokens.get(id) ?? 0) + 1
      contentSearchTokens.set(id, token)
      if (!keyword) {
        return ok({
          searchId,
          hits: [],
          scanned: 0,
          total: 0,
          found: 0,
          elapsedMs: 0,
          capped: false,
          cancelled: false,
          partial: false,
        })
      }

      const candidates = prefix ? KEYS.filter((item) => item.key.startsWith(prefix)) : [...KEYS]
      const total = candidates.length
      const allHits: ContentSearchHit[] = []
      for (const meta of candidates) {
        const hit = buildMockContentHit(meta, keywordLower, scope)
        if (hit) allHits.push(hit)
      }
      const capped = allHits.length > limit
      const maxHits = capped ? limit : allHits.length

      const hits: ContentSearchHit[] = []
      let scanned = 0
      let cancelled = false
      let hitCursor = 0
      const stepSize = Math.max(1, Math.ceil(candidates.length / 8))
      const emit = (done: boolean, newHits?: ContentSearchHit[]): void => {
        const elapsedMs = Math.max(1, Date.now() - startedAt)
        emitContentSearchProgress({
          connectionId: id,
          searchId,
          scanned,
          total,
          found: hits.length,
          elapsedMs,
          speed: Math.round((scanned / elapsedMs) * 1000),
          capped,
          cancelled,
          partial: false,
          done,
          ...(newHits && newHits.length ? { newHits } : {}),
        })
      }

      emit(false)
      if (!candidates.length) {
        emit(true)
        return ok({
          searchId,
          hits,
          scanned: 0,
          total: 0,
          found: 0,
          elapsedMs: Math.max(1, Date.now() - startedAt),
          capped: false,
          cancelled: false,
          partial: false,
        })
      }

      for (let start = 0; start < candidates.length; start += stepSize) {
        await delay(70)
        if (contentSearchTokens.get(id) !== token) {
          cancelled = true
          break
        }
        const end = Math.min(start + stepSize, candidates.length)
        scanned = end
        // 收集落在本批键范围内的命中（按 key 对比，保持与扫描一致）
        const batchKeys = new Set(candidates.slice(start, end).map((item) => item.key))
        const newHits: ContentSearchHit[] = []
        while (hitCursor < allHits.length && hits.length < maxHits) {
          const hit = allHits[hitCursor]
          if (!batchKeys.has(hit.key)) {
            // mock 的 allHits 顺序与 candidates 一致，可安全跳过已扫描批之前的项
            const candidateIndex = candidates.findIndex((item) => item.key === hit.key)
            if (candidateIndex >= end) break
            hitCursor++
            continue
          }
          hitCursor++
          const copy: ContentSearchHit = {
            ...hit,
            dataHits: hit.dataHits.map((item) => ({ ...item })),
          }
          hits.push(copy)
          newHits.push(copy)
        }
        emit(false, newHits)
      }

      emit(true)
      return ok({
        searchId,
        hits,
        scanned,
        total,
        found: hits.length,
        elapsedMs: Math.max(1, Date.now() - startedAt),
        capped,
        cancelled,
        partial: false,
      })
    },
    contentSearchCancel: async (id: string): Promise<ApiResponse<OperationResult>> => {
      contentSearchTokens.set(id, (contentSearchTokens.get(id) ?? 0) + 1)
      return ok({ ok: true })
    },
    onContentSearchProgress: (listener) => {
      contentSearchProgressListeners.add(listener)
      return () => {
        contentSearchProgressListeners.delete(listener)
      }
    },
    bulk: async (id: string, options: BulkOpOptions): Promise<ApiResponse<BulkOpResult>> => {
      const targets = renameTargets(options)
      const unchanged: string[] = []
      const keys = options.keys ?? []
      const total = keys.length
      const succeeded: string[] = []
      const failed: Array<{ key: string; reason: string }> = []
      const notExecuted: string[] = []
      const unknown: string[] = []
      const blocked = readonlyBlock(
        id,
        options.action === 'delete'
          ? t('bulkOpsPanel.bulkDeleteKeys')
          : options.action === 'ttl'
            ? t('bulkOpsPanel.bulkSetTtl')
            : t('bulkOpsPanel.bulkRename'),
      )
      if (blocked) return blocked
      if (!total) {
        return ok({ succeeded, failed, cancelled: false, notExecuted, unknown, stoppedByReadonly: false })
      }
      const token = (bulkTokens.get(id) ?? 0) + 1
      bulkTokens.set(id, token)
      let cancelled = false
      let stoppedByReadonly = false
      /* 分片模拟主进程节奏：每 20 键一段延迟 + 进度，令牌失效或保护开启即停 */
      const CHUNK = 20
      for (let i = 0; i < keys.length; i += CHUNK) {
        if (bulkTokens.get(id) !== token) {
          cancelled = true
          notExecuted.push(...keys.slice(i))
          break
        }
        await delay(60)
        /* 每个分片边界重新读连接最新配置：保护开启后不再派发后续批次 */
        if (isReadonlyLocked(mockConnection(id))) {
          stoppedByReadonly = true
          notExecuted.push(...keys.slice(i))
          break
        }
        for (const key of keys.slice(i, i + CHUNK)) {
          const index = KEYS.findIndex((item) => item.key === key)
          if (options.action === 'delete') {
            if (index < 0) failed.push({ key, reason: `键 ${key} 已不存在` })
            else {
              KEYS.splice(index, 1)
              succeeded.push(key)
            }
          } else if (options.action === 'ttl') {
            if (index < 0) failed.push({ key, reason: `键 ${key} 已不存在` })
            else {
              if ((options.ttlSeconds ?? 0) <= 0 && KEYS[index].ttl === -1) unchanged.push(key)
              KEYS[index].ttl = (options.ttlSeconds ?? 0) > 0 ? (options.ttlSeconds as number) : -1
              succeeded.push(key)
            }
          } else {
            const next = targets.get(key)
            if (!next || next === key) {
              succeeded.push(key)
              continue
            }
            if (KEYS.some((item) => item.key === next)) {
              failed.push({ key, reason: `目标键 ${next} 已存在` })
            } else if (index < 0) {
              failed.push({ key, reason: `键 ${key} 已不存在` })
            } else {
              KEYS[index].key = next
              succeeded.push(key)
            }
          }
        }
        emitBulkProgress({ connectionId: id, done: Math.min(i + CHUNK, total), total })
      }
      return ok({ succeeded, unchanged, failed, cancelled, notExecuted, unknown, stoppedByReadonly })
    },
    bulkCancel: async (id: string): Promise<ApiResponse<OperationResult>> => {
      bulkTokens.set(id, (bulkTokens.get(id) ?? 0) + 1)
      return ok({ ok: true })
    },
    onBulkProgress: (listener: (progress: BulkProgress) => void): (() => void) => {
      bulkProgressListeners.add(listener)
      return () => {
        bulkProgressListeners.delete(listener)
      }
    },
    onSearchProgress: (listener: (progress: SearchProgress) => void): (() => void) => {
      searchProgressListeners.add(listener)
      return () => {
        searchProgressListeners.delete(listener)
      }
    },
    /* mock 是单一键空间：db 参数照收但不影响结果（预览模式下没有多库） */
    value: async (id: string, key: string, options?: ValueReadOptions, _db?: number) => {
      await delay(120)
      return ok(
        paginateMockValue(
          mockValue(key, id),
          options?.limit ?? 500,
          options?.order === 'asc' ? 'asc' : 'desc',
        ),
      )
    },
    valueBinary: async (
      id: string,
      key: string,
      options?: ValueBinaryOptions,
    ): Promise<ApiResponse<ValueBinaryResult>> => {
      await delay(60)
      const raw = mockValue(key, id)
      const text =
        typeof raw === 'string'
          ? raw
          : JSON.stringify(raw ?? { key, gzip: true, message: 'hello from gzip' }, null, 2)
      const bytes = new TextEncoder().encode(text)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      const result: ValueBinaryResult = {
        base64: btoa(binary),
        bytes: bytes.length,
        truncated: false,
      }
      if (options?.decode) {
        result.decodedText = text
        result.decodedBytes = bytes.length
      }
      return ok(result)
    },
    valuePage: async (
      id: string,
      key: string,
      options: ValuePageOptions,
    ): Promise<ApiResponse<ValuePageResult>> => {
      await delay(90)
      const full = mockValue(key, id)
      const limit = Math.min(Math.max(Math.floor(options.limit ?? 500), 1), 20000)
      // mock 的游标统一是偏移量（真实 hash/set 用 SCAN 游标，但两者都是不透明字符串）
      const offset = Math.max(Number(options.cursor) || 0, 0)
      const raw = full.value
      if (full.type === 'zset' && Array.isArray(raw)) {
        const order: ZsetOrder = options.order === 'asc' ? 'asc' : 'desc'
        const page = paginateMockZset(raw as ZsetEntry[], offset, limit, order)
        return ok({
          key,
          type: full.type,
          length: full.length,
          value: page.value,
          order,
          nextCursor: page.nextCursor,
        })
      }
      if (Array.isArray(raw)) {
        const page = raw.slice(offset, offset + limit)
        const end = offset + page.length
        return ok({
          key,
          type: full.type,
          length: full.length,
          value: page,
          nextCursor: end < raw.length ? String(end) : null,
        })
      }
      if (raw && typeof raw === 'object') {
        const entries = Object.entries(raw)
        const page = entries.slice(offset, offset + limit)
        const end = offset + page.length
        return ok({
          key,
          type: full.type,
          length: full.length,
          value: Object.fromEntries(page),
          nextCursor: end < entries.length ? String(end) : null,
        })
      }
      return ok({ key, type: full.type, length: full.length, value: raw, nextCursor: null })
    },
    setValue: async (id, key, type, payload, _ttl, _isNew, expected): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SET')
      if (blocked) return blocked
      await delay(180)
      if (type !== 'string' || typeof payload !== 'string' || expected !== mockValue(key, id).value) {
        return ok({ ok: false, conflict: true, message: '原值已变更，未保存' })
      }
      const overlay = MOCK_REDIS_OVERLAYS[id] ??= {}
      overlay.strings = { ...overlay.strings, [key]: payload }
      return ok({ ok: true, message: '已保存' })
    },
    remove: async (id: string, keys: string[], _db?: number): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'DEL')
      if (blocked) return blocked
      return ok({ ok: true, message: `已删除 ${keys.length} 个键` })
    },
    /*
     * mock 契约：真实实现会改库（EXPIRE / PERSIST），mock 必须真实改 KEYS，
     * 否则批量设置 TTL 的 CDP 验证全是假通过（与置顶 / 连接排序同款教训）。
     */
    setTtl: async (
      id: string,
      key: string,
      seconds: number,
      _db?: number,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'EXPIRE')
      if (blocked) return blocked
      await delay(80)
      const target = KEYS.find((item) => item.key === key)
      if (!target) return { ok: false, error: `键 ${key} 已不存在` }
      target.ttl = seconds <= 0 ? -1 : seconds
      return ok({ ok: true, message: seconds <= 0 ? '已设置为永久' : `TTL 已设置为 ${seconds}s` })
    },
    /*
     * mock 契约：真实实现带「目标键已存在则拒绝」的防覆盖防线，mock 对齐 ——
     * 批量重命名的失败路径（冲突跳过）全靠这里才能在 CDP 里验证。
     */
    rename: async (
      id: string,
      key: string,
      newKey: string,
      _db?: number,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'RENAME')
      if (blocked) return blocked
      await delay(80)
      const target = KEYS.find((item) => item.key === key)
      if (!target) return { ok: false, error: `键 ${key} 已不存在` }
      if (KEYS.some((item) => item.key === newKey)) {
        return { ok: false, error: `目标键 ${newKey} 已存在，重命名会覆盖它，已拒绝执行` }
      }
      target.key = newKey
      return ok({ ok: true, message: '已重命名' })
    },
    delHashField: async (
      id: string,
      key: string,
      field: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'HDEL')
      if (blocked) return blocked
      await delay(160)
      const target = HASHS[key]
      if (!target || !(field in target)) return { ok: false, error: `字段 ${field} 不存在` }
      delete target[field]
      return ok({ ok: true, message: `已删除字段 ${field}` })
    },
    setHashField: async (
      id: string,
      key: string,
      field: string,
      value: string,
      nextField?: string,
      expected?: string | null,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'HSET')
      if (blocked) return blocked
      await delay(180)
      const target = HASHS[key]
      if (!target) return { ok: false, error: `键 ${key} 已不存在` }
      const name = nextField ?? field
      if (expected !== undefined && (expected === null ? Object.hasOwn(target, field) : target[field] !== expected)) {
        return ok({ ok: false, message: '字段已存在或原值已变更' })
      }
      if (name !== field && Object.hasOwn(target, name)) return ok({ ok: false, message: '目标字段已存在' })
      const ttls = HASH_FIELD_TTLS[key]
      if (name !== field && ttls && field in ttls) {
        ttls[name] = ttls[field]
        delete ttls[field]
      }
      if (name !== field) {
        delete target[field]
        target[name] = value
        return ok({ ok: true, message: `已重命名为 ${name}` })
      }
      target[name] = value
      return ok({ ok: true, message: `已更新字段 ${name}` })
    },
    /**
     * 读取 hash 字段 TTL。
     * 低版本连接（< 7.4）返回 null，模拟真实的 unknown command ——
     * 界面据此判定能力不可用，与 Electron 环境行为保持一致。
     */
    hashFieldTtls: async (
      _id: string,
      key: string,
      fields: string[],
    ): Promise<ApiResponse<Record<string, number> | null>> => {
      await delay(90)
      if (!supportsFieldTtl(_id)) return ok(null)

      const target = HASHS[key]
      if (!target) return ok(null)

      const preset = HASH_FIELD_TTLS[key] ?? {}
      const result: Record<string, number> = {}
      for (const field of fields) {
        if (!(field in target)) {
          result[field] = -2
          continue
        }
        // 有预设用预设，否则视为永久字段
        result[field] = preset[field] ?? -1
      }
      return ok(result)
    },
    setHashFieldTtl: async (
      id: string,
      key: string,
      field: string,
      seconds: number,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'HEXPIRE')
      if (blocked) return blocked
      await delay(150)
      if (!supportsFieldTtl(id)) {
        return { ok: false, error: '当前服务端不支持字段级 TTL，需要 Redis 7.4 及以上版本' }
      }
      const target = HASHS[key]
      if (!target || !(field in target)) return { ok: false, error: `字段 ${field} 不存在` }

      // 写回模拟表，刷新后可见变化
      if (!HASH_FIELD_TTLS[key]) HASH_FIELD_TTLS[key] = {}
      HASH_FIELD_TTLS[key][field] = seconds > 0 ? seconds : -1

      return ok({
        ok: true,
        message: seconds > 0 ? `字段 ${field} 的 TTL 已设置为 ${seconds}s` : `已清除字段 ${field} 的过期时间`,
      })
    },
    setListElement: async (
      id: string,
      key: string,
      index: number,
      value: string,
      expected?: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'LSET')
      if (blocked) return blocked
      await delay(150)
      const list = LISTS[key]
      if (!list) return { ok: false, error: `键 ${key} 已不存在` }
      if (index < 0 || index >= list.length) return { ok: false, error: '该位置已不存在' }
      if (expected !== undefined && list[index] !== expected) return ok({ ok: false, message: '原值已变更' })
      list[index] = value
      return ok({ ok: true, message: `已更新第 ${index + 1} 项` })
    },
    delListElement: async (
      id: string,
      key: string,
      index: number,
      expected: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'LDEL')
      if (blocked) return blocked
      await delay(150)
      const list = LISTS[key]
      if (!list) return { ok: false, error: `键 ${key} 已不存在` }
      if (index < 0 || index >= list.length) return { ok: false, error: '该位置已不存在' }
      if (list[index] !== expected) return ok({ ok: false, conflict: true, message: t('safeEdit.changed') })
      list.splice(index, 1)
      const left = list.length
      return ok({
        ok: true,
        keyRemoved: !left,
        message: left ? `已删除第 ${index + 1} 项` : `已删除第 ${index + 1} 项（列表已空，键随之移除）`,
      })
    },
    appendListElement: async (
      id: string,
      key: string,
      value: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'RPUSH')
      if (blocked) return blocked
      await delay(150)
      if (!LISTS[key]) LISTS[key] = []
      LISTS[key].push(value)
      return ok({ ok: true, message: `已追加到末尾（共 ${LISTS[key].length} 项）` })
    },
    insertListElement: async (
      id: string,
      key: string,
      index: number,
      value: string,
      position: 'before' | 'after',
      expected: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'LINSERT')
      if (blocked) return blocked
      await delay(150)
      const list = LISTS[key]
      if (!list) return { ok: false, error: `键 ${key} 已不存在` }
      if (index < 0 || index >= list.length) return { ok: false, error: '基准位置已不存在' }
      if (list[index] !== expected) return ok({ ok: false, conflict: true, message: t('safeEdit.changed') })
      list.splice(position === 'before' ? index : index + 1, 0, value)
      return ok({ ok: true, message: `已在第 ${index + 1} 项${position === 'before' ? '前' : '后'}插入` })
    },
    setSetMember: async (
      id: string,
      key: string,
      member: string,
      next: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SREM/SADD')
      if (blocked) return blocked
      await delay(150)
      const set = SETS[key]
      if (!set) return { ok: false, error: `键 ${key} 已不存在` }
      const target = next
      if (target === member) return ok({ ok: true, message: '内容未发生变化' })

      const index = set.indexOf(member)
      if (index < 0) return { ok: false, error: `成员 ${member} 不存在` }
      if (set.includes(target)) return ok({ ok: false, message: '目标成员已存在' })
      set[index] = target
      return ok({ ok: true, message: '已修改成员' })
    },
    delSetMember: async (
      id: string,
      key: string,
      member: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SREM')
      if (blocked) return blocked
      await delay(150)
      const set = SETS[key]
      if (!set) return { ok: false, error: `键 ${key} 已不存在` }
      const index = set.indexOf(member)
      if (index < 0) return { ok: false, error: `成员 ${member} 不存在` }
      set.splice(index, 1)
      return ok({
        ok: true,
        message: set.length ? `已删除成员 ${member}` : `已删除成员 ${member}（集合已空，键随之移除）`,
      })
    },
    addSetMember: async (
      id: string,
      key: string,
      member: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SADD')
      if (blocked) return blocked
      await delay(150)
      const target = member
      if (!SETS[key]) SETS[key] = []
      const set = SETS[key]
      if (set.includes(target)) return ok({ ok: true, message: `成员 ${target} 已存在，未重复添加` })
      set.push(target)
      return ok({ ok: true, message: `已添加成员 ${target}（共 ${set.length} 个）` })
    },
    setZsetMember: async (
      id: string,
      key: string,
      member: string,
      nextMember: string,
      nextScore: string,
      expected?: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'ZREM/ZADD')
      if (blocked) return blocked
      await delay(150)
      const list = ZSETS[key]
      if (!list) return { ok: false, error: `键 ${key} 已不存在` }
      const target = nextMember
      const score = String(nextScore ?? '').trim()
      if (!score || !Number.isFinite(Number(score))) return { ok: false, error: 'score 必须是数字' }

      const index = list.findIndex((item) => item.member === member)
      if (index < 0) return { ok: false, error: `成员 ${member} 不存在` }

      if (expected !== undefined && list[index].score !== expected) return ok({ ok: false, message: '分数已变更' })
      if (target === member) {
        list[index] = { ...list[index], score }
        return ok({ ok: true, message: `已更新 ${target} 的 score 为 ${score}` })
      }

      const conflict = list.findIndex((item) => item.member === target)
      if (conflict >= 0) return ok({ ok: false, message: t('safeEdit.duplicate') })

      list[index] = { member: target, score }
      return ok({ ok: true, message: `已将 ${member} 改为 ${target}（score ${score}）` })
    },
    delZsetMember: async (
      id: string,
      key: string,
      member: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'ZREM')
      if (blocked) return blocked
      await delay(150)
      const list = ZSETS[key]
      if (!list) return { ok: false, error: `键 ${key} 已不存在` }
      const index = list.findIndex((item) => item.member === member)
      if (index < 0) return { ok: false, error: `成员 ${member} 不存在` }
      list.splice(index, 1)
      return ok({
        ok: true,
        message: list.length ? `已删除成员 ${member}` : `已删除成员 ${member}（集合已空，键随之移除）`,
      })
    },
    addZsetMember: async (
      id: string,
      key: string,
      member: string,
      scoreInput: string,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'ZADD')
      if (blocked) return blocked
      await delay(150)
      const target = member
      const score = String(scoreInput ?? '').trim()
      if (!score || !Number.isFinite(Number(score))) return { ok: false, error: 'score 必须是数字' }
      if (!ZSETS[key]) ZSETS[key] = []
      const list = ZSETS[key]
      const index = list.findIndex((item) => item.member === target)
      if (index >= 0) return ok({ ok: false, message: t('safeEdit.duplicate') })
      list.push({ member: target, score })
      return ok({ ok: true, message: `已添加成员 ${target}（共 ${list.length} 个）` })
    },
    zsetLookup: async (
      _id: string,
      key: string,
      member: string,
      options?: ZsetLookupOptions,
    ): Promise<ApiResponse<ZsetMemberLookupResult>> => {
      await delay(140)
      const readAt = Date.now()
      const memberText = typeof member === 'string' ? member : String(member ?? '')
      const meta = KEYS.find((item) => item.key === key)
      if (!meta) {
        return ok({ status: 'key-missing', key, member: memberText, rank: null, readAt })
      }
      if (meta.type !== 'zset') {
        return ok({
          status: 'wrong-type',
          key,
          member: memberText,
          rank: null,
          readAt,
          message: meta.type,
        })
      }
      const lookup = lookupZsetEntries(ZSETS[key] ?? [], memberText, options?.neighborsRadius ?? 0)
      const result: ZsetMemberLookupResult = {
        status: lookup.status,
        key,
        member: memberText,
        score: lookup.score,
        rank: lookup.rank,
        total: lookup.total,
        readAt,
        ...(lookup.neighbors ? { neighbors: lookup.neighbors } : {}),
      }
      return ok(result)
    },
    zsetRange: async (
      _id: string,
      key: string,
      options: ZsetRangeQueryOptions,
    ): Promise<ApiResponse<ZsetRangeQueryResult>> => {
      await delay(120)
      const readAt = Date.now()
      const order: ZsetOrder = options.order === 'asc' ? 'asc' : 'desc'
      const offset = Math.max(Math.floor(Number(options.offset) || 0), 0)
      const rawLimit = Math.floor(Number(options.limit) || 0)
      const limit = rawLimit > 0 ? Math.min(Math.max(rawLimit, 1), 200) : 100
      const meta = KEYS.find((item) => item.key === key)
      const failure = (
        status: ZsetRangeQueryResult['status'],
        message?: string,
      ): ApiResponse<ZsetRangeQueryResult> =>
        ok({
          status,
          key,
          total: 0,
          entries: [],
          order,
          offset,
          nextOffset: null,
          readAt,
          ...(message ? { message } : {}),
        })
      if (!meta) return failure('key-missing')
      if (meta.type !== 'zset') return failure('wrong-type', meta.type)
      const result = rangeZsetEntries(ZSETS[key] ?? [], {
        ...options,
        order,
        offset,
        limit,
      })
      if (result.status === 'error') return failure('error', result.message)
      const end = offset + result.entries.length
      const nextOffset =
        result.entries.length > 0 && end < result.total ? end : null
      return ok({
        status: 'ok',
        key,
        total: result.total,
        entries: result.entries,
        order,
        offset,
        nextOffset,
        readAt,
      })
    },
    /**
     * XADD 追加（真实写 STREAMS：生成「大于最后一条」的 ID 并追加，
     * 行格式 `id :: field=value` —— 本地更新与 CDP 断言都依赖真实落库）。
     */
    xaddEntry: async (
      id: string,
      key: string,
      fields: Array<[string, string]>,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'XADD')
      if (blocked) return blocked
      await delay(160)
      const clean = (fields ?? [])
        .map(([field, value]) => [field, value] as [string, string])
        .filter(([field]) => field.length > 0)
      if (!clean.length) return { ok: false, error: '字段名不能为空' }
      if (!STREAMS[key]) STREAMS[key] = []
      const list = STREAMS[key]
      /* ID 单调递增：取末条时间戳 +1（列表本身按 ID 升序渲染）；空流从当前时间起 */
      const lastId = list.length ? (list[list.length - 1].split(' :: ')[0] ?? '0-0') : '0-0'
      const lastMs = Number(lastId.split('-')[0]) || Date.now()
      const entryId = `${Math.max(lastMs + 1, Date.now())}-0`
      list.push(`${entryId} :: ${clean.map(([field, value]) => `${field}=${value}`).join(' ')}`)
      return ok({ ok: true, message: `已追加消息 ${entryId}` })
    },
    streamGroups: async (_id: string, key: string) =>
      ok(mockStreamGroups(key)),
    streamConsumers: async (_id: string, key: string, group: string) =>
      ok(mockStreamConsumers(key, group)),
    streamPendingSummary: async (_id: string, key: string, group: string) =>
      ok(mockStreamPendingSummary(key, group)),
    streamPending: async (
      _id: string,
      key: string,
      group: string,
      options?: StreamPendingOptions,
    ) => ok(mockStreamPending(key, group, options)),
    streamGroupCreate: async (
      id: string,
      key: string,
      group: string,
      startId: string,
      mkstream: boolean,
    ) => {
      const blocked = readonlyBlock(id, 'XGROUP CREATE')
      if (blocked) return blocked
      return ok(mockStreamGroupCreate(key, group, startId, mkstream))
    },
    streamGroupDestroy: async (id: string, key: string, group: string) => {
      const blocked = readonlyBlock(id, 'XGROUP DESTROY')
      if (blocked) return blocked
      return ok(mockStreamGroupDestroy(key, group))
    },
    streamGroupSetId: async (id: string, key: string, group: string, startId: string) => {
      const blocked = readonlyBlock(id, 'XGROUP SETID')
      if (blocked) return blocked
      const state = ensureStreamState(key)
      const target = state.groups.find((item) => item.name === group)
      if (target) target.lastDeliveredId = startId
      return ok({ ok: true, message: group })
    },
    streamAck: async (id: string, key: string, group: string, ids: string[]) => {
      const blocked = readonlyBlock(id, 'XACK')
      if (blocked) return blocked
      return ok(mockStreamAck(key, group, ids))
    },
    streamClaim: async (
      id: string,
      key: string,
      group: string,
      consumer: string,
      _minIdleMs: number,
      ids: string[],
    ) => {
      const blocked = readonlyBlock(id, 'XCLAIM')
      if (blocked) return blocked
      return ok(mockStreamClaim(key, group, consumer, ids))
    },
    streamDel: async (id: string, key: string, ids: string[]) => {
      const blocked = readonlyBlock(id, 'XDEL')
      if (blocked) return blocked
      const list = STREAMS[key] ?? []
      STREAMS[key] = list.filter((entry) => !ids.includes(entry.split(' :: ')[0] ?? ''))
      return ok({ ok: true, affected: list.length - (STREAMS[key]?.length ?? 0), message: '' })
    },
    streamTrim: async (id: string, key: string, options: StreamTrimOptions) => {
      const blocked = readonlyBlock(id, 'XTRIM')
      if (blocked) return blocked
      return ok(mockStreamTrim(key, options))
    },
    createKey: async (
      id: string,
      key: string,
      type: RedisValueType,
      payload?: string | string[] | Record<string, string>,
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'CREATE KEY')
      if (blocked) return blocked
      await delay(200)
      if (KEYS.some((item) => item.key === key)) {
        return { ok: false, error: `键 ${key} 已存在` }
      }
      if (type !== 'string') {
        const isEmpty =
          type === 'hash'
            ? Object.keys((payload as Record<string, string>) ?? {}).length === 0
            : ((payload as string[]) ?? []).length === 0
        if (isEmpty) return { ok: false, error: `${type} 类型至少需要一个元素才能落库` }
      }
      return ok({ ok: true, message: `已创建 ${key}` })
    },
    cli: async (id: string, command: string): Promise<ApiResponse<CliResult>> => {
      const blocked = cliReadonlyBlock(id, command)
      if (blocked) return blocked
      await delay(160)
      const head = command.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
      if (CLI_HISTORY[head]) return ok(CLI_HISTORY[head])
      if (head === 'get') {
        const key = command.trim().split(/\s+/)[1] ?? ''
        return ok({ output: STRINGS[key] ?? '(nil)', costMs: 1 })
      }
      return ok({ output: '(error) ERR 预览模式仅支持 PING / INFO / DBSIZE / GET', costMs: 1 })
    },
    evalScript: async (
      id: string,
      script: string,
      _options: EvalOptions,
    ): Promise<ApiResponse<CliResult>> => {
      const target = mockConnection(id)
      if (isReadonlyLocked(target)) {
        return readonlyFail(t('readonly.blockedScript', { command: 'EVAL', name: target?.name ?? id }))
      }
      await delay(120)
      if (!script.trim()) return ok({ output: '', error: 'empty script', costMs: 0 })
      if (script.includes('error(')) {
        return ok({ output: '', error: 'ERR user_script:1: mock error', costMs: 2 })
      }
      return ok({ output: '(integer) 1', costMs: 2 })
    },
    scriptKill: async (id: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'SCRIPT KILL')
      if (blocked) return blocked
      return ok({ ok: true, message: 'SCRIPT KILL' })
    },
  },

  /*
   * Memcached 预览数据。
   *
   * 刻意不与上面 redis 的演示数据共用任何变量 ——
   * 浏览器预览里也要能验证"两个模块互不干扰"：
   * 在 Memcached 面板里写入一个键，Redis 的键列表不应出现它。
   */
  memcached: {
    overview: async (id: string): Promise<ApiResponse<MemcachedOverview>> => {
      await delay(180)
      if (!MOCK_MC_KEYS[id]) MOCK_MC_KEYS[id] = seedMemcached(id)
      const store = MOCK_MC_KEYS[id]!
      const totalBytes = [...store.values()].reduce((sum, item) => sum + utf8Bytes(item.data), 0)
      const hits = 48_213
      const misses = 1_642
      return ok({
        version: '1.6.21',
        items: aggregateSlabs(store),
        settings: {
          maxbytes: '268435456',
          maxconns: '1024',
          tcpport: '11211',
          num_threads: '4',
          evictions: 'on',
          growth_factor: '1.25',
        },
        stats: {
          pid: '2841',
          uptime: String(60 * 60 * 26 + 812),
          time: String(Math.floor(Date.now() / 1000)),
          version: '1.6.21',
          threads: '4',
          curr_connections: '37',
          total_connections: '1284',
          cmd_get: String(hits + misses),
          cmd_set: '9214',
          get_hits: String(hits),
          get_misses: String(misses),
          curr_items: String(store.size),
          total_items: '18422',
          bytes: String(totalBytes),
          limit_maxbytes: '268435456',
          evictions: '0',
          reclaimed: '412',
        },
      })
    },

    slabs: async (id: string): Promise<ApiResponse<MemcachedSlab[]>> => {
      await delay(120)
      if (!MOCK_MC_KEYS[id]) MOCK_MC_KEYS[id] = seedMemcached(id)
      /*
       * aggregateSlabs 为每个 slab 输出三个键（:number / :age / :evicted）。
       * 直接 map 会把同一个 slab 产出三次 —— React 报"重复 key"，
       * 表格里也会出现三行一样的 slab。必须按 slab 编号去重合并。
       * 真实主进程实现（memcachedManager.slabs）用的是 Map 聚合，
       * 天然不会重复；mock 这里要与它对齐。
       */
      const groups = aggregateSlabs(MOCK_MC_KEYS[id]!)
      const bySlab = new Map<number, MemcachedSlab>()
      for (const [key, value] of Object.entries(groups)) {
        const match = /^items:(\d+):(\w+)$/.exec(key)
        if (!match) continue
        const slab = Number(match[1])
        const field = match[2]
        if (!Number.isFinite(slab)) continue
        const entry = bySlab.get(slab) ?? { slab, count: 0, age: 240, evicted: 0 }
        if (field === 'number') entry.count = Number(value) || 0
        else if (field === 'age') entry.age = Number(value) || 240
        else if (field === 'evicted') entry.evicted = Number(value) || 0
        bySlab.set(slab, entry)
      }
      return ok([...bySlab.values()].filter((item) => item.count > 0).sort((a, b) => a.slab - b.slab))
    },

    keys: async (
      id: string,
      options?: { offset?: number; limit?: number; refresh?: boolean },
    ): Promise<ApiResponse<MemcachedKeyList>> => {
      await delay(320)
      if (!MOCK_MC_KEYS[id]) MOCK_MC_KEYS[id] = seedMemcached(id)
      const store = MOCK_MC_KEYS[id]!
      const offset = Math.max(0, options?.offset ?? 0)
      const limit = Math.max(1, options?.limit ?? 200)
      /* 顺序固定，翻页按 offset 切片，与主进程 metadump 快照的行为一致 */
      const items = [...store.entries()]
        .map(([key, item]) => ({
          key,
          bytes: utf8Bytes(item.data),
          expiresAt: item.expiresAt,
          slab: 1,
        }))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      const page = items.slice(offset, offset + limit)
      const nextOffset = offset + page.length
      const hasMore = nextOffset < items.length
      return ok({
        items: page,
        total: items.length,
        hasMore,
        nextOffset: hasMore ? nextOffset : 0,
        source: 'metadump',
        truncated: false,
        deniedSlabs: [],
      })
    },

    get: async (id: string, key: string): Promise<ApiResponse<MemcachedValue>> => {
      await delay(90)
      const store = MOCK_MC_KEYS[id] ?? (MOCK_MC_KEYS[id] = seedMemcached(id))
      const found = store.get(key)
      if (!found) return ok({ found: false, data: '', bytes: 0, flags: 0 })
      const now = Math.floor(Date.now() / 1000)
      return ok({
        found: true,
        data: found.data,
        cas: found.cas ??= String(++mcRevision),
        bytes: utf8Bytes(found.data),
        flags: found.flags,
        ttl: found.expiresAt ? Math.max(0, found.expiresAt - now) : -1,
      })
    },

    getBinary: async (
      id: string,
      key: string,
      options?: ValueBinaryOptions,
    ): Promise<ApiResponse<ValueBinaryResult>> => {
      await delay(60)
      const store = MOCK_MC_KEYS[id] ?? (MOCK_MC_KEYS[id] = seedMemcached(id))
      const found = store.get(key)
      if (!found) return ok({ base64: '', bytes: 0, truncated: false })
      const bytes = new TextEncoder().encode(found.data)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      const result: ValueBinaryResult = {
        base64: btoa(binary),
        bytes: bytes.length,
        truncated: false,
      }
      if (options?.decode) {
        result.decodedText = found.data
        result.decodedBytes = bytes.length
      }
      return ok(result)
    },

    set: async (
      id: string,
      key: string,
      value: string,
      options?: {
        exptime?: number
        mode?: 'set' | 'add' | 'replace'
        expectedCas?: string
        allowPermanent?: boolean
        flags?: number
        ttlSeconds?: number
      },
    ): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'set')
      if (blocked) return blocked
      await delay(80)
      const store = MOCK_MC_KEYS[id] ?? (MOCK_MC_KEYS[id] = seedMemcached(id))
      if (options?.expectedCas !== undefined) {
        const old = store.get(key)
        if (!old || old.cas !== options.expectedCas || (old.expiresAt && old.expiresAt <= Date.now() / 1000)) {
          return ok({ ok: false, conflict: true, message: '数据已变更或过期' })
        }
        const ttl = options.ttlSeconds
        const expiresAt = ttl === undefined ? old.expiresAt : ttl < 0 ? 0 : Math.floor(Date.now() / 1000) + Math.max(1, ttl)
        store.set(key, { ...old, data: value, expiresAt, cas: String(++mcRevision) })
        return ok({ ok: true, message: '已保存' })
      }
      const mode = options?.mode ?? 'set'
      if (mode === 'add' && store.has(key)) {
        return ok({ ok: false, message: '键已存在，未写入（add 语义）' })
      }
      if (mode === 'replace' && !store.has(key)) {
        return ok({ ok: false, message: '键不存在，未写入（replace 语义）' })
      }
      const ttl = options?.ttlSeconds
      const exptime = ttl !== undefined ? (ttl < 0 ? 0 : Math.max(1, ttl)) : options?.exptime ?? 0
      store.set(key, {
        data: value,
        flags: options?.flags ?? 0,
        expiresAt: exptime > 0 ? Math.floor(Date.now() / 1000) + exptime : 0,
      })
      return ok({ ok: true, message: '已保存' })
    },

    remove: async (id: string, key: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'delete')
      if (blocked) return blocked
      await delay(70)
      const store = MOCK_MC_KEYS[id]
      if (!store || !store.delete(key)) return ok({ ok: false, message: '键不存在' })
      return ok({ ok: true, message: '已删除' })
    },

    touch: async (id: string, key: string, seconds: number): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'touch')
      if (blocked) return blocked
      await delay(60)
      const store = MOCK_MC_KEYS[id]
      const item = store?.get(key)
      if (!store || !item) return ok({ ok: false, message: '键不存在' })
      const exptime = seconds < 0 ? 0 : Math.max(1, seconds)
      item.expiresAt = exptime > 0 ? Math.floor(Date.now() / 1000) + exptime : 0
      return ok({ ok: true, message: 'TTL 已更新' })
    },

    rename: async (id: string, key: string, newKey: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'rename')
      if (blocked) return blocked
      await delay(90)
      const store = MOCK_MC_KEYS[id] ?? (MOCK_MC_KEYS[id] = seedMemcached(id))
      const source = store.get(key)
      if (!source) return ok({ ok: false, message: '键已过期或被删除' })
      const target = newKey.trim()
      if (!target) return ok({ ok: false, message: '新的键名不能为空' })
      if (target === key) return ok({ ok: true, message: '键名未变化' })
      if (store.has(target)) {
        return ok({ ok: false, message: `目标键 ${target} 已存在，重命名会覆盖它，已拒绝执行` })
      }
      store.set(target, { ...source })
      store.delete(key)
      return ok({ ok: true, message: '已重命名' })
    },

    flush: async (id: string): Promise<ApiResponse<OperationResult>> => {
      const blocked = readonlyBlock(id, 'flush_all')
      if (blocked) return blocked
      await delay(200)
      MOCK_MC_KEYS[id] = new Map()
      return ok({ ok: true, message: '已清空全部数据' })
    },
  },

  /*
   * 同引擎只读对比（R06）：只读接口，不受连接写保护拦截，也不会修改任何数据。
   * 快照结构与主进程 compare-service 保持一致，两侧对比由渲染层共用 shared/compare。
   */
  compare: {
    read: async (target: CompareReadTarget): Promise<ApiResponse<CompareSnapshot>> => {
      const connectionId = typeof target?.connectionId === 'string' ? target.connectionId : ''
      const key = typeof target?.key === 'string' ? target.key : ''
      if (!connectionId) return fail(t('compare.connectionNotFound', { name: '(empty)' }))
      if (!key) return fail(t('compare.keyRequired'))
      const config = mockConnection(connectionId)
      if (!config) return fail(t('compare.connectionNotFound', { name: connectionId }))
      const db =
        config.engine === 'redis'
          ? typeof target.db === 'number'
            ? target.db
            : (config as RedisConnectionConfig).db ?? 0
          : undefined
      const source: CompareSourceInfo = {
        connectionId: config.id,
        connectionName: config.name || `${config.host}:${config.port}`,
        engine: config.engine,
        ...(config.environment ? { environment: config.environment } : {}),
        readOnlyProtected: config.readOnlyProtected === true,
        host: config.host,
        port: config.port,
        ...(db !== undefined ? { db } : {}),
      }
      await delay(120)
      const readAt = Date.now()
      const missing = (): CompareSnapshot => ({
        source,
        key,
        readAt,
        status: 'missing',
        completeness: 'complete',
        value: null,
      })
      if (config.engine === 'memcached') {
        const store = MOCK_MC_KEYS[connectionId] ?? (MOCK_MC_KEYS[connectionId] = seedMemcached(connectionId))
        const item = store.get(key)
        if (!item) return ok(missing())
        const now = Math.floor(Date.now() / 1000)
        const ttl = item.expiresAt ? Math.max(0, item.expiresAt - now) : -1
        const bytes = utf8Bytes(item.data)
        return ok({
          source,
          key,
          readAt,
          status: 'found',
          dataType: 'memcached',
          valueKind: classifyCompareText(item.data, true),
          ttl,
          completeness: 'complete',
          value: item.data,
          size: bytes,
          meta: { bytes, flags: item.flags, ttlSupported: true },
        })
      }
      const meta = KEYS.find((item) => item.key === key)
      if (!meta) return ok(missing())
      const full = mockValue(key, connectionId)
      const ttl = typeof full.ttl === 'number' ? full.ttl : -1
      if (full.type === 'string') {
        const text = typeof full.value === 'string' ? full.value : ''
        const bytes = utf8Bytes(text)
        const truncated = bytes > VALUE_STRING_MAX_BYTES
        const clipped = truncated ? text.slice(0, VALUE_STRING_MAX_BYTES) : text
        return ok({
          source,
          key,
          readAt,
          status: 'found',
          dataType: 'string',
          valueKind: classifyCompareText(clipped),
          ttl,
          completeness: truncated ? 'partial' : 'complete',
          ...(truncated ? { completenessReason: 'size-limit' as const } : {}),
          value: clipped,
          size: bytes,
        })
      }
      if (full.type === 'hash') {
        const record =
          full.value && typeof full.value === 'object' && !Array.isArray(full.value)
            ? { ...(full.value as Record<string, string>) }
            : {}
        const total = Object.keys(record).length
        const partial = total > COMPARE_HASH_MAX_FIELDS
        const kept = partial
          ? Object.fromEntries(Object.entries(record).slice(0, COMPARE_HASH_MAX_FIELDS))
          : record
        return ok({
          source,
          key,
          readAt,
          status: 'found',
          dataType: 'hash',
          valueKind: 'hash',
          ttl,
          completeness: partial ? 'partial' : 'complete',
          ...(partial ? { completenessReason: 'field-limit' as const } : {}),
          value: kept,
          size: total,
        })
      }
      return ok({
        source,
        key,
        readAt,
        status: 'found',
        dataType: full.type,
        valueKind: 'unsupported',
        ttl,
        completeness: 'unknown',
        completenessReason: 'unsupported-type',
        value: null,
        ...(typeof full.length === 'number' ? { size: full.length } : {}),
      })
    },
  },
}

/* ---------------------------------------------------------------- Memcached 演示数据 */

let mcRevision = 0
interface MockMcItem {
  cas?: string
  data: string
  flags: number
  /** 绝对过期时间（秒）；0 表示永不过期 */
  expiresAt: number
}

const MOCK_MC_KEYS: Record<string, Map<string, MockMcItem>> = {}

function seedMemcached(id?: string): Map<string, MockMcItem> {
  const now = Math.floor(Date.now() / 1000)
  const sessionData =
    id === 'mc-session'
      ? '{"uid":1001,"role":"admin","region":"cn-east","loginAt":"2026-10-29T09:12:00Z"}'
      : '{"uid":1001,"role":"admin","loginAt":"2026-10-29T09:12:00Z"}'
  const seed: Array<[string, string, number]> = [
    ['session:8f2a1c', sessionData, 1800],
    ['session:3b8d0f', '{"uid":2048,"role":"user","loginAt":"2026-10-29T10:03:11Z"}', 1800],
    ['cache:home:feed:zh', '[{"id":"a1","title":"今日推荐"},{"id":"a2","title":"热门榜单"}]', 600],
    ['cache:home:feed:en', '[{"id":"b1","title":"Recommended"},{"id":"b2","title":"Trending"}]', 600],
    ['user:1001:profile', '{"name":"林工","level":12,"avatar":"/a/1001.png"}', 3600],
    ['user:2048:profile', '{"name":"测试账号","level":3,"avatar":"/a/2048.png"}', 3600],
    ['rate:api:1001', '37', 60],
    ['rate:api:2048', '412', 60],
    ['lock:order:8842', '1', 30],
    ['feature:flags', '{"newCheckout":true,"darkMode":false,"betaSearch":true}', 0],
    ['config:site', '{"locale":"zh-CN","currency":"CNY","pageSize":20}', 0],
    ['hot:keywords', '缓存,Redis,Memcached,连接池,运维', 300],
  ]
  const map = new Map<string, MockMcItem>()
  for (const [key, data, ttl] of seed) {
    map.set(key, {
      data,
      flags: id === 'mc-session' && key === 'session:8f2a1c' ? 7 : 0,
      expiresAt: ttl > 0 ? now + ttl : 0,
    })
  }
  return map
}

/** 把键集合聚合成 `items:<slab>:number` 形态，与真实 stats items 对齐 */
function aggregateSlabs(store: Map<string, MockMcItem>): Record<string, string> {
  const out: Record<string, string> = {}
  /* 演示用：按值长度粗略分到 3 个 slab，模拟真实的分档 */
  const buckets = new Map<number, number>()
  for (const [, item] of store) {
    const size = utf8Bytes(item.data)
    const slab = size <= 64 ? 1 : size <= 256 ? 2 : 3
    buckets.set(slab, (buckets.get(slab) ?? 0) + 1)
  }
  for (const [slab, count] of buckets) {
    out[`items:${slab}:number`] = String(count)
    out[`items:${slab}:age`] = '240'
    out[`items:${slab}:evicted`] = '0'
  }
  return out
}
