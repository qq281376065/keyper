import { BrowserWindow, app, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { IPC } from '../../shared/api'
import { redactCliSecrets } from '../../shared/cli-redact'
import { isConnectionEnvironment, isReadonlyLocked } from '../../shared/connection-policy'
import { t } from '@shared/i18n'
import {
  ReadonlyProtectedError,
  assertCliAllowed,
  withWriteGuard,
} from './readonly-guard'
import type {
  CacheConnectionConfig,
  CacheEngine,
  MemcachedConnectionConfig,
  MemcachedKeyList,
  MemcachedOverview,
  MemcachedSlab,
  MemcachedValue,
} from '../../shared/types'
import { connectionManager, setReadonlyProtectionChecker } from '../services/connection-manager'
import { readCompareSnapshot } from '../services/compare-service'
import { memcachedManager } from '../services/engines/memcached/manager'
import { getEngine, registerEngine } from '../services/engines/registry'
import { loadConnections, saveConnections } from '../services/connection-store'
import {
  MAX_TRANSFER_CONNECTIONS,
  buildExportPayload,
  buildPreviewItems,
  dropImport,
  mergeImported,
  parseTransferText,
  peekImport,
  readTransferFile,
  stashImport,
  validateConnectionEntries,
  writeTransferFile,
} from '../services/connection-transfer'
import { appendErrorLog, appendLog, listLogFiles, logDir, openLogDir, readLogs } from '../services/log-service'
import {
  clearSearchHistory,
  getSearchHistory,
  recordSearchHistory,
  removeSearchHistory,
  pruneConnectionSearchHistory,
} from '../services/search-history-store'
import {
  clearFavorites,
  getFavorites,
  pruneConnectionFavorites,
  removeFavorite,
  toggleFavorite,
} from '../services/favorites-store'
import {
  clearCliHistory,
  getCliHistory,
  pruneConnectionCliHistory,
  recordCliHistory,
} from '../services/cli-history-store'
import {
  listLuaScripts,
  removeLuaScript,
  removeLuaScripts,
  saveLuaScript,
} from '../services/lua-script-store'
import { loadSettings, saveSettings, pruneConnectionExpandedPaths } from '../services/settings-store'
import { applyUpdateProxy, detectLocalProxy } from '../services/proxy-service'
import { configInfo } from '../services/config-path'
import { CLOSE_CONFIRM, CLOSE_HANDLED, closeSignal } from '../services/close-signal'
import { openUpdatePage } from '../services/update-service'
import { runUpdateCheck } from '../services/update-checker'
import { cancelScheduledAutoCheck, getAutoCheckResult, onAutoCheckResult, scheduleAutoUpdateCheck } from '../services/auto-check-service'
import {
  downloadAutoUpdate,
  getUpdateState,
  installAutoUpdate,
  onUpdateState,
} from '../services/auto-update'
import type {
  ApiResponse,
  AppSettings,
  ProxyDetectResult,
  CliResult,
  ConnectionExportOptions,
  ConnectionExportResult,
  ConnectionImportApplyOptions,
  ConnectionImportPreview,
  ConnectionImportResult,
  ConnectionState,
  DatabaseInfo,
  EnvInfo,
  ErrorReport,
  FavoriteEntry,
  KeyValue,
  KeyspaceConfig,
  LogEntry,
  LogFileInfo,
  LogQuery,
  MemoryAnalysis,
  MetricsSample,
  OperationResult,
  RedisConnectionConfig,
  UpdateCheckResult,
  UpdateDownloadState,
  RedisKeyItem,
  RedisValueType,
  ScanOptions,
  SearchAllOptions,
  BulkOpOptions,
  SearchAllResult,
  ContentSearchOptions,
  ContentSearchResult,
  SearchHistoryEntry,
  ScanResult,
  ServerInfo,
  SlowlogOverview,
  PubsubState,
  VersionInfo,
  ValuePageOptions,
  ValuePageResult,
  ValueReadOptions,
  ZsetLookupOptions,
  ZsetMemberLookupResult,
  ZsetRangeQueryOptions,
  ZsetRangeQueryResult,
  ValueBinaryOptions,
  ValueBinaryResult,
  SaveBytesOptions,
  SaveBytesResult,
  StreamGroup,
  StreamConsumer,
  StreamPendingSummary,
  StreamPendingPage,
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
} from '../../shared/types'

/**
 * Electron 43 起文件对话框默认固定为 Downloads，且系统不再记忆上次目录。
 * 这里自己记住上次成功导入的位置，维持升级前的体验（见 docs/electron-45-upgrade.md D7）。
 */
let lastImportDir: string | undefined

function ok<T>(data: T): ApiResponse<T> {
  return { ok: true, data }
}

function fail(error: unknown): ApiResponse<never> {
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: message,
    ...(error instanceof ReadonlyProtectedError ? { code: 'readonly-protected' as const } : {}),
  }
}

/**
 * 业务层返回 { ok:false } 视为失败，统一转成错误通道，
 * 避免渲染进程需要区分「传输成功」和「业务成功」两层 ok 字段。
 */
function unwrap<T>(value: T): T {
  const maybe = value as unknown as { ok?: boolean; message?: string }
  if (maybe && typeof maybe === 'object' && maybe.ok === false) {
    throw new Error(maybe.message || t('connectionActions.operationFailed'))
  }
  return value
}

/**
 * 需要写入手动操作日志的通道 → 日志中的操作名。
 *
 * 设计要点：日志只在 IPC 层落盘，意味着「用户显式触发的操作」才会被记录；
 * 主进程内部的自动任务（定时刷新、内部遍历等）不经过 IPC，天然不会进入日志。
 * 读取类通道（scan / value / info）同样不记录，避免浏览行为淹没关键操作。
 *
 * 操作名保持中文原文入库（不随界面语言变化）：渲染层据此做「变更 / 删除」
 * 分级与筛选，日志文件中也是稳定可 grep 的取值；显示时由 LogPanel 用
 * t(entry.action) 翻译。详情与结果在写入时按当时语言落盘 —— 它们是历史记录，
 * 不该在语言切换后集体改写。
 */
