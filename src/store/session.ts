import { storeBatch } from './reactiveStore'
import { blocksKeyChange, confirmDiscard, reviewConflict } from './valueDrafts'
import { remainingTtl } from '@/utils/format'
import type { OpenTab } from './tabOrder'
import { api } from '@/api'
import { t } from '@/i18n'
import { settings } from '@/services/settings'
import { defineStore, type AppStore } from '@/store'
import { renamedKey } from '@/utils/renamedKey'
import { isReadonlyCliCommand } from '@/utils/cliReadonly'
import { redactCliSecrets } from '@shared/cli-redact'
import { isReadonlyLocked } from '@shared/connection-policy'
import { VALUE_PAGE_SIZE } from '@shared/limits'
import {
  checkFullExportable,
  countValueRecords,
  evaluateWholeValue,
  toWholeReadResult,
  type WholeReadResult,
} from '@/utils/valueTransfer'
import { signalActivity } from '@/utils/log'
import { emitMcKeysChanged } from '@/utils/memcachedEvents'
import type {
  ConnectionStatus,
  DatabaseInfo,
  FavoriteEntry,
  MemcachedConnectionConfig,
  MemcachedKeyItem,
  RedisConnectionConfig,
  KeyValue,
  RedisKeyItem,
  ServerInfo,
  ValueReadOptions,
  ZsetEntry,
  ZsetOrder,
} from '@shared/types'

/**
 * 界面使用的连接条目：在配置基础上叠加运行时状态。
 *
 * 与 ConnectionState 一样按引擎分叉，而不是做成"配置 + 一堆可选状态字段"。
 * 原因：界面要根据 engine 决定渲染哪套字段（Redis 有 db，Memcached 没有），
 * 用联合类型能让编辑器在 switch 里自动收窄，少写一堆类型断言。
 */
export type ConnectionItem = (RedisConnectionConfig | MemcachedConnectionConfig) & {
  status: ConnectionStatus
  message?: string
  version?: string
  /** 仅 Redis：部署模式 */
  mode?: string
  latency?: number
  /** 跳板机展示地址（经 SSH 隧道时由主进程返回） */
  sshHost?: string
}

export interface CliEntry {
  kind: 'input' | 'output' | 'error'
  text: string
  costMs?: number
  /** 产生该条输出的时刻（毫秒时间戳） */
  at?: number
}

export interface Toast {
  count?: number
  kind: 'ok' | 'err'
  text: string
}

/** 需要用户确认的高危操作请求 */
export interface ConfirmRequest {
  /** 插画与操作图标按场景选择，不依赖翻译文案或危险等级。 */
  scene: 'delete' | 'field' | 'favorites' | 'command' | 'exit' | 'export'
  /** 请求发起时的实际目标，省略 db 表示实例级操作。 */
  target?: { connectionId: string; db?: number | 'all' }
  title: string
  /** 简要说明（面向人的一句话）；与 details / preview 可并存 */
  message: string
  /**
   * 副标题（标题下方那行小字）。
   * 缺省提醒核对目标。不可逆风险单独放在固定页脚。
   */
  description?: string
  confirmText?: string
  /** 批量删除连接涉及多个目标，查看日志时不限定单一连接。 */
  logBatch?: boolean
  productionCount?: number
  scope?: string
  /**
   * 结构化明细：键名、位置、大小等。
   * 用键值对而非拼成长文本，界面才能对「标签」与「值」分别着色，
   * 让用户一眼抓住重点，而不是面对一大段同色文字。
   */
  details?: Array<{
    label: string
    value: string
    /** 宽格展示（键名、位置等数据类值） */
    mono?: boolean
    keyType?: boolean
    copyable?: boolean
    timestamp?: boolean
    change?: [number, number]
    ttlSeconds?: number
    /** 可展开的成员原文；显示空值占位时复制仍取原值。 */
    member?: string
    tone?: 'normal' | 'danger' | 'muted'
  }>
  /** 待操作内容的预览（如待删元素内容），单独区块展示 */
  preview?:
    | { label: string; text: string; truncated?: boolean; hashField?: string }
    | { label: string; items: (string | { name: string; detail: string; connectionId?: string })[] }
  /** 不可逆等风险提示，用醒目色单独成行 */
  warning?: string
  /**
   * 需要精确输入的确认短语。
   * 用于不可逆操作（如 FLUSHALL）：用户必须完整输入该短语才能提交，
   * 从机制上排除"手滑点确认"的可能。
   */
  requirePhrase?: string
  /** 紧凑宽度：用于内容很短的确认（如删除单条消息） */
  compact?: boolean
  /** 危险级：确认按钮使用强调样式 */
  danger?: boolean
  /** 默认确认。只有普通删键、删除元素显式传 false，才跟随删键开关。短语校验始终优先。 */
  force?: boolean
}

/** 批量操作类型：删除键 / 统一设置 TTL / 前缀替换重命名 */
export type BulkAction = 'delete' | 'ttl' | 'rename'

/**
 * 批量操作任务。
 *
 * 三种操作共用一套任务结构（清单 / 进度 / 失败记录 / 中止），
 * 差异只在执行分支与参数：ttl 携带目标秒数，rename 携带前缀替换规则。
 */
export interface BulkTask {
  connectionId: string
  db: number
  unchanged: string[]
  action: BulkAction
  /** 待处理的键（含元信息，便于展示类型与 TTL） */
  items: RedisKeyItem[]
  /** 已处理数量（无论成功失败都计入，用于进度条） */
  done: number
  /** 已成功的键名（删除 / 已设置 / 已重命名，统一记成功） */
  succeeded: string[]
  /** 处理失败的键名与原因 */
  failed: Array<{ key: string; reason: string }>
  /** 尚未派发请求的键（只读保护开启 / 取消 / 前序传输中止） */
  notExecuted: string[]
  /** 请求已发出但未拿到明确答复的键（结果未知，不宣称回滚或重试） */
  unknown: string[]
  /** 是否因只读保护在批次边界停止派发 */
  stoppedByReadonly: boolean
  /** 是否正在执行 */
  running: boolean
  /** 是否已取消 */
  cancelled: boolean
  /** ttl：目标秒数，-1 表示移除过期（转永久） */
  ttlSeconds: number
  /** rename：被替换的原前缀，留空 = 给所有键添加新前缀 */
  renameFrom: string
  /** rename：替换成的新前缀 */
  renameTo: string
}

/**
 * Memcached 批量任务。
 *
 * 与 Redis 的 BulkTask 同构，但条目是 Mc 键元信息（大小 / 到期时间 / slab），
 * 且执行走 api.memcached.*：Memcached 没有多键 DEL，TTL 用 touch，
 * 重命名仍是主进程的组合实现。
 */
export interface McBulkTask {
  action: BulkAction
  items: MemcachedKeyItem[]
  done: number
  succeeded: string[]
  failed: Array<{ key: string; reason: string }>
  /** 尚未派发请求的键（保护开启 / 取消 / 切换连接中止） */
  notExecuted: string[]
  /** 请求已发出但未拿到明确答复的键（结果未知） */
  unknown: string[]
  /** 是否因只读保护停止派发 */
  stoppedByReadonly: boolean
  running: boolean
  cancelled: boolean
  /** ttl：目标秒数，-1 表示永久（touch 的 exptime=0） */
  ttlSeconds: number
  renameFrom: string
  renameTo: string
}

/** 渲染层附加扫描时刻，供 TTL 倒计时折算；不参与 IPC 传输 */
export type TimedKeyItem = RedisKeyItem & { ttlAt: number }

/** 会话状态：一个标签页独占一份 */
export interface RedisState {
  ready: boolean
  envLabel: string
  activeId: string | null
  databases: DatabaseInfo[]
  activeDb: number
  keys: TimedKeyItem[]
  cursor: string
  pattern: string
  loadingKeys: boolean
  /** 增量刷新键列表（原地更新，不闪骨架屏、不清空选中） */
  refreshingKeys: boolean
  /**
   * 当前 `keys` 数组**属于哪个数据集**（`连接|库|模式`）。
   *
   * 为什么需要这个标记：
   * 切库时 activeDb 会先变、keys 后换，两者之间存在一个窗口 ——
   * 此窗口内 activeDb 已是新值，keys 还是旧库的。任何"跟随 activeDb 计算"的逻辑
   * （树形折叠态、键数量统计）在这个窗口里算出来的都是错的。
   * 界面据此判断"数据是否已经换过来"，而不是靠 loading 标志去猜 ——
   * loading 标志只说明"有没有请求在飞"，不说明"手上的数据属于谁"。
   */
  keysDataset: string
  /** Memcached 面板自行取数，刷新序号仅作用于当前连接。 */
  mcRefreshSeq: number
  keysReadError: { dataset: string; message: string } | null
  keyFilter: string
  /**
   * 键搜索精确模式（输入框内的复选框）：
   * true 时本地筛选与全库兜底都按「键名全等」匹配，而不是子串包含。
   * 与 keyFilter 一样属于操作偏好，跨连接保留，不参与断开清理。
   */
  keyFilterExact: boolean
  /**
   * 全库搜索：显式触发（查询图标 / 回车），SCAN 循环整体下沉主进程
   * （redis:searchAll 一次调用），结果存 remoteKeys。
   *
   * found 是扫描中的实时命中数（主进程逐批推送），完成后与 remoteKeys.length 一致。
   *
   * 为什么单独存而不写进 keys：keys 是「已加载列表」，被搜索结果
   * 替换后用户清空筛选词就回不去原列表了；分开存则双向切换零成本。
   */
  remoteSearch: { keyword: string; scanning: boolean; done: boolean; capped: boolean; found: number } | null
  remoteKeys: TimedKeyItem[]
  /** 只存页签名称及顺序，断线后不复用旧值。 */
  openKeyTabs: string[]
  restoringKey: string | null
  selectedKey: string | null
  selectedValue: KeyValue | null
  valueReadError: { key: string; message: string } | null
  /** 用户主动打开键的序号，快速响应也能激活已有页签。 */
  valueOpenSeq: number
  /** selectedValue 的读取时刻（毫秒时间戳），TTL 倒计时的基准 */
  selectedValueAt: number | null
  /** 当前连接的收藏键（按连接分桶，条目带 db） */
  favorites: FavoriteEntry[]
  loadingValue: boolean
  /** 刷新当前键（键未变）：值区叠加轻量 loading，不走骨架屏 */
  refreshingValue: boolean
  /** 大 key 分页：正在读取下一页（底部「加载更多」转圈） */
  loadingMoreValue: boolean
  serverInfo: ServerInfo | null
  cliEntries: CliEntry[]
  cliRunning: boolean
  toast: Toast | null
  /** 待确认的高危操作；由 ConfirmDialog 渲染并回填结果 */
  confirm: (ConfirmRequest & {
    requestId: number
    executing?: boolean
    connection?: Pick<ConnectionItem, 'name' | 'engine' | 'environment' | 'readOnlyProtected'>
  }) | null
  /**
   * 批量操作任务（删除 / 设置 TTL / 重命名）。非空时值区让位给 BulkOpsPanel。
   *
   * 批量删除在值区面板核对完整清单。筛选只影响展示，执行范围仍为全部清单项。
   */
  bulkTask: BulkTask | null
  /** Memcached 批量任务；非空时 Mc 值区让位给 MemcachedBulkOpsPanel */
  mcBulkTask: McBulkTask | null
}

/**
 * 应用级状态形状（多标签架构）：
 * 全局层与每个标签的会话层共用同一接口 —— 组件拿到的永远是
 * 「本标签的会话」或回退到「全局」，类型完全一致，消费方零改动。
 *
 * - 全局层：ready / envLabel / connections / toast / confirm +
 *   标签栏（tabs / activeTabId，null 表示主页）。会话字段恒为默认值。
 * - 会话层：activeId 固定为标签连接 id，其余会话字段各自独立；
 *   全局字段（connections 等）在取值时透传到全局层（见 sessionGetters）。
 * - cliHistory / cliHistoryIndex：CLI 输入历史跟随标签。
 */
export interface AppState extends RedisState {
  /**
   * 全局字段的「代理声明」：读取时由 useRedis 转发到全局层。
   * 类型上必须出现在 AppState 里，组件才能直接 state.connections ——
   * 与 Vue 版 reactive getter 透传的消费形态完全一致。
   */
  connections: ConnectionItem[]
  cliHistory: string[]
  cliHistoryIndex: number
  tabOrder: OpenTab[]
  tabs: string[]
  activeTabId: string | null
  /** 工具页签（全局层透传，见 store/global.ts 的 toolTabs） */
  toolTabs: string[]
  /** 当前激活的工具页签（全局层透传；非 null 时右侧显示工具页） */
  activeToolId: string | null
  /** 侧栏是否收窄（全局层透传；视图联动 + 手动切换共同维护） */
  sidebarCollapsed: boolean
  /**
   * 固定的工具 / 连接页签键（`tool:<id>` / `conn:<id>`，全局层透传）。
   * 主页天然固定不入列；运行时态，不落盘（重启后页签本就不恢复）。
   */
  pinnedTabKeys: string[]
}

/**
 * 关闭标签 / 断开连接时保留的会话快照（仅内存，重启不恢复）。
 *
 * 记录的是「用户操作到哪了」：选中了哪个库、搜了什么、正在看哪个键。
 * 再次点该连接重连后据此恢复界面（关标签即断开，恢复靠重连）。
 * 树展开、滚动位置等组件本地状态不在此列 —— 快照只还原数据层。
 */
export interface SessionSnapshot {
  openKeyTabs?: string[]
  activeDb: number
  pattern: string
  keyFilter: string
  keyFilterExact: boolean
  selectedKey: string | null
}

/**
 * 按前缀替换规则计算键的新名字（面板预览与执行共用同一规则）。
 * 实现位于 @/utils/renamedKey（纯函数文件，可被 node 环境单元测试加载）。
 */
export { renamedKey }

/** 「加载全部」的安全上限，避免在超大库上一口气拉取过多数据 */
const LOAD_ALL_LIMIT = 5000


/**
 * 删除走批量面板的键数阈值：超过 1 个（即 2 个及以上）就走面板。
 *
 * 语义（2026-10 用户需求反转）：**只有删除单个键才弹确认窗**，
 * 批量删除（≥2 个）一律在值区面板中确认与执行 ——
 * 面板有完整的纵向空间，能搜索、能看进度、能中止，
 * 多键清单在弹窗的小预览区里滚动核对本身就很别扭；
 * 单键保留弹窗是为了那一条「类型 / TTL」元信息核对的高频轻量路径。
 */
const BULK_DELETE_THRESHOLD = 1



/** 给一批键打上扫描时刻，供 TTL 倒计时折算 */
function stampKeys(items: RedisKeyItem[]): TimedKeyItem[] {
  const at = Date.now()
  return items.map((item) => ({ ...item, ttlAt: at }))
}

/**
 * 会话 state → 内部 store 句柄的登记表。
 * 用 WeakMap 而不是往 state 上挂属性：state 是 Proxy，
 * 挂只读不可配置属性会让经代理的读取直接抛异常（见 createSession 内注释）。
 */
const sessionHolders = new WeakMap<object, AppStore<AppState>>()

function registerSessionHolder(state: AppState, holder: AppStore<AppState>): void {
  sessionHolders.set(state, holder)
}

export function getSessionHolder(state: AppState): AppStore<AppState> | undefined {
  return sessionHolders.get(state)
}

/** 会话工厂依赖的全局工具（由 tabs 层注入，避免循环依赖） */
export interface SessionDeps {
  notify: (kind: Toast['kind'], text: string) => void
  failure: (error: unknown, fallback: string) => void
  askConfirm: (options: ConfirmRequest, execute?: () => Promise<void>) => Promise<boolean>
  /** 全库搜索进度监听的绑定入口（模块级注册一次，全局共享） */
  bindSearchProgress: () => void
  /** 无快照时的初始库号（「跨连接保留库偏好」语义的来源值） */
  initialDb: number
  /** 引擎：收藏打开等行为需要按引擎分流 */
  engine: 'redis' | 'memcached'
}

/** 会话（一个标签）的完整 API */
export interface RedisSessionApi {
  state: AppState
  currentDbKeys: () => number
  filteredKeys: () => RedisKeyItem[]
  loadDatabases: () => Promise<void>
  loadServerInfo: () => Promise<void>
  loadKeys: (reset?: boolean) => Promise<void>
  loadMore: () => Promise<void>
  loadAll: () => Promise<void>
  /** 键列表增量刷新：重扫当前模式，原地替换列表（不闪骨架屏） */
  refreshKeys: () => Promise<void>
  switchDb: (db: number) => Promise<void>
  selectKey: (key: string, options?: { silent?: boolean; limit?: number; order?: ZsetOrder }) => Promise<void>
  markSelected: (key: string | null) => void
  refreshSelected: (options?: { silent?: boolean; order?: ZsetOrder; limit?: number }) => Promise<void>
  /** 大 key：读取并追加下一页元素 */
  loadMoreValue: (expectedKey?: string) => Promise<void>
  /** 读取当前键的完整内容（复制 / 导出等「全部」语义），不改动界面状态；区分完整/部分/失败/取消 */
  readWholeValue: (expectedKey?: string) => Promise<WholeReadResult>
  dropElementLocally: (match: (item: string | ZsetEntry, index: number) => boolean) => void
  insertElementLocally: (value: string, index?: number, position?: 'before' | 'after') => void
  replaceElementLocally: (target: { index: number } | { field: string }, value: string) => void
  renameFieldLocally: (from: string, to: string, value: string) => void
  deleteKeys: (keys: string[]) => Promise<void>
  openBulkTask: (action: BulkAction, keys: string[]) => void
  runBulkTask: () => Promise<void>
  cancelBulkTask: () => void
  closeBulkTask: () => void
  openMcBulkTask: (action: BulkAction, items: MemcachedKeyItem[]) => void
  runMcBulkTask: () => Promise<void>
  cancelMcBulkTask: () => void
  closeMcBulkTask: () => void
  saveValue: (
    key: string,
    type: KeyValue['type'],
    payload: string | string[] | Record<string, string>,
    ttlSeconds?: number,
    isNew?: boolean,
    expected?: string,
  ) => Promise<boolean>
  setTtl: (key: string, seconds: number) => Promise<void>
  renameKey: (key: string, newKey: string) => Promise<boolean>
  loadFavorites: () => Promise<void>
  toggleFavorite: (key: string) => Promise<void>
  removeFavorite: (entry: FavoriteEntry) => Promise<void>
  clearFavorites: () => Promise<void>
  openFavorite: (entry: FavoriteEntry) => Promise<void>
  /** 按条目自带的库号删除键（收藏页用），成功返回 true */
  removeKeyInDb: (key: string, db: number) => Promise<boolean>
  /** 按条目自带的库号重命名键（收藏页用），成功返回 true；收藏条目随改名迁移 */
  renameKeyInDb: (key: string, newKey: string, db: number) => Promise<boolean>
  /** 按条目自带的库号设置 TTL（收藏页用），成功返回 true */
  setTtlInDb: (key: string, seconds: number, db: number) => Promise<boolean>
  /** 收藏条目随改名迁移（旧名移除、新名补上），成功返回 true */
  moveFavorite: (key: string, newKey: string, db: number) => Promise<boolean>
  runCli: (command: string) => Promise<void>
  clearCli: () => void
  stopRemoteSearch: () => void
  searchCurrentDb: () => void
  notify: (kind: Toast['kind'], text: string) => void
  askConfirm: (options: ConfirmRequest, execute?: () => Promise<void>) => Promise<boolean>
  /** 关闭标签时调用：作废在途请求、中止批量任务 */
  dispose: () => void
  /**
   * 会话字段的「全局透传」表：connections / tabs 等字段的读写都落到全局层。
   * 移植说明：Vue 用 reactive 对象的 getter 实现；store 的 Proxy 无法被
   * getter/setter 替换（整体赋值会断掉响应式），因此改为在读取处合并。
   */
  globals: Pick<AppState, 'ready' | 'envLabel' | 'connections' | 'toast' | 'confirm' | 'tabs' | 'activeTabId'>
}

/**
 * 创建一个标签会话：state.activeId 固定为 connId，
 * 全局字段由 sessionGetters 在读取时合并。
 */