const LOG_ACTIONS: Record<string, string> = {
  [IPC.connectionConnect]: '建立连接',
  [IPC.connectionDisconnect]: '断开连接',
  [IPC.connectionSave]: '保存配置',
  [IPC.connectionRemove]: '删除配置',
  [IPC.redisSetValue]: '写入键',
  [IPC.redisCreateKey]: '新建键',
  [IPC.redisDelete]: '删除键',
  [IPC.redisSetTtl]: '设置 TTL',
  [IPC.redisRename]: '重命名键',
  [IPC.redisDelHashField]: '删除字段',
  [IPC.redisSetHashField]: '修改字段',
  [IPC.redisSetHashFieldTtl]: '修改字段 TTL',
  [IPC.redisSetListElement]: '修改元素',
  [IPC.redisDelListElement]: '删除元素',
  [IPC.redisInsertListElement]: '插入元素',
  [IPC.redisAppendListElement]: '追加元素',
  [IPC.redisSetSetMember]: '修改成员',
  [IPC.redisDelSetMember]: '删除成员',
  [IPC.redisAddSetMember]: '新增成员',
  [IPC.redisSetZsetMember]: '修改成员',
  [IPC.redisDelZsetMember]: '删除成员',
  [IPC.redisAddZsetMember]: '新增成员',
  [IPC.redisXaddEntry]: '追加消息',
  [IPC.redisStreamGroupCreate]: '新建消费组',
  [IPC.redisStreamGroupDestroy]: '销毁消费组',
  [IPC.redisStreamGroupSetId]: '重置消费组 ID',
  [IPC.redisStreamAck]: '确认消息',
  [IPC.redisStreamClaim]: '认领消息',
  [IPC.redisStreamDel]: '删除消息',
  [IPC.redisStreamTrim]: '裁剪流',
  [IPC.redisCli]: '命令',
  [IPC.redisEval]: '执行 Lua',
  /* Memcached：只记录写入类操作与清空，读操作不进日志（与 Redis 一致） */
  [IPC.memcachedSet]: '写入键',
  [IPC.memcachedRemove]: '删除键',
  [IPC.memcachedTouch]: '设置 TTL',
  [IPC.memcachedRename]: '重命名键',
  [IPC.memcachedFlush]: '清空数据',
}

function connectionLabel(id: string): string {
  const config = loadConnections().find((item) => item.id === id)
  return config ? config.name : id
}

/**
 * 按连接 id 反查引擎。
 * 日志要按引擎分列，而绝大多数通道只带 id 不带完整配置 ——
 * 查一次内存中的配置列表即可（loadConnections 有缓存，不额外读盘）。
 * 找不到时回退 redis：历史日志与历史连接都是 Redis。
 */
function engineOfId(id: string): CacheEngine {
  const config = loadConnections().find((item) => item.id === id)
  return config?.engine ?? 'redis'
}

/**
 * 从各通道的参数里提取「连接名 + 操作详情」。
 * 注意：必须在 handler 执行前调用 —— 删除连接后配置已不存在，就取不到名称了。
 */