export function createSession(
  connId: string,
  snapshot: SessionSnapshot | null,
  deps: SessionDeps,
): RedisSessionApi {
  const { notify, failure, askConfirm, engine } = deps

  const stateHolder = defineStore<AppState>({
    /* 全局字段：此处的值不参与渲染（读取时由 useRedis 合并全局层），仅为形状完整 */
    ready: false,
    envLabel: '',
    connections: [],
    activeId: connId,
    databases: [],
    activeDb: engine === 'memcached' ? 0 : snapshot?.activeDb ?? deps.initialDb,
    keys: [],
    cursor: '0',
    pattern: snapshot?.pattern ?? '*',
    loadingKeys: false,
    refreshingKeys: false,
    keysDataset: '',
    mcRefreshSeq: 0,
    keysReadError: null,
    keyFilter: snapshot?.keyFilter ?? '',
    keyFilterExact: snapshot?.keyFilterExact ?? false,
    remoteSearch: null,
    remoteKeys: [],
    openKeyTabs: [...new Set(snapshot?.openKeyTabs ?? (snapshot?.selectedKey ? [snapshot.selectedKey] : []))],
    restoringKey: snapshot?.selectedKey ?? null,
    selectedKey: null,
    selectedValue: null,
    valueReadError: null,
    valueOpenSeq: 0,
    selectedValueAt: null,
    favorites: [],
    loadingValue: false,
    refreshingValue: false,
    loadingMoreValue: false,
    serverInfo: null,
    cliEntries: [
      {
        kind: 'output',
        text: t('session.keyperCliReady'),
      },
    ],
    cliRunning: false,
    cliHistory: [],
    cliHistoryIndex: -1,
    bulkTask: null,
    mcBulkTask: null,
    toast: null,
    confirm: null,
    tabOrder: [],
    tabs: [],
    activeTabId: null,
    toolTabs: [],
    activeToolId: null,
    sidebarCollapsed: false,
    pinnedTabKeys: [],
  })
  const state = stateHolder.store

  const currentDbKeys = (): number =>
    state.databases.find((item) => item.db === state.activeDb)?.keys ?? 0

  let databasesSeq = 0
  let infoSeq = 0
  let favoritesSeq = 0

  async function loadDatabases(): Promise<void> {
    if (!state.activeId) return
    const seq = ++databasesSeq
    const res = await api.redis.databases(state.activeId)
    if (!state.activeId || seq !== databasesSeq) return
    if (!res.ok) return failure(res.error, t('session.failedLoadDatabaseList'))
    state.databases = res.data
  }

  async function loadServerInfo(): Promise<void> {
    if (!state.activeId) return
    const seq = ++infoSeq
    const res = await api.redis.info(state.activeId)
    if (!state.activeId || seq !== infoSeq) return
    if (!res.ok) return failure(res.error, t('session.failedLoadServerInfo'))
    state.serverInfo = res.data
  }

  /** 当前数据集身份：连接 + 库 + 匹配模式，必须与界面侧 datasetKey 完全一致 */
  function datasetIdentity(): string {
    return `${state.activeId}|${state.activeDb}|${state.pattern}`
  }

  let scanSeq = 0
  let valueLoadSeq = 0
  let navigationSeq = 0

  /** 切库后，旧库里仍在读取的同名键不能写回新库。 */
  function changeDb(db: number): void {
    if (state.activeDb === db) return
    scanSeq++
    state.refreshingKeys = false
    if (!state.bulkTask?.running) state.bulkTask = null
    state.openKeyTabs = []
    state.restoringKey = null
    state.activeDb = db
    resetRemoteSearch()
    state.keysReadError = null
    clearSelectedValue()
    state.loadingKeys = false
    state.keys = []
    state.keysDataset = ''
    state.cursor = '0'
  }

  async function loadKeys(reset = true): Promise<void> {
    if (!state.activeId) return

    /*
     * 固定本次请求所属的数据集。
     *
     * 请求是异步的，回来时 activeId / activeDb / pattern 可能已经变了
     * （用户快速切库、改匹配模式）。若不固化，就会把 A 库的结果
     * 标记成 B 库的数据，界面据此恢复折叠态就会错位。
     */
    const connIdNow = state.activeId
    const db = state.activeDb
    const match = state.pattern
    const identity = `${connIdNow}|${db}|${match}`

    const seq = ++scanSeq
    const selection = valueLoadSeq
    state.refreshingKeys = false
    state.loadingKeys = true
    try {
      const res = await api.redis.scan(connIdNow, {
        db,
        cursor: reset ? '0' : state.cursor,
        match,
        count: settings.pageSize,
      })
      if (!res.ok) throw new Error(res.error)

      // 切库、切匹配模式或被更新的扫描替代后，旧请求不再更新当前视图。
      if (seq !== scanSeq || datasetIdentity() !== identity) return

      state.keysReadError = null
      state.keys = reset ? stampKeys(res.data.keys) : [...state.keys, ...stampKeys(res.data.keys)]
      state.cursor = res.data.cursor
      /*
       * 只有「全量重置」才更新归属：追加分页（reset=false）时数据仍属同一数据集。
       * 归属写成**发起时**的身份而不是当前身份 —— 数据确实属于发起时的那个数据集。
       */
      if (reset) {
        state.keysDataset = identity
        if (selection !== valueLoadSeq) return
        clearSelectedValue()
      }
    } catch (error) {
      if (seq !== scanSeq || datasetIdentity() !== identity) return
      state.keysReadError = {
        dataset: identity,
        message: error instanceof Error ? error.message : t('session.failedScanKeys'),
      }
      failure(error, t('session.failedScanKeys'))
    } finally {
      if (seq === scanSeq) state.loadingKeys = false
    }
  }

  async function loadMore(): Promise<void> {
    if (state.cursor === '0') return
    await loadKeys(false)
  }

  /**
   * 连续 SCAN 直到游标归零，把当前匹配模式的键全部拉取到本地。
   * 受 LOAD_ALL_LIMIT 保护：超大库不会被一次性全量加载拖垮界面。
   */
  async function loadAll(): Promise<void> {
    if (!state.activeId || state.cursor === '0') return

    /*
     * 固定连接：循环中途标签被关（dispose 会把 activeId 置 null）时立刻停。
     * 否则后续 scan 全部失败，用户会看到一串"扫描失败"，
     * 还以为库出了问题。
     */
    const connIdNow = state.activeId
    const seq = ++scanSeq
    const identity = datasetIdentity()

    state.refreshingKeys = false
    state.loadingKeys = true
    try {
      let cursor = state.cursor
      const seen = new Set(state.keys.map((item) => item.key))

      while (cursor !== '0' && state.keys.length < LOAD_ALL_LIMIT) {
        if (state.activeId !== connIdNow) break
        const res = await api.redis.scan(connIdNow, {
          db: state.activeDb,
          cursor,
          match: state.pattern,
          count: settings.pageSize,
        })
        if (seq !== scanSeq || datasetIdentity() !== identity) return
        if (!res.ok) throw new Error(res.error)

        /*
         * 批内先收集普通数组，整批一次赋值：
         * 原逐键 state.keys.push 每键触发一次 Proxy set → 全组件广播，
         * 5000 键 = 5000 次通知；整批赋值每页只广播一次。
         */
        const batch: TimedKeyItem[] = []
        const at = Date.now()
        for (const item of res.data.keys) {
          if (seen.has(item.key)) continue
          seen.add(item.key)
          batch.push({ ...item, ttlAt: at })
        }
        if (batch.length) state.keys = [...state.keys, ...batch]
        cursor = res.data.cursor
        state.cursor = cursor
      }
    } catch (error) {
      if (seq === scanSeq && datasetIdentity() === identity) failure(error, t('session.failedLoadAll'))
    } finally {
      if (seq === scanSeq) state.loadingKeys = false
    }
  }

  async function switchDb(db: number): Promise<void> {
    await navigateDb(db, ++navigationSeq)
  }

  async function navigateDb(db: number, navigation: number): Promise<void> {
    if (db !== state.activeDb) {
      const pending = confirmDiscard(askConfirm, { ids: [connId], db: state.activeDb })
      if (pending && !await pending) return
    }
    if (!state.activeId || navigation !== navigationSeq) return
    changeDb(db)
    await loadKeys(true)
  }

  /**
   * 键列表增量刷新：重扫当前匹配模式，原地替换列表。
   *
   * 与 loadKeys(true) 的差别：
   *   · 不清空列表、不闪骨架屏 —— 旧数据一直可见，结果回来才整体替换；
   *   · 以当前已加载数量为目标扫一批（主进程一次完成），不退回单页；
   *   · 未变化的键复用原对象引用，列表组件按 key 复用行，减少重绘；
   *   · 选中键若不在新结果里，先用 lookupKey 核实是否真的被删，
   *     只有确认不存在才清空值区 —— SCAN 结果本就不保证包含全部键。
   */
  async function refreshKeys(): Promise<void> {
    if (!state.activeId || state.refreshingKeys) return

    const connIdNow = state.activeId
    const db = state.activeDb
    const match = state.pattern
    const identity = `${connIdNow}|${db}|${match}`
    // 至少一页：空列表点刷新时也应是「加载一页」而不是「刷新 0 条」
    const target = Math.max(state.keys.length, settings.pageSize)

    const seq = ++scanSeq
    state.loadingKeys = false
    state.refreshingKeys = true
    try {
      const res = await api.redis.refreshKeys(connIdNow, { db, match, limit: target })
      if (!res.ok) throw new Error(res.error)

      // 过期响应丢弃（与 loadKeys 同一判定）
      if (seq !== scanSeq || datasetIdentity() !== identity) return

      const previous = new Map(state.keys.map((item) => [item.key, item]))
      const at = Date.now()
      const nextKeys = res.data.keys.map((item) => {
        const old = previous.get(item.key)
        // 元信息没变就复用旧对象：列表行不重绘，滚动更稳
        return old && old.type === item.type && old.ttl === item.ttl ? old : { ...item, ttlAt: at }
      })

      const fresh = new Set(nextKeys.map((item) => item.key))
      state.keysReadError = null
      state.keys = nextKeys
      state.cursor = res.data.cursor
      state.keysDataset = identity

      if (state.selectedKey && !fresh.has(state.selectedKey)) {
        const selected = state.selectedKey
        const selection = valueLoadSeq
        const check = await api.redis.lookupKey(connIdNow, selected, db)
        if (selection === valueLoadSeq && check.ok && check.data === null && seq === scanSeq && datasetIdentity() === identity && state.selectedKey === selected) {
          clearSelectedValue()
        }
      }
    } catch (error) {
      if (seq !== scanSeq || datasetIdentity() !== identity) return
      state.keysReadError = {
        dataset: identity,
        message: error instanceof Error ? error.message : t('session.failedScanKeys'),
      }
      failure(error, t('session.failedScanKeys'))
    } finally {
      if (seq === scanSeq) state.refreshingKeys = false
    }
  }

  /** 值区已加载的元素数（hash 为字段数，其余为数组长度） */
  function loadedValueCount(value: KeyValue | null): number {
    if (!value) return 0
    if (Array.isArray(value.value)) return value.value.length
    if (value.value && typeof value.value === 'object') return Object.keys(value.value).length
    return 0
  }

  function invalidateValueRead(): void {
    valueLoadSeq++
    state.loadingValue = false
    state.refreshingValue = false
    state.loadingMoreValue = false
    state.valueReadError = null
  }

  function clearSelectedValue(): void {
    invalidateValueRead()
    state.selectedKey = null
    state.selectedValue = null
    state.selectedValueAt = null
  }

  function rememberTab(key: string | null) {
    state.restoringKey = null
    if (key !== null && !state.openKeyTabs.includes(key)) state.openKeyTabs = [...state.openKeyTabs, key]
  }

  /** 只改变导航状态，供概览和自行读取内容的 Memcached 页签使用。 */
  function markSelected(key: string | null): void {
    navigationSeq++
    rememberTab(key)
    if (state.selectedKey !== key) invalidateValueRead()
    state.selectedKey = key
  }

  /**
   * selectKey 的竞态令牌。
   *
   * 快速连点两个键时两次取值请求并发：若 A 的响应后到，会覆盖掉 B 的值
   * （selectedKey 已是 B，内容却是 A 的），且 A 的 finally 会把 B 正在展示的
   * 骨架屏提前撤掉。每次 selectKey 递增序号，过期响应（序号不再是最新）
   * 一律静默丢弃，loading 状态只由最新一次管理。
   */
  async function selectKey(
    key: string,
    options?: { silent?: boolean; limit?: number; order?: ZsetOrder },
  ): Promise<void> {
    if (!state.activeId) return
    rememberTab(key)
    if (!options?.silent || state.selectedKey !== key) navigationSeq++
    const seq = ++valueLoadSeq
    state.valueReadError = null
    if (!options?.silent) state.valueOpenSeq = seq
    state.selectedKey = key
    // 切换 / 重读键会丢弃在途分页：旧游标属于上一份 value
    state.loadingMoreValue = false

    /*
     * silent 用于「刷新当前键」：键没有变，只是重新读取内容。
     * 此时不该走骨架屏 —— 骨架屏是「内容将整块替换」的信号，
     * 用于刷新会让人误以为切换了键，也会让界面无谓地闪一下。
     * 改为轻量刷新态，由界面在值区叠加一层半透明 loading 即可。
     */
    state.refreshingValue = !!options?.silent
    state.loadingValue = !options?.silent

    try {
      const readOptions: ValueReadOptions = {}
      if (options?.limit && options.limit > 0) readOptions.limit = options.limit
      if (options?.order) readOptions.order = options.order
      const res = await api.redis.value(
        state.activeId,
        key,
        Object.keys(readOptions).length ? readOptions : undefined,
        state.activeDb,
      )
      if (seq !== valueLoadSeq) return
      if (!res.ok) throw new Error(res.error)

      state.selectedValue = res.data
      state.selectedValueAt = Date.now()
    } catch (error) {
      if (seq !== valueLoadSeq) return
      state.selectedValue = null
      state.selectedValueAt = null
      state.valueReadError = { key, message: error instanceof Error ? error.message : t('session.failedLoadKeyValue') }
      failure(error, t('session.failedLoadKeyValue'))
    } finally {
      // 过期请求不得动 loading —— 它属于最新一次 selectKey
      if (seq === valueLoadSeq) {
        state.loadingValue = false
        state.refreshingValue = false
      }
    }
  }

  /**
   * 重新读取当前选中的键。
   * @param silent 用于「刷新」场景：不触发骨架屏，改由值区叠加轻量 loading
   */
  async function refreshSelected(options?: {
    silent?: boolean
    order?: ZsetOrder
    limit?: number
  }): Promise<void> {
    if (!state.selectedKey) return
    /*
     * 按已加载数量重读，但有一个下限：已加载量必须真的超过一页，
     * 才说明用户手动翻过页、需要用更大的 limit 把后续页一起读回来。
     *
     * 原实现无条件传 loaded，导致小 key（成员数不超过一页）刷新时
     * 只按「刷新前已加载的条数」读取。zset 成员按 score 排序，新增成员
     * 插在中间或末尾，ZRANGE 0..loaded-1 根本扫不到它 —— 于是点刷新
     * 后列表仍是旧数据。同理 list/set/hash 新增第 N+1 个元素也读不回来。
     * 回到默认单页即修复：一页之内必然包含新元素。
     */
    const loaded = loadedValueCount(state.selectedValue)
    const limit = options?.limit ?? (loaded > VALUE_PAGE_SIZE ? loaded : undefined)
    const order =
      options?.order ??
      (state.selectedValue?.type === 'zset' ? (state.selectedValue.order ?? 'desc') : undefined)
    await selectKey(state.selectedKey, { silent: options?.silent, limit, order })
  }

  /**
   * 大 key：读取下一页并追加到当前值。
   *
   * 合并规则按类型区分：hash 合并对象、set 去重后追加，其余数组直接拼接。
   * 用 valueLoadSeq 判定竞态：翻页途中切换了键，旧页结果直接丢弃；
   * loadingMoreValue 只由最新一次请求复位，避免旧请求提前熄灭转圈。
   */
  async function loadMoreValue(expectedKey?: string): Promise<void> {
    const current = state.selectedValue
    if (!state.activeId || !current) return
    // 重读开始后 selectedValue 暂时仍是旧快照，此时不能再从旧游标追加。
    if (expectedKey !== undefined && expectedKey !== current.key) return
    if (current.key !== state.selectedKey || state.loadingValue || state.refreshingValue) return
    if (current.nextCursor == null || state.loadingMoreValue) return

    const seq = valueLoadSeq
    const key = current.key
    const cursor = current.nextCursor
    state.loadingMoreValue = true
    try {
      const res = await api.redis.valuePage(state.activeId, key, {
        db: state.activeDb,
        type: current.type,
        cursor,
        ...(current.type === 'zset' ? { order: current.order ?? 'desc' } : {}),
      })
      if (seq !== valueLoadSeq) return
      if (!res.ok) throw new Error(res.error)

      const latest = state.selectedValue
      if (!latest || latest.key !== key) return

      let merged = latest.value
      const page = res.data.value
      if (latest.type === 'string' && typeof latest.value === 'string' && typeof page === 'string') {
        // 超大 string 分段续读：按字节段拼接文本
        merged = latest.value + page
      } else if (
        latest.value &&
        !Array.isArray(latest.value) &&
        typeof latest.value === 'object' &&
        page &&
        !Array.isArray(page) &&
        typeof page === 'object'
      ) {
        merged = { ...latest.value, ...page }
      } else if (Array.isArray(latest.value) && Array.isArray(page)) {
        if (latest.type === 'set') {
          // SSCAN 跨页可能重复返回同一成员，按「已有集合」过滤后再追加
          const prev = latest.value as string[]
          const incoming = page as string[]
          const seen = new Set(prev)
          merged = [...prev, ...incoming.filter((member) => !seen.has(member))]
        } else if (latest.type === 'zset') {
          merged = [...(latest.value as ZsetEntry[]), ...(page as ZsetEntry[])]
        } else {
          merged = [...(latest.value as string[]), ...(page as string[])]
        }
      } else if (page != null) {
        merged = page
      }

      state.selectedValue = {
        ...latest,
        value: merged,
        length: res.data.length ?? latest.length,
        nextCursor: res.data.nextCursor,
        ...(latest.type === 'zset' ? { order: res.data.order ?? latest.order ?? 'desc' } : {}),
      }
    } catch (error) {
      if (seq === valueLoadSeq) failure(error, t('session.failedLoadMoreValue'))
    } finally {
      if (seq === valueLoadSeq) state.loadingMoreValue = false
    }
  }

  /**
   * 读取当前键的完整内容，供「复制全部 / 导出全部」使用。
   *
   * 分页之后界面里只有前几页，直接拿 selectedValue 会把部分数据当成全部；
   * 这里按服务端总数重新读一次，结果只作返回值，不改界面状态（不打断当前分页）。
   * 服务端仍有单次读取上限，超出时返回已能读到的部分。
   */
  async function readWholeValue(expectedKey?: string): Promise<WholeReadResult> {
    const current = state.selectedValue
    const id = state.activeId
    const db = state.activeDb
    if (!id || !current) return { status: 'failed', error: t('session.failedLoadKeyValue') }
    const key = current.key
    if (state.selectedKey !== key || (expectedKey !== undefined && expectedKey !== key)) return { status: 'cancelled', reason: 'stale' }
    const loaded = countValueRecords(current)
    const total = current.length ?? loaded

    const isStale = (): boolean =>
      state.selectedValue !== current ||
      state.selectedKey !== key ||
      state.activeId !== id ||
      state.activeDb !== db

    /* string 分段加载：复制/导出全部走 whole 通道（硬上限内整读），不走元素分页 */
    if (current.type === 'string') {
      if (!current.truncated && current.nextCursor == null) {
        return { status: 'complete', value: current, count: 1, total: 1 }
      }
      if (!checkFullExportable(current).allowed) return { status: 'failed', error: 'limit' }
      const res = await api.redis.value(id, key, { whole: true }, db)
      if (isStale()) return { status: 'cancelled', reason: 'stale' }
      if (!res.ok) return { status: 'failed', error: res.error || t('session.failedLoadKeyValue') }
      const data = res.data
      if (data.key !== key || data.type !== current.type) {
        return { status: 'failed', error: 'type-changed' }
      }
      if (data.truncated) {
        return { status: 'partial', value: data, count: 1, total: 1, reason: 'truncated' }
      }
      return { status: 'complete', value: data, count: 1, total: 1 }
    }

    // 已全量加载时无需补读，但仍按统一口径校验一次
    if (current.nextCursor == null && (current.length == null || current.length === loaded)) {
      const outcome = evaluateWholeValue(
        { key, type: current.type, knownTotal: current.length, loadedCount: loaded },
        current,
      )
      return toWholeReadResult(current, outcome)
    }

    if (!checkFullExportable(current).allowed) return { status: 'failed', error: 'limit' }

    const readOptions: ValueReadOptions = { limit: Math.max(total, loaded, 1) }
    if (current.type === 'zset') readOptions.order = current.order ?? 'desc'
    const res = await api.redis.value(id, key, readOptions, db)
    if (isStale()) return { status: 'cancelled', reason: 'stale' }
    if (!res.ok) return { status: 'failed', error: res.error || t('session.failedLoadKeyValue') }
    const data = res.data
    if (data.key !== key || data.type !== current.type) {
      return { status: 'failed', error: 'type-changed' }
    }
    const outcome = evaluateWholeValue(
      { key, type: current.type, knownTotal: current.length, loadedCount: loaded },
      data,
    )
    return toWholeReadResult(data, outcome)
  }

  /**
   * 本地重命名 hash 字段（连同新值一起写入），避免整表重读。
   *
   * 字段名变更在服务端等价于 HDEL 旧 + HSET 新，
   * 因此本地也按「删除旧键、按原顺序插入新键」处理 ——
   * 直接改 record 的 key 会把字段挪到末尾，与用户预期的位置不符。
   */
  function renameFieldLocally(from: string, to: string, value: string): void {
    const current = state.selectedValue
    if (!current || Array.isArray(current.value) || !current.value) return

    const record = current.value as Record<string, string>
    if (!Object.hasOwn(record, from)) return

    const next: Record<string, string> = Object.create(null)
    for (const [field, val] of Object.entries(record)) {
      if (field === from) next[to] = value
      else next[field] = val
    }

    state.selectedValue = { ...current, value: next }
  }

  /**
   * 本地替换元素内容（list 改元素值 / hash 改字段值），避免整表重读。
   *
   * 改动结果完全可预期（新值来自用户输入、目标位置已知），
   * 无需回读服务端。list 按真实下标定位，hash 按字段名定位。
   */
  function replaceElementLocally(
    target: { index: number } | { field: string },
    value: string,
  ): void {
    const current = state.selectedValue
    if (!current) return

    if (Array.isArray(current.value) && 'index' in target) {
      const items = [...(current.value as string[])]
      if (target.index < 0 || target.index >= items.length) return
      items[target.index] = value
      state.selectedValue = { ...current, value: items }
      return
    }

    if (current.value && typeof current.value === 'object' && 'field' in target) {
      const record = { ...(current.value as Record<string, string>) }
      if (!(target.field in record)) return
      record[target.field] = value
      state.selectedValue = { ...current, value: record }
    }
  }

  /**
   * 本地插入元素（list 的追加 / 指定位置插入），避免整表重读。
   *
   * 与 dropElementLocally 同样的理由：refreshSelected() 会让界面闪骨架屏。
   * 插入的结果是可确定的 —— 内容由用户输入、位置由操作语义给定，
   * 因此不需要回读服务端。用 splice 保持与 Redis 一致的插入语义：
   * before 插在目标下标之前，after 插在其后。
   */
  function insertElementLocally(value: string, index?: number, position: 'before' | 'after' = 'after'): void {
    const current = state.selectedValue
    if (!current || !Array.isArray(current.value)) return

    const items = [...(current.value as string[])]
    // 未指定 index（或超出范围）即追加到末尾
    const at = index == null || index >= items.length
      ? items.length
      : position === 'before'
        ? index
        : index + 1

    items.splice(at, 0, value)

    /*
     * length 是服务端总数（可能大于已加载数）：在旧总数上 +1。
     * list 的 nextCursor 是下一段偏移量，插入新元素后整体后移一位；
     * set 的游标是 SCAN 游标（不透明），不能做算术。
     */
    const total = (current.length ?? items.length - 1) + 1
    const nextCursor =
      current.type === 'list' && current.nextCursor != null
        ? String(Math.max(Number(current.nextCursor) || 0, 0) + 1)
        : current.nextCursor

    state.selectedValue = {
      ...current,
      value: items,
      length: total,
      nextCursor,
    }
  }

  /**
   * 本地移除已删除的元素，避免整表重读。
   *
   * 为什么需要：refreshSelected() 会走一遍 selectKey，把 loadingValue 置为 true，
   * 界面于是闪出骨架屏 —— 明明只删了一行，却像整页重新加载。
   * 这里直接改动 selectedValue：同步移除元素、更新 length、
   * 让 hash / list 的行数据即时收敛，不产生任何 IPC 往返。
   *
   * 只用于「删除」这类结果可预期的确定性操作；新增 / 修改涉及服务端计算
   * （如 zset 的 score 规范化）时仍应回读，避免本地状态与服务端不一致。
   */
  function dropElementLocally(match: (item: string | ZsetEntry, index: number) => boolean): void {
    const current = state.selectedValue
    if (!current) return
    const wasStringArray = current.type !== 'zset'

    if (Array.isArray(current.value)) {
      const prev = current.value as (string | ZsetEntry)[]
      const next = prev.filter((item, index) => !match(item, index))
      const removed = prev.length - next.length
      if (!removed) return

      // list / zset 的游标是偏移量：删掉已加载元素后，后续元素的真实位置整体前移
      const numericCursor =
        (current.type === 'list' || current.type === 'zset') && current.nextCursor != null
      state.selectedValue = {
        ...current,
        value: wasStringArray ? (next as string[]) : (next as ZsetEntry[]),
        // 总数减去删除数；最后一个元素被删除时 Redis 会连带移除键，结果为 0
        length: Math.max((current.length ?? prev.length) - removed, 0),
        nextCursor: numericCursor
          ? String(Math.max((Number(current.nextCursor) || 0) - removed, 0))
          : current.nextCursor,
      }
        return
    }

    if (current.value && typeof current.value === 'object') {
      const record = { ...(current.value as Record<string, string>) }
      let removedCount = 0
      Object.keys(record).forEach((field, index) => {
        if (match(field, index)) {
          delete record[field]
          removedCount++
        }
      })
      if (!removedCount) return

      state.selectedValue = {
        ...current,
        value: record,
        // hash 游标是 SCAN 游标，不随字段增删调整；只校正总数
        length: Math.max((current.length ?? Object.keys(current.value).length) - removedCount, 0),
      }
      }
  }

  /**
   * 直接把一批键装进批量操作面板（不等用户点「执行」）。
   *
   * 与 `deleteKeys` 的区别：它不看数量阈值。勾选操作是用户主动圈选的行为，
   * 勾 2 个也是明确要"逐个处理并看得见过程"，此时退回小确认框反而打断了他
   * 刚建立的操作预期（他刚刚才在列表里一个个勾选）。
   */
  function openBulkTask(action: BulkAction, keys: string[]): void {
    if (!state.activeId || !keys.length || state.bulkTask?.running) return
    const byKey = new Map(state.remoteKeys.map((item) => [item.key, item]))
    for (const item of state.keys) byKey.set(item.key, item)
    const targets = keys
      .map((key) => byKey.get(key))
      /* keys 可能包含已从列表移除的键，兜底构造一个最小元信息 */
      .map((item, index) => item ?? { key: keys[index]!, type: 'none' as const, ttl: -1 })

    navigationSeq++
    state.restoringKey = null
    state.bulkTask = {
      connectionId: state.activeId, db: state.activeDb, unchanged: [],
      action,
      items: targets,
      done: 0,
      succeeded: [],
      failed: [],
      notExecuted: [],
      unknown: [],
      stoppedByReadonly: false,
      running: false,
      cancelled: false,
      ttlSeconds: 3600,
      renameFrom: '',
      renameTo: '',
    }
    // 面板占满值区，清掉当前选中避免左侧仍高亮一个即将被处理的键
    clearSelectedValue()

    /*
     * 尊重「删除键前确认」设置：关闭时与单键删除一样立即执行，
     * 只是过程放到面板里展示（1000 个键逐个处理需要时间和可见反馈）。
     * 否则会出现"设了不确认、批量却还要确认一次"的不一致。
     * TTL 与重命名不是破坏性操作，不适用该设置，始终等用户确认参数后执行。
     */
    if (action === 'delete' && !settings.confirmDelete) {
      // 等一帧让面板先渲染出来，用户能看到进度从 0 开始推进
      void Promise.resolve().then(() => runBulkTask())
    }
  }

  /*
   * 列表同步：state.keys（已加载）与 state.remoteKeys（全库搜索结果）
   * 是平铺与树形共同的展示来源（KeyBrowser 的 displayKeys 优先取 remoteKeys）。
   * 键删除 / 改 TTL / 重命名成功后必须两处同步——只改 state.keys 时，
   * 搜索态下的列表与树不会更新（键删了还挂着、TTL 与键名不回写）。
   */
  function syncRemove(keys: string[]): void {
    state.keys = state.keys.filter((entry) => !keys.includes(entry.key))
    if (state.remoteKeys.length) {
      state.remoteKeys = state.remoteKeys.filter((entry) => !keys.includes(entry.key))
    }
  }

  function syncPatch(key: string, patch: (entry: TimedKeyItem) => TimedKeyItem): void {
    state.keys = state.keys.map((entry) => (entry.key === key ? patch(entry) : entry))
    if (state.remoteKeys.length) {
      state.remoteKeys = state.remoteKeys.map((entry) => (entry.key === key ? patch(entry) : entry))
    }
  }

  /** 删除键；默认经过确认弹窗（可在设置中关闭确认） */
  async function deleteKeys(keys: string[]): Promise<void> {
    if (!state.activeId || !keys.length) return

    /*
     * 大批量走独立面板，逻辑与弹窗路径一致（同样需要确认，同样不可撤销），
     * 区别只在于「在哪确认、怎么看清单、怎么显示执行过程」。
     */
    if (keys.length > BULK_DELETE_THRESHOLD) {
      openBulkTask('delete', keys)
      return
    }

    /*
     * 确认框内容按「一句话说明 + 结构化明细 + 预览 + 风险提示」组织，
     * 与 ValueViewer 中删除元素 / 成员的确认框保持同一套规范。
     *
     * 为什么不再把键名拼进 message：
     * 拼接后的长文本只能整段同色显示，用户难以快速核对；
     * 改为 details（数量等元信息）+ preview（待删键名逐行展示）后，
     * 标签与值可以分别着色，界面也更容易扫读。
     */
    const single = keys.length === 1
    /** 目标键的元信息：单键时直接给出类型与 TTL，便于确认删对了对象（搜索态下键可能只在 remoteKeys 里） */
    const target = single
      ? state.keys.find((item) => item.key === keys[0]) ??
        state.remoteKeys.find((item) => item.key === keys[0])
      : undefined

    const details: NonNullable<ConfirmRequest['details']> = [
      {
        label: single ? t('common.keyName') : t('memcachedKeyBrowser.count'),
        copyable: single,
        value: single ? keys[0]! : t('memcachedKeyBrowser.countKeys', { count: keys.length }),
        mono: true,
      },
    ]
    if (target) {
      details.push({ label: t('common.type'), keyType: true, value: target.type, mono: true })
      details.push({
        label: t('common.expiration'),
        ttlSeconds: remainingTtl(target.ttl, target.ttlAt),
        value: target.ttl > 0 ? t('session.seconds', { seconds: target.ttl }) : t('common.noExpiration'),
        mono: true,
        tone: 'muted',
      })
    }

    const db = state.activeDb
    await askConfirm({
      scene: 'delete',
      force: false,
      target: { connectionId: connId, db },
      title: single ? t('common.deleteKey') : t('common.bulkDeleteCountKeys', { count: keys.length }),
      description: single ? t('confirm.reviewKey') : undefined,
      message: single ? t('session.keyRemovedCurrentDatabase') : t('session.keysRemovedCurrentDatabase'),
      details,
      /*
       * 单键不展示 preview：键名已在 details 中给出，
       * 再单独开一块重复显示同一内容反而显得冗余。
       */
      preview: single
        ? undefined
        : {
            label: t('memcachedKeyBrowser.keyNamesDelete'),
            items: keys,
          },
      warning: single
        ? t('common.actionCannotUndoneKeyAll')
        : t('memcachedKeyBrowser.actionCannotUndoneKeysAll'),
      confirmText: single ? t('common.delete') : t('memcachedKeyBrowser.deleteCountKeys', { count: keys.length }),
      danger: true,
    }, async () => {
      try {
        if (state.activeId !== connId || state.activeDb !== db || blocksKeyChange(notify, connId, keys, db)) return
        const res = await api.redis.remove(connId, keys, db)
        if (state.activeId !== connId || state.activeDb !== db) return
        if (!res.ok) throw new Error(res.error)
        notify('ok', res.data.message ?? t('common.deleted'))
        syncRemove(keys)
        if (state.selectedKey && keys.includes(state.selectedKey)) {
          clearSelectedValue()
        }
        await loadDatabases()
      } catch (error) {
        failure(error, t('common.deleteFailed'))
      }
    })
  }

  /**
   * 执行批量操作（逐个进行，实时更新进度）。
   *
   * 为什么逐个而不是一次 DEL 全部：
   * - 1000 个大 key 一次性删除会让 Redis 长时间阻塞主线程（DEL 是同步的），
   *   线上实例可能因此抖动；
   * - 逐个处理能显示真实进度、支持中途取消，失败也能精确定位到某个键。
   *
   * 三种操作共用这套循环骨架（进度 / 中止 / 失败记录），差异只在每个键做什么：
   * - delete：删除并从左侧列表移出，列表同步收缩；
   * - ttl：EXPIRE / PERSIST 后把列表里的 TTL 改成目标值，左侧即时反映；
   * - rename：按前缀规则算新名，目标名与现有键冲突时主进程会拒绝
   *   （Redis 原生 RENAME 会静默覆盖目标键，那比失败更糟），
   *   替换后没有变化的行直接记成功跳过，不发无谓的请求。
   */
  let stopBulkProgress: (() => void) | undefined

  async function runBulkTask(): Promise<void> {
    const task = state.bulkTask
    if (!task || task.running || task.done || !state.activeId || task.db !== state.activeDb || task.connectionId !== state.activeId) return
    if (task.action !== 'ttl' && blocksKeyChange(notify, state.activeId, task.items.map((item) => item.key), state.activeDb)) return

    /*
     * 固定本次任务所属的连接。
     * 请求回来后若 activeId 已变（标签被关 / 切换），结果不再写回界面。
     */
    const connIdNow = state.activeId
    const db = state.activeDb

    task.running = true
    task.cancelled = false
    task.notExecuted = []
    task.unknown = []
    task.stoppedByReadonly = false

    /*
     * 批量执行下沉主进程（redis:bulk）：一次 IPC 发起，主进程分片
     * DEL / pipeline EXPIRE / 逐键 RENAMENX，进度经 onBulkProgress 节流推送。
     * 原实现逐键 invoke（千键 = 千次 IPC+RTT+日志写盘），这里只保留
     * 「逐键失败明细 + 随时取消 + 列表同步」三个产品语义。
     */
    const keys = task.items.map((item) => item.key)
    const renameMap = new Map<string, string>()
    if (task.action === 'rename') {
      for (const key of keys) {
        const next = renamedKey(key, task.renameFrom, task.renameTo)
        if (next !== key) renameMap.set(key, next)
      }
    }

    const readonlyLocked = (): boolean =>
      isReadonlyLocked(state.connections.find((item) => item.id === connIdNow))

    /* 保护开启时连 IPC 都不发：所有键记未执行，已无任何写请求派发 */
    if (readonlyLocked()) {
      task.stoppedByReadonly = true
      task.notExecuted = [...keys]
      task.done = keys.length
      task.running = false
      notify('err', t('bulkOpsPanel.stoppedByReadonly'))
      return
    }

    // 每个会话只保留最后一次进度。任务完成或关闭页签时同步释放 IPC 监听和计时器。
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending = 0
    const offProgress = api.redis.onBulkProgress((progress) => {
      if (progress.connectionId !== connIdNow || !task.running || !state.activeId) return
      pending = Math.max(pending, progress.done)
      timer ??= setTimeout(() => {
        timer = undefined
        if (task.running && state.activeId) task.done = pending
      }, 80)
    })
    stopBulkProgress = () => {
      clearTimeout(timer)
      offProgress?.()
      stopBulkProgress = undefined
    }

    try {
      const res = await api.redis.bulk(connIdNow, {
        db: task.db,
        action: task.action,
        keys,
        ttlSeconds: task.ttlSeconds,
        renamePairs: task.action === 'rename' ? [...renameMap] : undefined,
      })
      if (!res.ok) {
        const error = new Error(res.error) as Error & { code?: string }
        error.code = res.code
        throw error
      }
      const result = res.data

      task.unchanged = result.unchanged ?? []
      task.succeeded = result.succeeded
      task.failed = result.failed
      task.unknown = result.unknown ?? []
      task.notExecuted = result.notExecuted ?? []
      task.stoppedByReadonly = result.stoppedByReadonly === true
      task.done =
        task.succeeded.length +
        task.failed.length +
        task.unknown.length +
        task.notExecuted.length
      if (result.cancelled) task.cancelled = true

      /*
       * 列表同步按批一次性完成（原逐键 syncRemove/syncPatch 每键一次
       * 全列表 map/filter + store 广播）。会话已销毁时跳过 ——
       * 孤儿 state 无人渲染，写了也是浪费。
       */
      if (state.activeId === connIdNow && state.activeDb === db && result.succeeded.length) {
        const okSet = new Set(result.succeeded)
        if (task.action === 'delete') {
          state.keys = state.keys.filter((entry) => !okSet.has(entry.key))
          if (state.remoteKeys.length) {
            state.remoteKeys = state.remoteKeys.filter((entry) => !okSet.has(entry.key))
          }
        } else if (task.action === 'ttl') {
          const ttl = task.ttlSeconds
          const at = Date.now()
          const patch = (entry: TimedKeyItem): TimedKeyItem =>
            okSet.has(entry.key) ? { ...entry, ttl, ttlAt: at } : entry
          state.keys = state.keys.map(patch)
          if (state.remoteKeys.length) state.remoteKeys = state.remoteKeys.map(patch)
        } else {
          const patch = (entry: TimedKeyItem): TimedKeyItem =>
            okSet.has(entry.key) && renameMap.has(entry.key)
              ? { ...entry, key: renameMap.get(entry.key)! }
              : entry
          state.keys = state.keys.map(patch)
          if (state.remoteKeys.length) state.remoteKeys = state.remoteKeys.map(patch)
        }
      }
    } catch (error) {
      /*
       * 整批发起失败（如连接已断）：若此时连接已开启保护，主进程守卫在发送前拒绝，
       * 请求未派发 → 全部记「未执行」；否则沿用旧语义记失败（明确未完成，不宣称回滚）。
       */
      if ((error as { code?: string } | null)?.code === 'readonly-protected' || readonlyLocked()) {
        task.stoppedByReadonly = true
        task.notExecuted = [...keys]
        task.unknown = []
        task.failed = []
      } else {
        task.failed = keys.map((key) => ({
          key,
          reason: error instanceof Error ? error.message : String(error),
        }))
      }
      task.done = keys.length
    } finally {
      stopBulkProgress?.()
    }

    task.running = false
    if (state.activeId !== connIdNow) return

    /*
     * 收尾：成功数大于 0 才刷新库统计，避免全部失败时也白跑一次。
     * 失败项保留在面板里供查看，成功项已在列表中体现。
     */
    if (task.succeeded.length) {
      if (task.action !== 'ttl' && state.activeDb === db && state.selectedKey && task.succeeded.includes(state.selectedKey)) {
        clearSelectedValue()
      }
      await loadDatabases()
    }

    if (task.failed.length) {
      notify('err', bulkFailureSummary(task.action, task.failed.length))
    } else if (task.stoppedByReadonly) {
      notify('err', t('bulkOpsPanel.stoppedByReadonly'))
    } else if (task.unknown.length) {
      notify('err', t('bulkOpsPanel.unknownHint'))
    } else if (!task.cancelled && task.succeeded.length) {
      notify('ok', resultSummary(task))
    }
    if (task.succeeded.length || task.failed.length || task.unknown.length) signalActivity({ connectionId: connIdNow, engine })
  }

  /**
   * 批量失败通知：按操作类型给出**整句**文案。
   *
   * 不能先翻一个动词片段再拼进句子 —— 中英文里动词与名词的语序不同，
   * 拼出来的英文句子会错位。三种操作各写一整句，翻译才有完整上下文。
   */
  function bulkFailureSummary(action: BulkAction, count: number): string {
    if (action === 'delete') return t('session.failedDeleteCountKeysSee', { count })
    if (action === 'ttl') return t('session.failedUpdateCountKeysSee', { count })
    return t('session.failedRenameCountKeysSee', { count })
  }

  /** 完成通知：按操作类型给出结果数量 */
  function resultSummary(task: Pick<BulkTask, 'action' | 'ttlSeconds' | 'succeeded'>): string {
    const count = task.succeeded.length
    if (task.action === 'delete') return t('session.deletedCountKeys', { count })
    if (task.action === 'ttl')
      return task.ttlSeconds < 0
        ? t('session.setCountKeysNoExpiration', { count })
        : t('session.ttlSetForCountKeys', { count })
    return t('session.renamedCountKeys', { count })
  }

  /** 中止批量操作（主进程在下一个分片边界停下，已完成的不可回滚） */
  function cancelBulkTask(): void {
    if (state.bulkTask?.running) {
      state.bulkTask.cancelled = true
      if (state.activeId) void api.redis.bulkCancel(state.activeId)
    } else {
      state.bulkTask = null
    }
  }

  /** 关闭批量操作面板 */
  function closeBulkTask(): void {
    if (state.bulkTask?.running) return
    state.bulkTask = null
  }

  /* ---------------------------------------------------------------- Memcached 批量 */

  /**
   * 把一批 Mc 键装进批量面板。
   *
   * 与 Redis 的 openBulkTask 同语义：面板本身即确认环节，
   * 删除单键仍走键栏的确认弹窗（那条路径能核对大小 / TTL）。
   */
  function openMcBulkTask(action: BulkAction, items: MemcachedKeyItem[]): void {
    if (!state.activeId || !items.length || state.mcBulkTask?.running) return
    state.mcBulkTask = {
      action,
      items: items.map((item) => ({ ...item })),
      done: 0,
      succeeded: [],
      failed: [],
      notExecuted: [],
      unknown: [],
      stoppedByReadonly: false,
      running: false,
      cancelled: false,
      ttlSeconds: 3600,
      renameFrom: '',
      renameTo: '',
    }
    clearSelectedValue()

    /* 与 Redis 一致：关闭删除确认时，多键删除直接开跑并展示进度 */
    if (action === 'delete' && !settings.confirmDelete) {
      void Promise.resolve().then(() => runMcBulkTask())
    }
  }

  async function runMcBulkTask(): Promise<void> {
    const task = state.mcBulkTask
    if (!task || task.running || !state.activeId) return
    if (task.action !== 'ttl' && blocksKeyChange(notify, state.activeId, task.items.map((item) => item.key), state.activeDb)) return

    const connIdNow = state.activeId
    task.running = true
    task.cancelled = false
    task.notExecuted = []
    task.unknown = []
    task.stoppedByReadonly = false
    const total = task.items.length
    const readonlyLocked = (): boolean =>
      isReadonlyLocked(state.connections.find((item) => item.id === connIdNow))

    // 网络请求仍逐键派发并逐键检查取消和只读保护；仅合并界面通知。
    const succeeded: string[] = []
    const failed: McBulkTask['failed'] = []
    const unknown: string[] = []
    let lastFlush = Date.now()
    function report(done: number) {
      if (!task || (done < total && Date.now() - lastFlush < 80)) return
      lastFlush = Date.now()
      storeBatch(state, () => {
        if (succeeded.length) task.succeeded.push(...succeeded.splice(0))
        if (failed.length) task.failed.push(...failed.splice(0))
        if (unknown.length) task.unknown.push(...unknown.splice(0))
        task.done = done
      })
    }

    for (let i = 0; i < task.items.length; i += 1) {
      const item = task.items[i]!

      /* 取消 / 切走标签 / 只读保护开启：不再派发后续请求，剩余全部记未执行 */
      if (task.cancelled || state.activeId !== connIdNow) {
        task.cancelled = true
        task.notExecuted = task.items.slice(i).map((entry) => entry.key)
        report(total)
        break
      }
      if (readonlyLocked()) {
        task.stoppedByReadonly = true
        task.notExecuted = task.items.slice(i).map((entry) => entry.key)
        report(total)
        break
      }

      /*
       * 不带替换目标的 rename 行不发请求，直接记成功；
       * 其余逐键派发，并在每个请求前重新检查最新保护状态。
       */
      let res: Awaited<ReturnType<typeof api.memcached.remove>>
      try {
        if (task.action === 'delete') {
          res = await api.memcached.remove(connIdNow, item.key)
        } else if (task.action === 'ttl') {
          res = await api.memcached.touch(connIdNow, item.key, task.ttlSeconds)
        } else {
          const next = renamedKey(item.key, task.renameFrom, task.renameTo)
          if (next === item.key) {
            succeeded.push(item.key)
            report(i + 1)
            continue
          }
          res = await api.memcached.rename(connIdNow, item.key, next)
        }
      } catch {
        /* 传输异常：请求是否生效无法确认 → 结果未知；保护若已开启则当前键未派发 */
        if (readonlyLocked()) {
          task.stoppedByReadonly = true
          task.notExecuted = task.items.slice(i).map((entry) => entry.key)
          report(total)
          break
        }
        unknown.push(item.key)
        report(i + 1)
        continue
      }

      if (!res.ok) {
        /* 主进程/模拟守卫在发送前拒绝，或 IPC 层失败无明确答复 */
        if (res.code === 'readonly-protected' || readonlyLocked()) {
          task.stoppedByReadonly = true
          task.notExecuted = task.items.slice(i).map((entry) => entry.key)
          report(total)
          break
        }
        unknown.push(item.key)
        report(i + 1)
        continue
      }
      if (!res.data.ok) {
        /* 服务端明确拒绝：确定失败（不是未知），原因保留供查看 */
        failed.push({
          key: item.key,
          reason:
            res.data.message ??
            (task.action === 'delete'
              ? t('common.deleteFailed')
              : task.action === 'ttl'
                ? t('session.failedSetTtl')
                : t('common.renameFailed')),
        })
      } else {
        succeeded.push(item.key)
      }
      report(i + 1)
    }

    task.running = false
    if (state.activeId !== connIdNow) return

    if (task.succeeded.length) {
      if (state.selectedKey && task.succeeded.includes(state.selectedKey)) {
        clearSelectedValue()
      }
      /*
       * 只广播一次：键栏收到通知会整页重枚举，
       * 在循环里逐键发会让 1000 条任务触发 1000 次 metadump。
       */
      emitMcKeysChanged(connIdNow)
    }

    if (task.failed.length) {
      notify('err', bulkFailureSummary(task.action, task.failed.length))
    } else if (task.stoppedByReadonly) {
      notify('err', t('bulkOpsPanel.stoppedByReadonly'))
    } else if (task.unknown.length) {
      notify('err', t('bulkOpsPanel.unknownHint'))
    } else if (!task.cancelled && task.succeeded.length) {
      notify('ok', resultSummary(task))
    }
    if (task.succeeded.length || task.failed.length || task.unknown.length) signalActivity({ connectionId: connIdNow, engine })
  }

  function cancelMcBulkTask(): void {
    if (state.mcBulkTask?.running) state.mcBulkTask.cancelled = true
    else state.mcBulkTask = null
  }

  function closeMcBulkTask(): void {
    if (state.mcBulkTask?.running) return
    state.mcBulkTask = null
  }

  async function saveValue(
    key: string,
    type: KeyValue['type'],
    payload: string | string[] | Record<string, string>,
    ttlSeconds?: number,
    isNew = false,
    expected?: string,
  ): Promise<boolean> {
    if (!state.activeId) return false
    const { activeId, activeDb } = state
    try {
      const write = (old?: string) => api.redis.setValue(activeId, key, type, payload, ttlSeconds, isNew, old, activeDb)
      let res = await write(expected)
      const stillHere = () => state.activeId === activeId && state.activeDb === activeDb && state.selectedKey === key
      if (res.ok && res.data.conflict && typeof expected === 'string' && typeof payload === 'string' && stillHere()) {
        const latest = await api.redis.value(activeId, key, undefined, activeDb)
        if (latest.ok && latest.data.type === 'string' && latest.data.nextCursor == null &&
          typeof latest.data.value === 'string' && stillHere()) {
          const current = latest.data.value
          if (!await reviewConflict(askConfirm, { id: activeId, db: activeDb, key }, expected, current, payload) || !stillHere()) return false
          res = await write(current)
        }
      }
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('common.saveFailed'))
      notify('ok', res.data.message ?? t('common.saved'))
      // 保存后不重置键列表，也不抢回用户刚切走的页签。
      if (state.activeId === activeId && state.activeDb === activeDb && state.selectedKey === key) {
        await refreshSelected({ silent: true })
      }
      return true
    } catch (error) {
      failure(error, t('common.saveFailed'))
      return false
    }
  }

  async function setTtl(key: string, seconds: number): Promise<void> {
    if (!state.activeId) return
    try {
      const { activeDb, activeId } = state
      const res = await api.redis.setTtl(activeId, key, seconds, activeDb)
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('session.failedSetTtl'))
      if (state.activeDb !== activeDb || state.activeId !== activeId) return
      notify('ok', res.data.message ?? t('session.ttlUpdated'))
      syncPatch(key, (entry) => ({
        ...entry,
        ttl: seconds > 0 ? seconds : -1,
        ttlAt: Date.now(),
      }))
      if (state.selectedKey === key) await refreshSelected({ silent: true })
    } catch (error) {
      failure(error, t('session.failedSetTtl'))
    }
  }

  async function renameKey(key: string, newKey: string): Promise<boolean> {
    const { activeId, activeDb } = state
    if (!activeId || !newKey || newKey === key || blocksKeyChange(notify, activeId, [key, newKey], activeDb)) return false
    try {
      const res = await api.redis.rename(activeId, key, newKey, activeDb)
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('common.renameFailed'))
      if (state.activeId !== activeId || state.activeDb !== activeDb) return false
      notify('ok', t('common.renamed'))
      const selected = state.selectedKey
      await refreshKeys()
      if (state.activeId !== activeId || state.activeDb !== activeDb) return false
      if (selected === key && (!state.selectedKey || state.selectedKey === key)) await selectKey(newKey)
      return true
    } catch (error) {
      failure(error, t('common.renameFailed'))
      return false
    }
  }

  /* ---------------------------------------------------------------- 收藏 */

  async function loadFavorites(): Promise<void> {
    if (!state.activeId) {
      state.favorites = []
      return
    }
    const connIdNow = state.activeId
    const seq = ++favoritesSeq
    try {
      const res = await api.favorites.list(connIdNow)
      if (seq !== favoritesSeq) return
      if (!res.ok) throw new Error(res.error)
      if (state.activeId !== connIdNow) return
      state.favorites = res.data
    } catch (error) {
      if (seq === favoritesSeq && state.activeId === connIdNow) failure(error, t('favorites.failedLoad'))
    }
  }

  async function toggleFavorite(key: string): Promise<void> {
    if (!state.activeId) return
    const db = state.activeDb
    const wasFavorited = state.favorites.some((entry) => entry.key === key && entry.db === db)
    try {
      const res = await api.favorites.toggle(state.activeId, db, key)
      if (!res.ok) throw new Error(res.error)
      state.favorites = res.data
      notify('ok', t(wasFavorited ? 'favorites.removed' : 'favorites.added', { key }))
    } catch (error) {
      failure(error, t('favorites.failedToggle'))
    }
  }

  async function removeFavorite(entry: FavoriteEntry): Promise<void> {
    if (!state.activeId) return
    try {
      const res = await api.favorites.remove(state.activeId, entry.db, entry.key)
      if (!res.ok) throw new Error(res.error)
      state.favorites = res.data
      notify('ok', t('favorites.removed', { key: entry.key }))
    } catch (error) {
      failure(error, t('favorites.failedToggle'))
    }
  }

  async function clearFavorites(): Promise<void> {
    if (!state.activeId) return
    try {
      const res = await api.favorites.clear(state.activeId)
      if (!res.ok) throw new Error(res.error)
      state.favorites = []
      notify('ok', t('favorites.cleared'))
    } catch (error) {
      failure(error, t('favorites.failedToggle'))
    }
  }

  /** 打开收藏：先核实键存在；跨库时切库后再选中 */
  async function openFavorite(entry: FavoriteEntry): Promise<void> {
    if (!state.activeId) return
    const connIdNow = state.activeId
    if (engine === 'memcached') {
      /* Memcached 没有库与独立的元信息查询：交给值区按 selectedKey 自行读取 */
      markSelected(entry.key)
      return
    }
    const navigation = ++navigationSeq
    const current = () => navigation === navigationSeq && state.activeId === connIdNow
    try {
      const res = await api.redis.lookupKey(connIdNow, entry.key, entry.db)
      if (!current()) return
      if (!res.ok) throw new Error(res.error)
      if (!res.data) {
        notify('err', t('favorites.invalidKey', { key: entry.key }))
        return
      }
      if (entry.db !== state.activeDb) await navigateDb(entry.db, navigation)
      if (current() && state.activeDb === entry.db && !state.keysReadError) await selectKey(entry.key)
    } catch (error) {
      if (current()) failure(error, t('session.failedLoadKeyValue'))
    }
  }

  /**
   * 按条目自带的库号删除键（收藏页用）。
   *
   * 与 deleteKeys 的区别：显式带 db，不依赖连接当前库；确认框由调用方按收藏
   * 条目自带的元信息（库 / 类型 / 过期）来建 —— 收藏页的键可能不在当前库，
   * state.keys 里查不到它的元信息。
   *
   * 只有删的是当前库的键时才同步本地列表：跨库删除时同名键在当前库可能仍然
   * 存在，从列表里抹掉会让人以为它没了。
   */
  async function removeKeyInDb(key: string, db: number): Promise<boolean> {
    if (!state.activeId) return false
    const connIdNow = state.activeId
    try {
      if (blocksKeyChange(notify, connIdNow, [key], db)) return false
      const res = await api.redis.remove(connIdNow, [key], db)
      if (!res.ok) throw new Error(res.error)
      if (state.activeId !== connIdNow) return true
      if (db === state.activeDb) {
        syncRemove([key])
        if (state.selectedKey === key) {
          clearSelectedValue()
        }
      }
      await loadDatabases()
      return true
    } catch (error) {
      failure(error, t('common.deleteFailed'))
      return false
    }
  }

  /**
   * 收藏条目随改名迁移：旧名移除、新名补上（目标已是收藏时保持不动）。
   *
   * Redis 与 Memcached 两条重命名路径共用 —— 收藏按「库号 + 键名」存条目，
   * 改完名不迁移的话，收藏页会多出一条永远失效的旧记录，而新键名不在收藏里。
   */
  async function moveFavorite(key: string, newKey: string, db: number): Promise<boolean> {
    if (!state.activeId) return false
    const connIdNow = state.activeId
    const wasFavorited = state.favorites.some((entry) => entry.key === key && entry.db === db)
    if (!wasFavorited) return true
    try {
      const removed = await api.favorites.remove(connIdNow, db, key)
      if (!removed.ok) throw new Error(removed.error)
      let list = removed.data
      if (!list.some((entry) => entry.key === newKey && entry.db === db)) {
        const added = await api.favorites.toggle(connIdNow, db, newKey)
        if (!added.ok) throw new Error(added.error)
        list = added.data
      }
      if (state.activeId === connIdNow) state.favorites = list
      return true
    } catch (error) {
      failure(error, t('favorites.failedToggle'))
      return false
    }
  }

  /**
   * 按条目自带的库号重命名键（收藏页用）。
   *
   * 与 renameKey 的区别：显式带 db，不依赖连接当前库（收藏项可能不在当前库）；
   * 收藏条目随改名迁移。只有改的是当前库的键时才刷新列表与选中态 ——
   * 跨库改名的键不在当前列表里，重扫当前库是多余的往返。
   */
  async function renameKeyInDb(key: string, newKey: string, db: number): Promise<boolean> {
    if (!state.activeId) return false
    const target = newKey
    if (!target || target === key || blocksKeyChange(notify, state.activeId, [key, target], db)) return false
    const connIdNow = state.activeId
    try {
      const res = await api.redis.rename(connIdNow, key, target, db)
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('common.renameFailed'))
      if (state.activeId !== connIdNow) return true
      await moveFavorite(key, target, db)
      if (db === state.activeDb) {
        await loadKeys(true)
        await selectKey(target)
      } else {
        notify('ok', t('common.renamed'))
      }
      return true
    } catch (error) {
      failure(error, t('common.renameFailed'))
      return false
    }
  }

  /**
   * 按条目自带的库号设置 TTL（收藏页用）。
   *
   * 与 setTtl 的区别同上：显式带 db，不依赖连接当前库；
   * 跨库改 TTL 时不动当前列表与值区（同名键在当前库可能另有一份）。
   */
  async function setTtlInDb(key: string, seconds: number, db: number): Promise<boolean> {
    if (!state.activeId) return false
    const connIdNow = state.activeId
    try {
      const res = await api.redis.setTtl(connIdNow, key, seconds, db)
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('session.failedSetTtl'))
      if (state.activeId !== connIdNow) return true
      notify('ok', res.data.message ?? t('session.ttlUpdated'))
      if (db === state.activeDb) {
        syncPatch(key, (entry) => ({
          ...entry,
          ttl: seconds > 0 ? seconds : -1,
          ttlAt: Date.now(),
        }))
        if (state.selectedKey === key) await selectKey(key)
      }
      return true
    } catch (error) {
      failure(error, t('session.failedSetTtl'))
      return false
    }
  }

  async function runCli(command: string): Promise<void> {
    const trimmed = command.trim()
    if (!trimmed || !state.activeId) return
    if (/^select\s+/i.test(trimmed)) {
      const pending = confirmDiscard(askConfirm, { ids: [connId], db: state.activeDb })
      if (pending && !await pending) return
    }
    /* 回显打码：AUTH/HELLO AUTH 的密码不进会话日志（与持久化历史同一规则）。
       下发仍用原文 —— 打码只影响展示与落盘，不影响执行。 */
    state.cliEntries.push({ kind: 'input', text: redactCliSecrets(trimmed), at: Date.now() })
    state.cliRunning = true
    try {
      const res = await api.redis.cli(state.activeId, trimmed)
      if (!res.ok) throw new Error(res.error)
      const { output, error, costMs, db } = res.data
      if (error) state.cliEntries.push({ kind: 'error', text: error, costMs, at: Date.now() })
      else state.cliEntries.push({ kind: 'output', text: output, costMs, at: Date.now() })

      /*
       * CLI 切库（SELECT / SWAPDB）后同步界面库选择器。
       * 不同步的话：连接实际已在 db2，界面上还显示 db0，
       * 键列表、库计数、后续操作全部错位。
       */
      if (db !== undefined) { navigationSeq++; changeDb(db) }

      /*
       * 非只读命令（含 SELECT）后刷新键列表与库计数：
       * 让"CLI 写入的数据"立即出现在界面上，而不是要用户手点重扫。
       */
      if (!error && !isReadonlyCliCommand(trimmed)) {
        void loadKeys(true)
        void loadDatabases()
      }
    } catch (error) {
      state.cliEntries.push({ kind: 'error', text: error instanceof Error ? error.message : t('session.executionFailed'), at: Date.now() })
    } finally {
      state.cliRunning = false
    }
  }

  function clearCli(): void {
    state.cliEntries.splice(0, state.cliEntries.length)
  }

  /** 会话级全库搜索的竞态令牌（与全局解耦，各标签互不干扰） */
  let remoteSearchSeq = 0

  /**
   * 精确匹配的键名已知：不再全库 SCAN，直接单键查询短路（见 searchKeysAll 开头）。
   */
  async function searchKeysAll(keyword: string): Promise<void> {
    if (!state.activeId) return
    const kw = keyword.trim()
    if (!kw) return

    const seq = ++remoteSearchSeq
    const connIdNow = state.activeId
    const db = state.activeDb
    state.remoteKeys = []
    state.remoteSearch = { keyword: kw, scanning: true, done: false, capped: false, found: 0 }
    deps.bindSearchProgress()

    try {
      /*
       * 精确模式短路：键名已知，单键 TYPE/TTL 一次往返即可命中（O(N)→O(1)），
       * 不必全库 SCAN。键名原样传，无 glob 转义 —— 这不是 MATCH 模式。
       */
      if (state.keyFilterExact) {
        const res = await api.redis.lookupKey(connIdNow, kw, db)
        if (seq !== remoteSearchSeq) return
        if (!res.ok) throw new Error(res.error)
        if (res.data) state.remoteKeys.push({ ...res.data, ttlAt: Date.now() })
        state.remoteSearch = {
          keyword: kw,
          scanning: false,
          done: true,
          capped: false,
          found: state.remoteKeys.length,
        }
        return
      }

      /*
       * 模糊模式：SCAN 循环整体下沉主进程（redis:searchAll）——
       * 旧实现渲染层逐批调 scan IPC，主进程每批都对匹配键做 TYPE/TTL
       * pipeline（批数 × 往返）；现在主进程循环内只取键名（砍逐批
       * TYPE/TTL），结束后对结果集（≤ 全局设置 searchResultLimit）一次
       * 批量元信息。上限由主进程按全局设置钳制，渲染层不再传常量。
       * 进度由主进程逐批推送（bindSearchProgress 更新 found）。
       */
      const res = await api.redis.searchAll(connIdNow, {
        db,
        match: `*${kw}*`,
      })
      if (!res.ok) throw new Error(res.error)
      /*
       * 令牌失效分两种：
       *   - 新一轮搜索 / 数据集切换（seq 变化）→ 丢弃结果（return）；
       *   - 用户停止（stopRemoteSearch 不再递增 seq，改走主进程取消令牌）
       *     → cancelled 结果照常接受，保留「已找到的部分」。
       */
      if (seq !== remoteSearchSeq) return
      state.remoteKeys = stampKeys(res.data.keys)
      state.remoteSearch = {
        keyword: kw,
        scanning: false,
        done: true,
        capped: res.data.capped,
        found: res.data.keys.length,
      }
    } catch (error) {
      if (seq !== remoteSearchSeq) return
      state.remoteSearch = null
      state.remoteKeys = []
      failure(error, t('session.searchAllDatabasesFailed'))
    }
  }

  /** 显式全库搜索（查询图标 / 回车）：扫当前 db 全部键名，匹配语义随精确开关 */
  function searchCurrentDb(): void {
    const kw = state.keyFilter.trim()
    if (!kw) return
    void searchKeysAll(kw)
  }

  /**
   * 手动停止：通知主进程取消在途扫描（递增主进程令牌，循环下一批即停），
   * 本地立即结束扫描态；已找到的部分由 searchAll 的 cancelled 返回值补齐。
   */
  function stopRemoteSearch(): void {
    if (state.activeId) void api.redis.searchCancel(state.activeId)
    if (state.remoteSearch?.scanning) {
      state.remoteSearch = { ...state.remoteSearch, scanning: false, done: true, capped: false }
    }
  }

  /**
   * 本地筛选。
   * 区分大小写：与 Redis SCAN MATCH（以及整个 Redis 键空间）的语义一致。
   * 曾用 toLowerCase 做不区分匹配，但远程 MATCH 天然区分大小写，
   * 两套结果不一致会造成「本地搜得到、全库搜不到」的错觉。
   */
  function filteredKeys(): RedisKeyItem[] {
    const keyword = state.keyFilter.trim()
    if (!keyword) return state.keys
    if (state.keyFilterExact) return state.keys.filter((item) => item.key === keyword)
    return state.keys.filter((item) => item.key.includes(keyword))
  }

  /*
   * 输入与数据集变化只负责「清掉过期的远程结果」，不发起搜索：
   *   - keyFilter 变化（继续输入）—— 旧词的全库结果已无意义，
   *     取消在途扫描、回到本地即时筛选；
   *   - keysDataset 变化（切库 / 改匹配模式 / 换连接）—— 旧库的结果
   *     不能混进新库的界面。
   * 刷新 / 保存键不会改 keysDataset，远程结果得以保留。
   *
   * 移植说明：Vue 用 watch；React 版由 KeyBrowser 在输入框 onChange 与
   * 数据集变化处调用 resetRemoteSearch()，行为一致且没有隐式副作用。
   */
  function resetRemoteSearch(): void {
    remoteSearchSeq++
    state.remoteSearch = null
    state.remoteKeys = []
  }

  /**
   * 精确开关切换：正处于全库结果态时用新语义自动重搜
   * （用户已明确表达过「要搜全库」，开关只改匹配方式）；
   * 非远程态不做任何事 —— 本地筛选是纯函数，自动响应。
   */
  function setKeyFilterExact(value: boolean): void {
    state.keyFilterExact = value
    const kw = state.keyFilter.trim()
    if (state.remoteSearch && kw) void searchKeysAll(kw)
  }

  /**
   * 会话销毁（关标签 / 断开）：
   * - activeId 置 null：所有「固定连接再比对」的循环与守卫自动失效，
   *   在途请求回来后写的是孤儿 state（无人渲染），且不会再发新请求；
   * - 批量任务标记取消；CLI 运行态复位；
   * - 令牌递增，作废在途搜索。
   */
  function dispose(): void {
    /* 在途批量操作通知主进程停下（先取 id，activeId 随后置 null） */
    stopBulkProgress?.()
    if (state.bulkTask?.running && state.activeId) {
      void api.redis.bulkCancel(state.activeId)
    }
    valueLoadSeq++
    scanSeq++
    state.activeId = null
    if (state.bulkTask?.running) state.bulkTask.cancelled = true
    if (state.mcBulkTask?.running) state.mcBulkTask.cancelled = true
    state.cliRunning = false
    remoteSearchSeq++
  }

  /*
   * 登记 store 句柄：组件按「本会话」订阅、并需要拿到真实 store 做写入代理。
   *
   * 不能挂在 state 上 —— state 是 Proxy，挂只读不可配置属性后，
   * 经代理读取会触发引擎 invariant 校验（'get' on proxy: property is
   * a read-only and non-configurable data property…），整个渲染崩掉。
   * 改用 WeakMap 登记：对象身份为键、无属性语义，天然绕过 Proxy 陷阱。
   */
  registerSessionHolder(state, stateHolder)

  return {
    state,
    globals: {
      ready: false,
      envLabel: '',
      connections: [],
      toast: null,
      confirm: null,
      tabs: [],
      activeTabId: null,
    },
    currentDbKeys,
    filteredKeys,
    loadDatabases,
    loadServerInfo,
    loadKeys,
    loadMore,
    loadAll,
    refreshKeys,
    switchDb,
    selectKey,
    markSelected,
    refreshSelected,
    loadMoreValue,
    readWholeValue,
    dropElementLocally,
    insertElementLocally,
    replaceElementLocally,
    renameFieldLocally,
    deleteKeys,
    openBulkTask,
    runBulkTask,
    cancelBulkTask,
    closeBulkTask,
    openMcBulkTask,
    runMcBulkTask,
    cancelMcBulkTask,
    closeMcBulkTask,
    saveValue,
    setTtl,
    renameKey,
    loadFavorites,
    toggleFavorite,
    removeFavorite,
    clearFavorites,
    openFavorite,
    removeKeyInDb,
    renameKeyInDb,
    setTtlInDb,
    moveFavorite,
    runCli,
    clearCli,
    stopRemoteSearch,
    searchCurrentDb,
    resetRemoteSearch,
    setKeyFilterExact,
    notify,
    askConfirm,
    dispose,
  } as RedisSessionApi & { resetRemoteSearch: () => void; setKeyFilterExact: (v: boolean) => void }
}

export type ExtendedSessionApi = ReturnType<typeof createSession>