function describe(
  channel: string,
  args: unknown[],
): { connectionName: string; detail: string; engine: CacheEngine } {
  const first = args[0]

  if (typeof first === 'string') {
    const connectionName = connectionLabel(first)
    const engine = engineOfId(first)
    switch (channel) {
      case IPC.redisCli:
        /* 凭据打码：AUTH / HELLO AUTH 的密码不进操作日志（见 shared/cli-redact） */
        return { connectionName, engine, detail: redactCliSecrets(String(args[1] ?? '')) }
      case IPC.redisEval: {
        const script = String(args[1] ?? '')
        const options = (args[2] ?? {}) as EvalOptions
        return {
          connectionName,
          engine,
          detail: `脚本 ${script.split('\n').length} 行 · KEYS ${options.keys?.length ?? 0}`,
        }
      }
      case IPC.memcachedSet:
        return {
          connectionName,
          engine,
          detail: `${args[1]}${args[3] && (args[3] as { exptime?: number }).exptime ? ` (expire ${(args[3] as { exptime: number }).exptime}s)` : ''}`,
        }
      case IPC.memcachedRemove:
        return { connectionName, engine, detail: String(args[1] ?? '') }
      case IPC.memcachedTouch:
        return {
          connectionName,
          engine,
          detail: `${args[1]} → ${(args[2] as number) < 0 ? t('bulkOpsPanel.notSet') : `${args[2]}s`}`,
        }
      case IPC.memcachedRename:
        return { connectionName, engine, detail: `${args[1]} → ${args[2]}` }
      case IPC.memcachedFlush:
        return { connectionName, engine, detail: 'flush_all' }
      case IPC.redisCreateKey:
        return { connectionName, engine, detail: `${args[1]} (${args[2]})` }
      case IPC.redisSetValue:
        return { connectionName, engine, detail: `${args[1]} (${args[2]})` }
      case IPC.redisDelete:
        return {
          connectionName,
          engine,
          detail: ((args[1] as string[]) ?? []).join(', ') + (args[2] != null ? ` (db${args[2]})` : ''),
        }
      case IPC.redisSetTtl:
        return {
          connectionName,
          engine,
          detail: `${args[1]} → ${args[2]}s` + (args[3] != null ? ` (db${args[3]})` : ''),
        }
      case IPC.redisRename:
        return {
          connectionName,
          engine,
          detail: `${args[1]} → ${args[2]}` + (args[3] != null ? ` (db${args[3]})` : ''),
        }
      case IPC.redisDelHashField:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]}` }
      case IPC.redisSetHashField:
        return {
          connectionName,
          engine,
          detail:
            args[4] && args[4] !== args[2]
              ? `${args[1]} · ${args[2]} → ${args[4]}`
              : `${args[1]} · ${args[2]}`,
        }
      case IPC.redisSetHashFieldTtl:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]} → ${args[3]}s` }
      case IPC.redisSetListElement:
        return {
          connectionName,
          engine,
          detail: t('ipc.keyItemIndex', { key: String(args[1]), index: (args[2] as number) + 1 }),
        }
      case IPC.redisDelListElement:
        return {
          connectionName,
          engine,
          detail: t('ipc.keyItemIndex', { key: String(args[1]), index: (args[2] as number) + 1 }),
        }
      case IPC.redisInsertListElement:
        return {
          connectionName,
          engine,
          detail:
            args[4] === 'before'
              ? t('ipc.keyBeforeItemIndex', { key: String(args[1]), index: (args[2] as number) + 1 })
              : t('ipc.keyAfterItemIndex', { key: String(args[1]), index: (args[2] as number) + 1 }),
        }
      case IPC.redisAppendListElement:
        return { connectionName, engine, detail: args[1] as string }
      case IPC.redisSetSetMember:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]} → ${args[3]}` }
      case IPC.redisDelSetMember:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]}` }
      case IPC.redisAddSetMember:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]}` }
      case IPC.redisSetZsetMember:
        return {
          connectionName,
          engine,
          detail:
            args[2] === args[3]
              ? `${args[1]} · ${args[2]} → score ${args[4]}`
              : `${args[1]} · ${args[2]} → ${args[3]}`,
        }
      case IPC.redisDelZsetMember:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]}` }
      case IPC.redisAddZsetMember:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]} (${args[3]})` }
      case IPC.redisXaddEntry:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]} = ${String(args[3]).slice(0, 40)}` }
      case IPC.redisStreamGroupCreate:
      case IPC.redisStreamGroupDestroy:
      case IPC.redisStreamGroupSetId:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]}` }
      case IPC.redisStreamAck:
      case IPC.redisStreamClaim:
      case IPC.redisStreamDel:
        return { connectionName, engine, detail: `${args[1]} · ${args[2]} · ${Array.isArray(args[3]) ? args[3].length : 0} 条` }
      case IPC.redisStreamTrim:
        return { connectionName, engine, detail: `${args[1]} · ${(args[2] as StreamTrimOptions)?.strategy ?? ''}` }
      default:
        return { connectionName, engine, detail: connectionName }
    }
  }

  if (first && typeof first === 'object') {
    const config = first as CacheConnectionConfig
    return {
      connectionName: config.name || config.host,
      engine: config.engine ?? 'redis',
      /* 详情按引擎给：Memcached 没有库，拼 /db 会写出不存在的信息 */
      detail:
        config.engine === 'memcached'
          ? `${config.host}:${config.port}`
          : `${config.host}:${config.port}/${(config as RedisConnectionConfig).db}`,
    }
  }

  return { connectionName: '-', engine: 'redis', detail: '' }
}

/**
 * 统一的 IPC 注册器：负责错误捕获、响应包裹与手动操作日志。
 * 参数为透传，具体类型由各 handler 内部收敛。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function handle<T>(channel: string, handler: (...args: any[]) => T | Promise<T>): void {
  ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
    const started = Date.now()
    const action = LOG_ACTIONS[channel]
    const meta = action ? describe(channel, args) : null

    let response: ApiResponse<T>
    try {
      const result = await withWriteGuard(channel, args, loadConnections, () => handler(...args))
      response = ok(unwrap(result))
    } catch (error) {
      console.error(`[ipc] ${channel} 执行失败:`, error)
      response = fail(error)
    }

    if (action && meta) {
      const data = response.ok ? (response.data as unknown as { message?: string }) : null
      appendLog({
        timestamp: Date.now(),
        engine: meta.engine,
        connectionId: typeof args[0] === 'string' ? (args[0] as string) : '',
        connectionName: meta.connectionName,
        action,
        detail: meta.detail || '-',
        ok: response.ok,
        result: response.ok ? (data?.message ?? t('ipc.succeeded')) : response.error,
        costMs: Date.now() - started,
      })
    }

    return response
  })
}

export function registerIpcHandlers(): void {
  /*
   * 批量任务的分片边界要查「当前最新保护状态」：注入读取函数而不是在服务层
   * 直接依赖连接配置存储（服务层保持可独立单测，不拉 electron）。
   */
  setReadonlyProtectionChecker((connId) =>
    isReadonlyLocked(loadConnections().find((item) => item.id === connId)),
  )

  // -------------------------------------------------------- 连接状态推送（主 → 渲染）
  /*
   * 被动断线 / 重连结果没有对应的 invoke 请求可挂，
   * 由 connectionManager 的生命周期监听触发，广播给所有窗口。
   * 用户主动操作（connect/disconnect）的返回值已携带状态，不走这条路。
   */
  connectionManager.onStatusChange((payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.connectionStatusChanged, payload)
    }
  })

  /*
   * Pub/Sub 消息推送：与连接状态推送同构 —— 订阅模式下消息
   * 没有对应的 invoke 请求可挂，只能由主进程主动广播。
   */
  connectionManager.onPubsubMessage((message) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.pubsubMessage, message)
    }
  })

  /*
   * 全库搜索进度推送：与 Pub/Sub 消息推送同构 ——
   * 主进程内的 SCAN 循环逐批发进度，渲染层据此实时显示「已找到 N 条」。
   */
  connectionManager.onSearchProgress((progress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.redisSearchProgress, progress)
    }
  })

  /* 内容全库搜索进度推送：节流进度 + 本轮新增命中，广播给所有窗口 */
  connectionManager.onContentSearchProgress((progress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.redisContentSearchProgress, progress)
    }
  })

  /* 键空间事件推送：与 Pub/Sub 同构，由独立的 keyspace 连接触发广播 */
  connectionManager.onKeyspaceEvent((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.keyspaceEvent, event)
    }
  })

  /* 批量操作进度推送：主进程分片节流后广播，渲染层据此更新进度条 */
  connectionManager.onBulkProgress((progress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.redisBulkProgress, progress)
    }
  })

  /* 更新下载进度 / 完成 / 失败：面板关掉也不丢状态，重开时先拉一次快照 */
  onUpdateState((update) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.updateStateChanged, update)
    }
  })

  /* 启动后台自动检查完成：主动推给渲染层；未挂载窗口时结果留在缓存里 */
  onAutoCheckResult((result) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.updateAutoChecked, result)
    }
  })

  // -------------------------------------------------------- 窗口控制
  /*
   * 不走通用 handle：窗口操作没有日志价值，
   * 且需要 event.sender 定位窗口（支持将来多窗口），与通用包装器签名不匹配。
   */
  ipcMain.handle(IPC.windowMinimize, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
    return ok(null)
  })
  ipcMain.handle(IPC.windowMaxToggle, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win?.isMaximized()) win.unmaximize()
    else win?.maximize()
    return ok(null)
  })
  ipcMain.handle(IPC.windowClose, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
    return ok(null)
  })
  /*
   * 自绘退出确认框点了「退出」。
   *
   * 这里用 on 而非 handle：退出是一个"动作"，不需要返回值。
   * 具体关闭逻辑由 main.ts 注册的监听器接管（它持有 quitConfirmed
   * 与窗口引用），本模块只负责把信号转过去，不重复维护状态。
   */
  ipcMain.on(IPC.appConfirmClose, () => {
    closeSignal.emit(CLOSE_CONFIRM)
  })
  /* 渲染层已弹出确认框：主进程取消兜底，等用户决定 */
  ipcMain.on(IPC.appCloseHandled, () => {
    closeSignal.emit(CLOSE_HANDLED)
  })
  ipcMain.handle(IPC.windowState, (event) =>
    ok({ maximized: BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false }),
  )

  // -------------------------------------------------------- 应用信息
  handle<string>(IPC.appVersion, () => app.getVersion())

  handle<EnvInfo>(IPC.appEnvInfo, () => ({
    appVersion: app.getVersion(),
    electron: process.versions.electron ?? '-',
    chrome: process.versions.chrome ?? '-',
    node: process.versions.node ?? '-',
    v8: process.versions.v8 ?? '-',
    platform: `${process.platform} ${process.arch}`,
    arch: process.arch,
    locale: app.getLocale(),
    inElectron: true,
  }))

  // -------------------------------------------------------- 设置
  handle<AppSettings>(IPC.settingsGet, () => loadSettings())

  handle<AppSettings>(IPC.settingsSave, async (patch) => {
    const saved = saveSettings((patch ?? {}) as Partial<AppSettings>)
    /* 代理设置变更即时应用到更新通道（updater 会话 + 兜底检查会话），无需重启 */
    if (patch && typeof patch === 'object' && 'proxy' in (patch as object)) {
      await applyUpdateProxy(saved.proxy)
    }
    /* 自动检查更新开关即时生效：关掉取消尚未触发的定时器，重新打开则补排一次 */
    if (patch && typeof patch === 'object' && 'autoCheckUpdates' in (patch as object)) {
      cancelScheduledAutoCheck()
      if (saved.autoCheckUpdates) scheduleAutoUpdateCheck()
    }
    /* 连接探活间隔即时生效：重排现有连接的心跳定时器，无需断开重连 */
    if (patch && typeof patch === 'object' && 'probeIntervalSec' in (patch as object)) {
      connectionManager.refreshProbeSettings()
    }
    return saved
  })

  /* 自动检测本地代理设置（系统注册表 / 环境变量 / 会话解析），供设置面板填充 */
  handle<ProxyDetectResult>(IPC.proxyDetect, () => detectLocalProxy())

  // 配置文件位置（便携模式可能回退到 userData，界面需要如实告知）
  handle<{ dir: string; portable: boolean; reason: string | null }>(IPC.settingsConfigInfo, () =>
    configInfo(),
  )

  // -------------------------------------------------------- 键搜索历史
  // 四个通道统一返回该桶（connId@db）最新列表，前端免二次 get。
  handle<SearchHistoryEntry[]>(IPC.searchHistoryGet, (connId, db) =>
    getSearchHistory(String(connId), Number(db)),
  )

  handle<SearchHistoryEntry[]>(IPC.searchHistoryRecord, (connId, db, term) =>
    recordSearchHistory(String(connId), Number(db), String(term ?? '')),
  )

  handle<SearchHistoryEntry[]>(IPC.searchHistoryRemove, (connId, db, term) =>
    removeSearchHistory(String(connId), Number(db), String(term ?? '')),
  )

  handle<SearchHistoryEntry[]>(IPC.searchHistoryClear, (connId, db) =>
    clearSearchHistory(String(connId), Number(db)),
  )

  // -------------------------------------------------------- 键收藏
  handle<FavoriteEntry[]>(IPC.favoritesList, (connId) => getFavorites(String(connId)))

  handle<FavoriteEntry[]>(IPC.favoritesToggle, (connId, db, key) =>
    toggleFavorite(String(connId), Number(db), String(key ?? '')),
  )

  handle<FavoriteEntry[]>(IPC.favoritesRemove, (connId, db, key) =>
    removeFavorite(String(connId), Number(db), String(key ?? '')),
  )

  handle<FavoriteEntry[]>(IPC.favoritesClear, (connId) => clearFavorites(String(connId)))

  // -------------------------------------------------------- CLI 历史
  handle<string[]>(IPC.cliHistoryGet, (connId) => getCliHistory(String(connId)))

  handle<string[]>(IPC.cliHistoryRecord, (connId, command) =>
    recordCliHistory(String(connId), String(command ?? '')),
  )

  handle<string[]>(IPC.cliHistoryClear, (connId) => clearCliHistory(String(connId)))

  // -------------------------------------------------------- 操作日志
  handle<LogFileInfo[]>(IPC.logDates, () => listLogFiles())

  handle<LogEntry[]>(IPC.logRead, (query) => readLogs((query ?? {}) as LogQuery))

  handle<string>(IPC.logDir, () => logDir())

  handle<OperationResult>(IPC.logOpenDir, async () => {
    await openLogDir()
    return { ok: true, message: t('common.openedLogDirectory') }
  })

  // -------------------------------------------------------- 检查更新
  /*
   * 打包版优先走 electron-updater（能下载、能增量、能安装）；
   * 开发态或更新源不可达时回退到 GitHub tags 检查，保证"有没有新版"
   * 这个问题总有一个答案，而不是只剩一条网络错误。
   */
  handle<UpdateCheckResult>(IPC.updateCheck, () => runUpdateCheck())

  handle<UpdateCheckResult | null>(IPC.updateAutoResult, () => getAutoCheckResult())

  handle<UpdateDownloadState>(IPC.updateState, () => getUpdateState())

  handle<UpdateDownloadState>(IPC.updateDownload, (version) =>
    downloadAutoUpdate(String(version ?? '')),
  )

  handle<OperationResult>(IPC.updateInstall, (version, restart) => installAutoUpdate(String(version ?? ''), restart !== false))

  handle<OperationResult>(IPC.updateOpenPage, async (url) => openUpdatePage(String(url ?? '')))

  // -------------------------------------------------------- 错误落盘
  // 渲染层错误边界的 fire-and-forget 通道：写入失败也不 reject ——
  // 落盘路径自身的异常绝不能再触发一次「错误 → 落盘 → 出错」的递归。
  handle<OperationResult>(IPC.logRendererError, (report) => {
    try {
      appendErrorLog((report ?? {}) as ErrorReport)
      return { ok: true, message: t('ipc.recorded') }
    } catch {
      return { ok: false, message: t('ipc.failedWriteErrorLog') }
    }
  })

  // -------------------------------------------------------- 文件导出
  handle<{ saved: boolean; path?: string }>(IPC.fileSaveText, async (options) => {
    const payload = (options ?? {}) as {
      suggestedName?: string
      content?: string
      filters?: { name: string; extensions: string[] }[]
    }
    const customFilters = Array.isArray(payload.filters)
      ? payload.filters.filter(
          (item) =>
            item &&
            typeof item.name === 'string' &&
            Array.isArray(item.extensions) &&
            item.extensions.every((ext) => typeof ext === 'string' && ext.length > 0),
        )
      : []
    const result = await dialog.showSaveDialog({
      title: t('ipc.exportContent'),
      defaultPath: payload.suggestedName || 'value.txt',
      filters: customFilters.length
        ? customFilters
        : [
            { name: t('ipc.textFile'), extensions: ['txt', 'log'] },
            { name: 'JSON', extensions: ['json'] },
            { name: t('ipc.allFiles'), extensions: ['*'] },
          ],
    })

    if (result.canceled || !result.filePath) return { saved: false }
    fs.writeFileSync(result.filePath, payload.content ?? '', 'utf-8')
    return { saved: true, path: result.filePath }
  })

  handle<SaveBytesResult>(IPC.fileSaveBytes, async (options) => {
    const payload = (options ?? {}) as SaveBytesOptions
    const result = await dialog.showSaveDialog({
      title: t('ipc.exportContent'),
      defaultPath: payload.suggestedName || 'value.bin',
      filters: [
        { name: t('ipc.allFiles'), extensions: ['*'] },
      ],
    })

    if (result.canceled || !result.filePath) return { saved: false }
    fs.writeFileSync(result.filePath, Buffer.from(payload.base64 ?? '', 'base64'))
    return { saved: true, path: result.filePath }
  })

  // -------------------------------------------------------- 连接管理
  handle<CacheConnectionConfig[]>(IPC.connectionList, () => loadConnections())

  handle<CacheConnectionConfig[]>(IPC.connectionSave, (config) => {
    const incoming = config as CacheConnectionConfig
    const list = loadConnections()
    const index = list.findIndex((item) => item.id === incoming.id)
    const target = { ...incoming } as CacheConnectionConfig
    /* 环境与保护字段按类型收敛，避免渲染层传入非法值落盘 */
    if (target.environment !== undefined && !isConnectionEnvironment(target.environment)) {
      delete target.environment
    }
    if (target.readOnlyProtected !== undefined && typeof target.readOnlyProtected !== 'boolean') {
      delete target.readOnlyProtected
    }
    /*
     * 已有连接处于只读保护时，若保存载荷没带该字段（旧客户端/不完整 payload），
     * 保守保留保护；只有显式 false 才视为用户在连接设置中主动解除。
     */
    if (index >= 0 && list[index]!.readOnlyProtected === true && target.readOnlyProtected === undefined) {
      target.readOnlyProtected = true
    }
    if (index >= 0) list[index] = target
    else list.push(target)
    saveConnections(list)
    return list
  })

  handle<CacheConnectionConfig[]>(IPC.connectionRemove, (id) => {
    const list = loadConnections()
    const removedConn = list.find((item) => item.id === (id as string))
    const next = list.filter((item) => item.id !== (id as string))
    saveConnections(next)
    /*
     * 同步清理该连接的搜索历史（所有 db 的桶）：
     * 连接都没了，历史补全只会指向永远连不回去的键名，
     * 留着既无意义也让 search-history.json 无限膨胀。
     */
    const pruned = pruneConnectionSearchHistory(String(id))
    /* 收藏与 CLI 历史同样按连接分桶，连接删除后一并清理 */
    pruneConnectionFavorites(String(id))
    pruneConnectionCliHistory(String(id))
    /* 树展开快照（expandedPaths）按 connId@db 分桶，同样随连接清理 */
    pruneConnectionExpandedPaths(String(id))
    if (pruned > 0) {
      void appendLog({
        timestamp: Date.now(),
        engine: removedConn?.engine ?? 'redis',
        connectionId: String(id),
        connectionName: removedConn?.name ?? '-',
        action: t('ipc.deleteConfig'),
        detail: t('ipc.alsoClearsCountSearchHistory', { count: pruned }),
        ok: true,
        result: 'ok',
      })
    }
    return next
  })

  /*
   * 置顶：在磁盘条目上原位改一个字段，不经过渲染端重组全量对象。
   * load 出来的条目保持原样回存 —— password 密文原封不动，
   * credentialError 的连接（密码已解不开）也能安全置顶。
   * 取消置顶时写回 undefined，JSON 序列化时该键自然消失，磁盘不留 pinned: false。
   */
  handle<CacheConnectionConfig[]>(IPC.connectionSetPinned, (id, pinned) => {
    const list = loadConnections()
    const target = list.find((item) => item.id === (id as string))
    if (target) target.pinned = (pinned as boolean) || undefined
    saveConnections(list)
    return list
  })

  /*
   * 拖拽排序：磁盘数组顺序即列表排序。
   * 渲染端传全量 id（按新显示顺序），这里原位对象直接重排后落盘 ——
   * 不重构条目，password 密文等原封不动。
   * 不在 ids 里的条目（保存瞬间并发新增）保持原相对顺序追加在末尾，不丢弃。
   */
  handle<CacheConnectionConfig[]>(IPC.connectionReorder, (ids) => {
    const list = loadConnections()
    const order = new Set(ids as string[])
    const byId = new Map(list.map((item) => [item.id, item]))
    const next: CacheConnectionConfig[] = []
    for (const id of order) {
      const item = byId.get(id)
      if (item) next.push(item)
    }
    for (const item of list) if (!order.has(item.id)) next.push(item)
    saveConnections(next)
    return next
  })

  /*
   * 连接导入导出。
   *
   * 文件路径一律由主进程的对话框提供，渲染层只传选项 / 令牌 ——
   * 不接受任意路径，避免渲染层被注入后读写用户磁盘上的其他文件。
   */
  handle<ConnectionExportResult>(IPC.connectionExport, async (options) => {
    const list = loadConnections()
    if (!list.length) throw new Error(t('connectionTransfer.noConnectionsToExport'))

    const typed = (options ?? {}) as ConnectionExportOptions
    const { file, missingCredentials } = buildExportPayload(
      list,
      { includeCredentials: typed.includeCredentials === true },
      app.getVersion(),
    )

    const now = new Date()
    const pad = (value: number): string => String(value).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
    const result = await dialog.showSaveDialog({
      title: t('connectionTransfer.exportDialogTitle'),
      defaultPath: `keyper-connections-${stamp}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) {
      return { saved: false, exported: 0, missingCredentials: 0 }
    }

    writeTransferFile(result.filePath, file)
    return {
      saved: true,
      path: result.filePath,
      exported: file.connections.length,
      missingCredentials,
    }
  })

  handle<ConnectionImportPreview | null>(IPC.connectionImportPick, async () => {
    const picked = await dialog.showOpenDialog({
      title: t('connectionTransfer.importDialogTitle'),
      defaultPath: lastImportDir ?? app.getPath('downloads'),
      properties: ['openFile'],
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: t('ipc.allFiles'), extensions: ['*'] },
      ],
    })
    const filePath = picked.filePaths[0]
    if (picked.canceled || !filePath) return null
    lastImportDir = path.dirname(filePath)

    const parsed = parseTransferText(readTransferFile(filePath))
    const existing = loadConnections()
    const items = buildPreviewItems(parsed.configs, {
      existing,
      isConnected: (id) => connectionManager.isConnected(id) || memcachedManager.owns(id),
    })
    const token = stashImport(parsed, path.basename(filePath))

    return {
      token,
      fileName: path.basename(filePath),
      formatVersion: parsed.formatVersion,
      ...(parsed.exportedAt ? { exportedAt: parsed.exportedAt } : {}),
      ...(parsed.appVersion ? { appVersion: parsed.appVersion } : {}),
      includesCredentials: parsed.includesCredentials,
      total: parsed.total,
      valid: parsed.configs.length,
      items,
      issues: parsed.issues,
    }
  })

  handle<ConnectionImportResult>(IPC.connectionImportApply, (token, options) => {
    const tokenValue = String(token ?? '')
    const pending = peekImport(tokenValue)
    const list = loadConnections()
    const connectedIds = new Set(
      list
        .filter((item) => connectionManager.isConnected(item.id) || memcachedManager.owns(item.id))
        .map((item) => item.id),
    )
    const typed = (options ?? {}) as ConnectionImportApplyOptions
    const { next, summary, skippedConnected } = mergeImported(list, pending.parsed.configs, {
      overwrite: typed.overwrite === true,
      connectedIds,
    })
    saveConnections(next)
    dropImport(tokenValue)
    return { connections: next, summary, skippedConnected }
  })

  handle<OperationResult>(IPC.connectionImportCancel, (token) => {
    dropImport(String(token ?? ''))
    return { ok: true }
  })

  /**
   * URI 批量导入：渲染层已完成语法解析，这里复验一遍再落盘。
   * 复用传输文件的解析器，避免两套校验规则随迭代漂移。
   */
  handle<ConnectionImportResult>(IPC.connectionSaveMany, (configs) => {
    if (!Array.isArray(configs) || !configs.length) {
      throw new Error(t('connectionTransfer.noConnections'))
    }
    if (configs.length > MAX_TRANSFER_CONNECTIONS) {
      throw new Error(
        t('connectionTransfer.tooManyConnections', {
          max: MAX_TRANSFER_CONNECTIONS,
          count: configs.length,
        }),
      )
    }

    const parsed = validateConnectionEntries(configs)
    if (parsed.issues.length) throw new Error(parsed.issues[0]!.message)
    if (!parsed.configs.length) throw new Error(t('connectionTransfer.noConnections'))

    const list = loadConnections()
    const { next, summary, skippedConnected } = mergeImported(list, parsed.configs, {
      overwrite: false,
      connectedIds: new Set(),
    })
    saveConnections(next)
    return { connections: next, summary, skippedConnected }
  })

  /*
   * 连接相关通道按引擎路由。
   *
   * 这一层是**唯一**知道"两种引擎各自在哪"的地方；
   * 上层的 UI 与下层的管理器互不相识，因此新增引擎时
   * 只需在 registry 里注册，不用改任何调用点。
   */
  registerEngine('redis', {
    connect: (config) => connectionManager.connect(config as RedisConnectionConfig),
    test: (config) => connectionManager.test(config as RedisConnectionConfig),
    disconnect: (id) => connectionManager.disconnect(id as string),
  })
  registerEngine('memcached', {
    connect: (config) => memcachedManager.connect(config as MemcachedConnectionConfig),
    test: (config) => memcachedManager.test(config as MemcachedConnectionConfig),
    disconnect: (id) => memcachedManager.disconnect(id as string),
  })

  handle<OperationResult>(IPC.connectionTest, (config) => {
    const typed = config as CacheConnectionConfig
    return getEngine<ConnectionState, OperationResult>(typed.engine).test(typed)
  })

  handle<ConnectionState>(IPC.connectionConnect, (config) => {
    const typed = config as CacheConnectionConfig
    return getEngine<ConnectionState, OperationResult>(typed.engine).connect(typed)
  })

  handle<OperationResult>(IPC.connectionDisconnect, (id) => {
    /*
     * 断开时按"这条连接实际属于哪个管理器"分发：
     * 只看 id 无法判断引擎（配置文件可能已被删除），
     * 因此先问两个管理器谁持有它；都不持有就视为已断开。
     */
    if (memcachedManager.owns(id as string)) return memcachedManager.disconnect(id as string)
    return connectionManager.disconnect(id as string)
  })

  handle<boolean>(IPC.connectionStatus, (id) =>
    /* 双引擎：Memcached 连接由独立管理器持有，只查 Redis 会恒 false */
    connectionManager.isConnected(id as string) || memcachedManager.owns(id as string),
  )

  // -------------------------------------------------------- 数据浏览
  handle<ServerInfo>(IPC.redisInfo, (id) => connectionManager.serverInfo(id as string))

  handle<VersionInfo>(IPC.redisVersionInfo, (id) => connectionManager.versionInfo(id as string))

  handle<SlowlogOverview>(IPC.redisSlowlog, (id, count) =>
    connectionManager.slowlog(id as string, count as number | undefined),
  )

  handle<void>(IPC.redisSlowlogReset, (id) => connectionManager.slowlogReset(id as string))

  handle<MemoryAnalysis>(IPC.redisMemoryAnalysis, (id, depth) =>
    connectionManager.memoryAnalysis(id as string, depth as number | undefined),
  )

  // -------------------------------------------------------- 监控采样 / 键空间通知
  handle<MetricsSample>(IPC.redisMetrics, (id) => connectionManager.metrics(id as string))

  handle<KeyspaceConfig>(IPC.redisKeyspaceConfig, (id) =>
    connectionManager.keyspaceConfig(id as string),
  )

  handle<OperationResult>(IPC.redisKeyspaceSetConfig, (id, events) =>
    connectionManager.setKeyspaceConfig(id as string, events as string),
  )

  handle<PubsubState>(IPC.keyspaceSubscribe, (id, patterns) =>
    connectionManager.keyspaceSubscribe(id as string, (patterns ?? []) as string[]),
  )

  handle<PubsubState>(IPC.keyspaceUnsubscribe, (id, patterns) =>
    connectionManager.keyspaceUnsubscribe(id as string, (patterns ?? []) as string[]),
  )

  handle<OperationResult>(IPC.keyspaceStop, (id) => {
    connectionManager.keyspaceStop(id as string)
    return { ok: true }
  })

  // -------------------------------------------------------- Pub/Sub
  handle<PubsubState>(IPC.pubsubSubscribe, (id, targets, pattern) =>
    connectionManager.pubsubSubscribe(id as string, (targets ?? []) as string[], pattern as boolean | undefined),
  )

  handle<PubsubState>(IPC.pubsubUnsubscribe, (id, targets, pattern) =>
    connectionManager.pubsubUnsubscribe(id as string, (targets ?? []) as string[], pattern as boolean | undefined),
  )

  handle<number>(IPC.pubsubPublish, (id, channel, message) =>
    connectionManager.pubsubPublish(id as string, channel as string, message as string),
  )

  handle<OperationResult>(IPC.pubsubStop, (id) => {
    connectionManager.pubsubStop(id as string)
    return { ok: true }
  })

  handle<DatabaseInfo[]>(IPC.redisDatabases, (id) => connectionManager.databases(id as string))

  handle<ScanResult>(IPC.redisScan, (id, options) =>
    connectionManager.scan(id as string, (options ?? {}) as ScanOptions),
  )

  handle<RedisKeyItem | null>(IPC.redisLookupKey, (id, key, db) =>
    connectionManager.lookupKey(id as string, key as string, db as number | undefined),
  )

  handle<SearchAllResult>(IPC.redisSearchAll, (id, options) =>
    connectionManager.searchAll(id as string, (options ?? {}) as SearchAllOptions),
  )

  handle<OperationResult>(IPC.redisSearchCancel, (id) =>
    connectionManager.cancelSearch(id as string),
  )

  handle<ContentSearchResult>(IPC.redisContentSearch, (id, options) =>
    connectionManager.contentSearch(id as string, (options ?? {}) as ContentSearchOptions),
  )

  handle<OperationResult>(IPC.redisContentSearchCancel, (id) =>
    connectionManager.cancelContentSearch(id as string),
  )

  /*
   * 批量操作：不走通用 handle 的逐调用日志 —— 一次任务可能涉及上千键，
   * 这里只记一条汇总（动作 / 总数 / 成功 / 失败 / 耗时），
   * 逐键明细保留在渲染层任务面板里。
   */
  ipcMain.handle(IPC.redisBulk, async (_event, id: unknown, options: unknown) => {
    const started = Date.now()
    const opts = (options ?? {}) as BulkOpOptions
    const connId = String(id ?? '')
    try {
      const result = await withWriteGuard(
        IPC.redisBulk,
        [connId, opts],
        loadConnections,
        () => connectionManager.bulk(connId, opts),
      )
      const config = loadConnections().find((item) => item.id === connId)
      const unknownCount = result.unknown?.length ?? 0
      const notExecutedCount = result.notExecuted?.length ?? 0
      appendLog({
        timestamp: Date.now(),
        engine: 'redis',
        connectionId: connId,
        connectionName: config?.name ?? '-',
        action:
          opts.action === 'delete' ? '批量删除' : opts.action === 'ttl' ? '批量设置 TTL' : '批量重命名',
        detail:
          t('ipc.bulkSummary', {
            total: opts.keys?.length ?? 0,
            ok: result.succeeded.length,
            fail: result.failed.length,
          }) +
          (unknownCount || notExecutedCount
            ? ` · ${t('bulkOpsPanel.unknown')} ${unknownCount} · ${t('bulkOpsPanel.notExecuted')} ${notExecutedCount}`
            : ''),
        ok:
          result.failed.length === 0 &&
          unknownCount === 0 &&
          !result.stoppedByReadonly,
        result: result.stoppedByReadonly
          ? t('bulkOpsPanel.stoppedByReadonly')
          : result.cancelled
            ? t('ipc.cancelled')
            : unknownCount
              ? t('bulkOpsPanel.unknown')
              : t('ipc.succeeded'),
        costMs: Date.now() - started,
      })
      return ok(result)
    } catch (error) {
      console.error(`[ipc] ${IPC.redisBulk} 执行失败:`, error)
      return fail(error)
    }
  })

  handle<OperationResult>(IPC.redisBulkCancel, (id) => connectionManager.bulkCancel(id as string))

  handle<RefreshKeysResult>(IPC.redisRefreshKeys, (id, options) =>
    connectionManager.refreshKeys(id as string, (options ?? {}) as RefreshKeysOptions),
  )

  handle<KeyValue>(IPC.redisValue, async (id, key, options, db) => {
    /*
     * 取值耗时日志（KEYPER_DEBUG=1 时打印）。
     * 只在这一条通道上加：它是"点键 → 看到值"的必经路径，
     * 也是经 SSH 隧道时用户最能感知的一段。日志给出的是
     * 主进程侧的真实耗时，可与渲染层计时对照，区分
     * "网络/Redis 慢" 与 "界面渲染慢"。
     */
    const t0 = Date.now()
    const result = await connectionManager.getValue(
      id as string,
      key as string,
      (options ?? {}) as ValueReadOptions,
      db as number | undefined,
    )
    if (process.env.KEYPER_DEBUG || process.env.REDISDOCTER_DEBUG) {
      console.log(
        `[ipc] getValue ${key} 用时 ${Date.now() - t0}ms（type=${result.type}, 已加载 ${
          Array.isArray(result.value) ? `${result.value.length}/${result.length ?? '-'}` : result.length ?? '-'
        }）`,
      )
    }
    return result
  })

  handle<ValuePageResult>(IPC.redisValuePage, (id, key, options) =>
    connectionManager.valuePage(
      id as string,
      key as string,
      (options ?? {}) as ValuePageOptions,
    ),
  )

  handle<ValueBinaryResult>(IPC.redisValueBinary, (id, key, options) =>
    connectionManager.valueBinary(
      id as string,
      key as string,
      (options ?? {}) as ValueBinaryOptions,
    ),
  )

  handle<OperationResult>(IPC.redisSetValue, (id, key, type, payload, ttl, isNew, expected, db) => {
    // 新建走独立 createKey；不允许缺少原值的旧编辑器整键覆盖。
    if (isNew || type !== 'string' || typeof expected !== 'string' || typeof payload !== 'string') {
      return { ok: false, message: t('safeEdit.changed') }
    }
    return connectionManager.setValue(id as string, key as string, type, payload, ttl as number | undefined, false, expected, db as number | undefined)
  })

  handle<OperationResult>(IPC.redisDelete, (id, keys, db) =>
    connectionManager.deleteKeys(id as string, keys as string[], db as number | undefined),
  )

  handle<OperationResult>(IPC.redisSetTtl, (id, key, seconds, db) =>
    connectionManager.setTtl(id as string, key as string, seconds as number, db as number | undefined),
  )

  handle<OperationResult>(IPC.redisRename, (id, key, newKey, db) =>
    connectionManager.renameKey(id as string, key as string, newKey as string, db as number | undefined),
  )

  handle<OperationResult>(IPC.redisDelHashField, (id, key, field) =>
    connectionManager.deleteHashField(id as string, key as string, field as string),
  )

  handle<OperationResult>(IPC.redisSetHashField, (id, key, field, value, nextField, expected) =>
    connectionManager.setHashField(
      id as string,
      key as string,
      field as string,
      value as string,
      nextField as string | undefined,
      expected as string | null | undefined,
    ),
  )

  handle<Record<string, number> | null>(IPC.redisHashFieldTtls, (id, key, fields) =>
    connectionManager.hashFieldTtls(id as string, key as string, (fields ?? []) as string[]),
  )

  handle<OperationResult>(IPC.redisSetHashFieldTtl, (id, key, field, seconds) =>
    connectionManager.setHashFieldTtl(id as string, key as string, field as string, seconds as number),
  )

  handle<OperationResult>(IPC.redisSetListElement, (id, key, index, value, expected) =>
    connectionManager.setListElement(id as string, key as string, index as number, value as string, expected as string | undefined),
  )

  handle<OperationResult>(IPC.redisDelListElement, (id, key, index, expected) =>
    connectionManager.deleteListElement(id as string, key as string, index as number, expected as string),
  )

  handle<OperationResult>(IPC.redisAppendListElement, (id, key, value) =>
    connectionManager.appendListElement(id as string, key as string, value as string),
  )

  handle<OperationResult>(IPC.redisSetSetMember, (id, key, member, next) =>
    connectionManager.setSetMember(id as string, key as string, member as string, next as string),
  )

  handle<OperationResult>(IPC.redisDelSetMember, (id, key, member) =>
    connectionManager.deleteSetMember(id as string, key as string, member as string),
  )

  handle<OperationResult>(IPC.redisAddSetMember, (id, key, member) =>
    connectionManager.addSetMember(id as string, key as string, member as string),
  )

  handle<OperationResult>(IPC.redisSetZsetMember, (id, key, member, nextMember, nextScore, expected) =>
    connectionManager.setZsetMember(
      id as string,
      key as string,
      member as string,
      nextMember as string,
      nextScore as string,
      expected as string | undefined,
    ),
  )

  handle<OperationResult>(IPC.redisDelZsetMember, (id, key, member) =>
    connectionManager.deleteZsetMember(id as string, key as string, member as string),
  )

  handle<OperationResult>(IPC.redisAddZsetMember, (id, key, member, score) =>
    connectionManager.addZsetMember(id as string, key as string, member as string, score as string),
  )

  handle<ZsetMemberLookupResult>(IPC.redisZsetLookup, (id, key, member, options) =>
    connectionManager.zsetLookup(
      id as string,
      key as string,
      member as string,
      (options ?? {}) as ZsetLookupOptions,
    ),
  )

  handle<ZsetRangeQueryResult>(IPC.redisZsetRange, (id, key, options) =>
    connectionManager.zsetRange(
      id as string,
      key as string,
      (options ?? {}) as ZsetRangeQueryOptions,
    ),
  )

  handle<OperationResult>(IPC.redisXaddEntry, (id, key, fields) =>
    connectionManager.xaddEntry(
      id as string,
      key as string,
      (fields ?? []) as Array<[string, string]>,
    ),
  )

  handle<StreamGroup[]>(IPC.redisStreamGroups, (id, key) =>
    connectionManager.streamGroups(id as string, key as string),
  )
  handle<StreamConsumer[]>(IPC.redisStreamConsumers, (id, key, group) =>
    connectionManager.streamConsumers(id as string, key as string, group as string),
  )
  handle<StreamPendingSummary>(IPC.redisStreamPendingSummary, (id, key, group) =>
    connectionManager.streamPendingSummary(id as string, key as string, group as string),
  )
  handle<StreamPendingPage>(IPC.redisStreamPending, (id, key, group, options) =>
    connectionManager.streamPending(
      id as string,
      key as string,
      group as string,
      (options ?? {}) as StreamPendingOptions,
    ),
  )
  handle<OperationResult>(IPC.redisStreamGroupCreate, (id, key, group, startId, mkstream) =>
    connectionManager.streamGroupCreate(
      id as string,
      key as string,
      group as string,
      startId as string,
      Boolean(mkstream),
    ),
  )
  handle<OperationResult>(IPC.redisStreamGroupDestroy, (id, key, group) =>
    connectionManager.streamGroupDestroy(id as string, key as string, group as string),
  )
  handle<OperationResult>(IPC.redisStreamGroupSetId, (id, key, group, startId) =>
    connectionManager.streamGroupSetId(
      id as string,
      key as string,
      group as string,
      startId as string,
    ),
  )
  handle<StreamMutationResult>(IPC.redisStreamAck, (id, key, group, ids) =>
    connectionManager.streamAck(id as string, key as string, group as string, ids as string[]),
  )
  handle<StreamMutationResult>(IPC.redisStreamClaim, (id, key, group, consumer, minIdleMs, ids) =>
    connectionManager.streamClaim(
      id as string,
      key as string,
      group as string,
      consumer as string,
      Number(minIdleMs) || 0,
      ids as string[],
    ),
  )
  handle<StreamMutationResult>(IPC.redisStreamDel, (id, key, ids) =>
    connectionManager.streamDel(id as string, key as string, ids as string[]),
  )
  handle<StreamMutationResult>(IPC.redisStreamTrim, (id, key, options) =>
    connectionManager.streamTrim(
      id as string,
      key as string,
      (options ?? {}) as StreamTrimOptions,
    ),
  )

  handle<OperationResult>(IPC.redisInsertListElement, (id, key, index, value, position, expected) =>
    connectionManager.insertListElement(
      id as string,
      key as string,
      index as number,
      value as string,
      position as 'before' | 'after',
      expected as string,
    ),
  )

  handle<OperationResult>(IPC.redisCreateKey, (id, key, type, payload, ttl) =>
    connectionManager.createKey(
      id as string,
      key as string,
      type as RedisValueType,
      (payload ?? '') as string | string[] | Record<string, string>,
      ttl as number | undefined,
    ),
  )

  handle<CliResult>(IPC.redisCli, (id, command) => {
    const target = loadConnections().find((item) => item.id === (id as string))
    assertCliAllowed(target, command as string)
    return connectionManager.command(id as string, command as string)
  })

  handle<CliResult>(IPC.redisEval, (id, script, options) =>
    connectionManager.evalScript(
      id as string,
      script as string,
      (options ?? { keys: [], args: [], readOnly: false }) as EvalOptions,
    ),
  )

  handle<OperationResult>(IPC.redisScriptKill, (id) =>
    connectionManager.scriptKill(id as string),
  )

  handle<LuaScript[]>(IPC.luaScriptsList, () => listLuaScripts())
  handle<LuaScript[]>(IPC.luaScriptsSave, (request) =>
    saveLuaScript((request ?? {}) as LuaSaveRequest),
  )
  handle<LuaScript[]>(IPC.luaScriptsRemove, (id) => removeLuaScript(String(id)))
  handle<LuaScript[]>(IPC.luaScriptsRemoveMany, (ids) =>
    removeLuaScripts(Array.isArray(ids) ? ids.map((id) => String(id)) : []),
  )

  /* -------------------------------------------------------- Memcached 专属通道 */

  handle<MemcachedOverview>(IPC.memcachedOverview, (id) =>
    memcachedManager.overview(id as string),
  )
  handle<MemcachedSlab[]>(IPC.memcachedSlabs, (id) => memcachedManager.slabs(id as string))
  handle<MemcachedKeyList>(IPC.memcachedKeys, (id, options) =>
    memcachedManager.keys(
      id as string,
      (options ?? {}) as { offset?: number; limit?: number; refresh?: boolean },
    ),
  )
  handle<MemcachedValue>(IPC.memcachedGet, (id, key) =>
    memcachedManager.get(id as string, key as string),
  )
  handle<ValueBinaryResult>(IPC.memcachedGetBinary, (id, key, options) =>
    memcachedManager.getBinary(
      id as string,
      key as string,
      (options ?? {}) as ValueBinaryOptions,
    ),
  )
  handle<OperationResult>(IPC.memcachedSet, (id, key, value, options) =>
    memcachedManager.set(
      id as string,
      key as string,
      value as string,
      (options ?? {}) as {
        exptime?: number
        mode?: 'set' | 'add' | 'replace'
        expectedCas?: string
        allowPermanent?: boolean
        flags?: number
        ttlSeconds?: number
      },
    ),
  )
  handle<OperationResult>(IPC.memcachedRemove, (id, key) =>
    memcachedManager.remove(id as string, key as string),
  )
  handle<OperationResult>(IPC.memcachedTouch, (id, key, seconds) =>
    memcachedManager.touch(id as string, key as string, seconds as number),
  )
  handle<OperationResult>(IPC.memcachedRename, (id, key, newKey) =>
    memcachedManager.rename(id as string, key as string, newKey as string),
  )
  handle<OperationResult>(IPC.memcachedFlush, (id) => memcachedManager.flush(id as string))

  /* -------------------------------------------------------- 同引擎只读对比（R06） */
  handle<CompareSnapshot>(IPC.compareRead, (target) =>
    readCompareSnapshot((target ?? {}) as CompareReadTarget, {
      findConnection: (id) => loadConnections().find((item) => item.id === id),
      redisGetValue: (id, key, options, db) => connectionManager.getValue(id, key, options, db),
      memcachedGet: (id, key) => memcachedManager.get(id, key),
    }),
  )
}
