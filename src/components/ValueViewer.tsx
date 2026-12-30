import { ForegroundContext } from '@/hooks/useForeground'
import { useContext } from 'react'
import { cacheValue } from '@/utils/valueCache'
import { LARGE_TEXT } from '@/utils/jsonWork'
import { runJsonWorker } from '@/utils/jsonWorker'
import { TextReaderDialog } from '@/components/valueViewer/TextReader'
import { scrollBehavior } from '@/utils/motion'
import { CellText } from '@/components/valueViewer/CellText'
import { dataRowHeight } from '@/utils/density'
import { confirmDiscard, useDirtyKeys } from '@/store/valueDrafts'
import { Activity, useEffectEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '@/api'
import { BulkOpsPanel } from '@/components/BulkOpsPanel'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { DialogIcon } from '@/components/DialogIcon'
import { VirtualStringLines } from '@/components/VirtualStringLines'
import { VirtualRows } from '@/components/VirtualRows'
import { FilterBox } from '@/components/FilterBox'
import { LiveTtl } from '@/components/LiveTtl'
import { ServerOverview } from '@/components/ServerOverview'
import { MemcachedOverview } from '@/components/MemcachedOverview'
import { SortIcon } from '@/components/SortIcon'
import { StreamAdminPanel } from '@/components/StreamAdminPanel'
import { ZsetQueryPanel, type ZsetQueryMode } from '@/components/ZsetQueryPanel'
import { ValueActions } from '@/components/ValueActions'
import { MemberMark } from '@/components/valueViewer/MemberMark'
import { timestampHint } from '@/components/valueViewer/TimestampHint'
import { ValueDialogs } from '@/components/valueViewer/ValueDialogs'
import { AutoRefreshSwitch, ReadIssue, RowMenuMask, SkeletonValue } from '@/components/valueViewer/ValueViewerBits'
import { ValueFormatMenu } from '@/components/ValueFormatMenu'
import { ValueFormatView } from '@/components/ValueFormatView'
import { useValueFormats } from '@/hooks/useValueFormats'
import { tipProps } from '@/components/tip'
import { buildLineView } from '@/hooks/valueEditor/shared'
import { useHashEditor } from '@/hooks/valueEditor/hash'
import { useListEditor } from '@/hooks/valueEditor/list'
import { useSetEditor } from '@/hooks/valueEditor/set'
import { useStreamEditor } from '@/hooks/valueEditor/stream'
import { useStringEditor } from '@/hooks/valueEditor/string'
import { useZsetEditor } from '@/hooks/valueEditor/zset'
import { useI18n } from '@/i18n'
import type { MsgKey } from '@shared/i18n'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import { useSessionStore } from '@/hooks/useSessionStore'
import { settingsHolder, useSettings } from '@/services/settings'
import { clampValueAutoRefreshSec } from '@shared/settings-bounds'
import { useTabBlur } from '@/hooks/useTabBlur'
import { formatBytes, formatScore, formatTtl, prettyJson, remainingTtl, ttlRecheckDelay, ttlTone, utf8Bytes } from '@/utils/format'
import { resolveCapabilities } from '@/utils/redisCapability'
import { copyText } from '@/utils/clipboard'
import type { KeyValue, ZsetEntry, ZsetOrder } from '@shared/types'
import { VALUE_PAGE_SIZE, VALUE_PAGE_MAX } from '@shared/limits'
import {
  checkFullExportable,
  countValueRecords,
  exportFileName,
  type TransferAction,
  type TransferOutcome,
  type TransferScope,
} from '@/utils/valueTransfer'
import {
  handleTransferAbort,
  partialReasonText,
  transferCopyText,
  transferExportText,
} from '@/hooks/valueEditor/transfer'

/** 支持搜索的类型：含多个元素的容器按行过滤 */
const SEARCHABLE_TYPES = ['hash', 'list', 'set', 'zset', 'stream']

/** 虚拟滚动的稳定取键函数（模块级：避免每次渲染触发窗口重算） */
const keyByField = (row: { field: string }): string => row.field
const keyByIndex = (row: { index: number }): number => row.index

const DEFAULT_COL_WIDTH: Record<'hash' | 'zset', { field: number; value: number }> = {
  hash: { field: 200, value: 420 },
  zset: { field: 240, value: 160 },
}

/** 列宽约束：过窄内容不可读，过宽会挤掉后续列 */
const COL_MIN = 80
const COL_MAX = 900

/** 操作（含时间提示）与列间距；与 .pair-row 的栅格同步。 */
const FIXED_COLS = 108 + 3
const HASH_TTL_COL = 76 + 1
const SCORE_MIN = 124

/** TTL 常用值已随弹窗拆至 valueViewer/ValueDialogs */

/** 行内操作图标（与 Vue 版逐一对应，路径原样保留） */
const ICON_COPY = (
  <>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
  </>
)
const ICON_EDIT = <path d="M11.2 2.6a1.6 1.6 0 0 1 2.2 2.2l-6.6 6.6-2.9.7.7-2.9z" />
const ICON_DELETE = <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8" />
const ICON_TEXT = <path d="M3 3.5h10M3 7h10M3 10.5h6" />
const ICON_EYE = (
  <>
    <path d="M1.5 8S3.9 3.8 8 3.8 14.5 8 14.5 8 12.1 12.2 8 12.2 1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </>
)

/**
 * 书签名渲染：中间省略（保留头尾），省略号单独包一层。
 * Redis 键的唯一性通常落在尾部（租户 / endpoint / 版本号），只截尾部会切掉
 * 区分度最高的那一段；截断标记单独用三个点并着色，一眼能看出名字没显示全。
 */
function tabLabel(
  text: string,
  t: (key: MsgKey) => string,
  head = 12,
  tail = 8,
): React.ReactNode {
  if (text.length <= head + tail + 1) return text
  return (
    <>
      {text.slice(0, head)}
      <span className="vt-ell" aria-label={t('memcachedValueViewer.nameTruncated')}>
        ...
      </span>
      {text.slice(-tail)}
    </>
  )
}

/**
 * 值查看/编辑区（右侧主面板）。
 *
 * 每个打开的书签各自常驻一个 ValueDetailPane，由 <Activity> 控制显隐：
 * 切走的标签只是隐藏，筛选、排序、编辑草稿与滚动位置全部保留。
 * 值按 key 缓存在本层 —— 切回已读过的标签时先用缓存即时呈现，
 * 同时静默重读一次，避免看到过期数据。
 *
 * 结构：
 *   BulkOpsPanel（批量任务进行中独占）→ 各书签面板 → ServerOverview
 *   未选键时展示 ServerOverview（已连接）或占位提示。
 */
export function ValueViewer() {
  const { state, activeConnection, selectKey, markSelected, askConfirm } = useRedis()
  /* 订阅：书签条、键列表与选中值都来自会话 store */
  useObservable(useSessionStore())
  const { t } = useI18n()

  // 页签顺序由会话维护，缓存仅保留在当前视图中。
  const dirty = useDirtyKeys(state.activeId, state.activeDb)
  function guardKeys(keys: string[]) {
    return confirmDiscard(askConfirm, { ids: [state.activeId ?? ''], db: state.activeDb, keys })
  }
  const openTabs = state.openKeyTabs
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [tabMenuOpen, setTabMenuOpen] = useState(false)
  const [tabQuery, setTabQuery] = useState('')
  const [tabArrows, setTabArrows] = useState({ left: false, right: false })
  const [tabHover, setTabHover] = useState<{
    key: string
    left: number
    top: number
    side: 'above' | 'below'
    caret: number
  } | null>(null)

  /**
   * 各书签最近一次读到的值。
   * 隐藏标签的数据源：保留自己的最后快照，切回时先行呈现。
   */
  const [tabValues, setTabValues] = useState(() => new Map<string, KeyValue>())

  const tabStripRef = useRef<HTMLDivElement | null>(null)
  const tabMenuInputRef = useRef<HTMLInputElement | null>(null)
  const tabHoverTimer = useRef<number | null>(null)
  const tabConnRef = useRef<string | null>(state.activeId)
  const tabDbRef = useRef(state.activeDb)

  /** store 读到的最新值写入对应书签的缓存（只接受与选中键同名的结果） */
  useEffect(() => {
    const key = state.selectedKey
    const value = state.selectedValue
    if (!key || !value || value.key !== key) return
    setTabValues((prev) => prev.get(key) === value ? prev : cacheValue(prev, value, dirty))
  }, [state.selectedKey, state.selectedValue])

  /** 换库后清理上一库的值缓存，避免同名键显示旧快照。 */
  useEffect(() => {
    if (tabDbRef.current === state.activeDb && tabConnRef.current === state.activeId) return
    tabDbRef.current = state.activeDb
    tabConnRef.current = state.activeId
    setActiveTab(null)
    setTabMenuOpen(false)
    setTabQuery('')
    cancelTabHover()
    setTabValues(new Map())
  }, [state.activeDb, state.activeId])

  /** 外部选键（键列表 / 搜索 / 新建）：打开并激活对应书签 */
  useEffect(() => {
    const key = state.selectedKey
    if (!key) {
      setActiveTab(null)
      return
    }
    // 仅在开始读取或已有快照时切换，快速结束的读取由下方序号处理。
    if (!state.loadingValue && state.selectedValue?.key !== key && !tabValues.get(key)) return
    setActiveTab(key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.selectedKey])

  // 快速读取可能在同一帧结束，使用主动打开序号，静默刷新不切换书签。
  const seenOpenSeq = useRef(0)
  useEffect(() => {
    if (seenOpenSeq.current === state.valueOpenSeq) return
    seenOpenSeq.current = state.valueOpenSeq
    const key = state.selectedKey
    if (!key) return
    setActiveTab(key)
  }, [state.valueOpenSeq, state.selectedKey])

  /** 关闭书签后丢弃它的缓存，避免下次打开看到旧内容 */
  useEffect(() => {
    setTabValues((prev) => {
      const open = new Set(openTabs)
      const stale = [...prev.keys()].filter((key) => !open.has(key))
      if (!stale.length) return prev
      const next = new Map(prev)
      for (const key of stale) next.delete(key)
      return next
    })
  }, [openTabs])

  useEffect(() => {
    if (tabMenuOpen) tabMenuInputRef.current?.focus()
  }, [tabMenuOpen])

  useEffect(() => {
    if (!tabMenuOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setTabMenuOpen(false)
        setTabQuery('')
        cancelTabHover()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tabMenuOpen])

  useEffect(
    () => () => {
      if (tabHoverTimer.current) window.clearTimeout(tabHoverTimer.current)
    },
    [],
  )

  /** 页面滚动 / 窗口变化时收起悬停卡，避免卡片悬在旧位置 */
  useEffect(() => {
    const cancel = (): void => cancelTabHover()
    window.addEventListener('scroll', cancel, true)
    window.addEventListener('resize', cancel)
    return () => {
      window.removeEventListener('scroll', cancel, true)
      window.removeEventListener('resize', cancel)
    }
  }, [])

  /** 滚轮 → 横向滚动 + 容器尺寸变化时刷新箭头可用态 */
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return
    const onWheel = (event: WheelEvent): void => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY
    }
    strip.addEventListener('wheel', onWheel, { passive: false })
    const observer = new ResizeObserver(() => syncTabArrows())
    observer.observe(strip)
    syncTabArrows()
    return () => {
      strip.removeEventListener('wheel', onWheel)
      observer.disconnect()
    }
  }, [activeConnection, openTabs.length])

  /** 激活标签滚进可视区：只动横向，不带动整页滚动 */
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return
    syncTabArrows()
    if (activeTab === null) return
    const target = Array.from(strip.children).find(
      (child) => (child as HTMLElement).dataset.vtab === activeTab,
    ) as HTMLElement | undefined
    if (!target) return
    /*
     * 用视口坐标换算滚动位置：offsetLeft 的参照物是最近的定位祖先
     * （.viewer-tabs，包含「详情」和箭头），直接拿来滚会多滚一截，
     * 把标签开头切掉。
     */
    const rect = target.getBoundingClientRect()
    const stripRect = strip.getBoundingClientRect()
    const left = rect.left - stripRect.left + strip.scrollLeft
    const right = left + rect.width
    if (left < strip.scrollLeft) {
      strip.scrollTo({ left: left - 2, behavior: scrollBehavior() })
    } else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: right - strip.clientWidth + 2, behavior: scrollBehavior() })
    }
  }, [activeTab, openTabs])

  function syncTabArrows(): void {
    const strip = tabStripRef.current
    if (!strip) {
      setTabArrows({ left: false, right: false })
      return
    }
    const left = strip.scrollLeft > 1
    const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
    setTabArrows((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }

  function scrollTabs(direction: -1 | 1): void {
    const strip = tabStripRef.current
    if (!strip) return
    strip.scrollBy({ left: direction * Math.max(88, strip.clientWidth * 0.72), behavior: scrollBehavior() })
  }

  const keysByName = useMemo(() => new Map(state.keys.map(item => [item.key, item])), [state.keys])

  /** 书签的元信息（类型 / TTL / 内存）：优先取缓存值，其次键列表 */
  function tabMeta(key: string): { key: string; type: KeyValue['type']; ttl: number; ttlAt?: number; size?: number } | null {
    const current = tabValues.get(key) ?? null
    const item = keysByName.get(key)
    if (item) {
      /* 扫描结果通常不带 size，已打开的那个键可以用值里的真实占用补上 */
      if (item.size == null && current?.size != null) {
        return { key, type: item.type, ttl: item.ttl, ttlAt: item.ttlAt, size: current.size }
      }
      return item
    }
    if (current) {
      return {
        key,
        type: current.type,
        ttl: current.ttl,
        ttlAt: state.selectedKey === key ? state.selectedValueAt ?? undefined : undefined,
        size: current.size,
      }
    }
    return null
  }

  /** 切换书签：有缓存先静默重读（内容即时可见），没有则走骨架屏读取 */
  function openTabValue(key: string): void {
    if (state.selectedKey === key) {
      /* 已选中但没有内容时补一次读取 */
      if (!tabValues.get(key) && !state.loadingValue) void selectKey(key)
      return
    }
    const cached = tabValues.get(key)
    /*
     * 按缓存里已加载的条数重读，但只有真的超过一页才沿用：
     * 大 key 翻过几页后切走再切回，若按默认首页读取，已加载的后续页会凭空消失；
     * 反过来，小 key 若无条件按「缓存里的条数」读，切回时就只读回那几条，
     * 新增的元素扫不到 —— 与 session.refreshSelected 是同一类问题。
     */
    const loaded = cached
      ? Array.isArray(cached.value)
        ? cached.value.length
        : cached.value && typeof cached.value === 'object'
          ? Object.keys(cached.value).length
          : 0
      : 0
    const limit = loaded > VALUE_PAGE_SIZE ? loaded : undefined
    const order = cached?.type === 'zset' ? (cached.order ?? 'desc') : undefined
    void selectKey(
      key,
      cached ? { silent: true, limit, ...(order ? { order } : {}) } : undefined,
    )
  }

  function activateTab(key: string): void {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    setActiveTab(key)
    openTabValue(key)
  }

  function showDetailTab(): void {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    setActiveTab(null)
    markSelected(null)
  }

  /** 关闭书签：关的是当前项就切到邻近项，全关则回详情 */
  async function closeTab(key: string): Promise<void> {
    const pending = guardKeys([key])
    if (pending && !await pending) return
    cancelTabHover()
    const index = openTabs.indexOf(key)
    const next = openTabs[index + 1] ?? openTabs[index - 1] ?? null
    const rest = openTabs.filter((item) => item !== key)
    state.openKeyTabs = rest
    if (!rest.length) {
      setTabMenuOpen(false)
      setTabQuery('')
    }
    if (activeTab !== key) return
    if (next && rest.includes(next)) {
      setActiveTab(next)
      openTabValue(next)
    } else {
      setActiveTab(null)
      markSelected(null)
    }
  }

  /** 更多菜单的批量关闭：详情页时视为“没有当前键”，关闭全部 */
  async function runTabBulk(action: 'others' | 'right' | 'all'): Promise<void> {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    const index = activeTab === null ? -1 : openTabs.indexOf(activeTab)
    const pending = guardKeys(action === 'all' || index < 0 ? openTabs
      : action === 'others' ? openTabs.filter((key) => key !== activeTab) : openTabs.slice(index + 1))
    if (pending && !await pending) return
    if (action === 'all' || activeTab === null || index < 0) {
      state.openKeyTabs = []
      setActiveTab(null)
      markSelected(null)
      return
    }
    if (action === 'others') {
      state.openKeyTabs = [activeTab]
      return
    }
    state.openKeyTabs = openTabs.slice(0, index + 1)
  }

  function cancelTabHover(): void {
    if (tabHoverTimer.current) {
      window.clearTimeout(tabHoverTimer.current)
      tabHoverTimer.current = null
    }
    setTabHover(null)
  }

  /** 悬停 90ms 后展示统计卡：带卡片尺寸的视口内钳制 */
  function queueTabHover(key: string, el: HTMLElement): void {
    cancelTabHover()
    if (tabMenuOpen) return
    tabHoverTimer.current = window.setTimeout(() => {
      const rect = el.getBoundingClientRect()
      if (!rect.width) return
      const width = 268
      const left = Math.min(
        Math.max(8, rect.left + rect.width / 2 - width / 2),
        window.innerWidth - width - 8,
      )
      const side: 'above' | 'below' = rect.top > 180 ? 'above' : 'below'
      setTabHover({
        key,
        left,
        top: side === 'above' ? rect.top - 8 : rect.bottom + 8,
        side,
        caret: Math.min(Math.max(14, rect.left + rect.width / 2 - left), width - 14),
      })
    }, 90)
  }

  /** 重命名成功：书签、激活项与悬停卡一起迁到新键名 */
  function handleKeyRenamed(from: string, to: string): void {
    state.openKeyTabs = Array.from(new Set(state.openKeyTabs.map((key) => (key === from ? to : key))))
    setActiveTab((prev) => (prev === from ? to : prev))
    setTabHover((prev) => (prev?.key === from ? { ...prev, key: to } : prev))
    setTabValues((prev) => {
      if (!prev.has(from)) return prev
      const next = new Map(prev)
      next.delete(from)
      return next
    })
  }

  /*
   * 书签渲染取当前连接的数据。
   * 连接刚切换、effect 尚未跑完的这一帧里 tabConnRef 还是旧 id ——
   * 此时宁可先不显示标签，也绝不把上一个连接的键画到新连接上。
   */
  const tabsReady = tabConnRef.current === state.activeId && tabDbRef.current === state.activeDb
  const shownTabs = tabsReady ? openTabs : []
  const shownActive = tabsReady ? activeTab : null
  const tabKeyword = tabQuery.trim().toLowerCase()
  const visibleTabs = tabKeyword
    ? openTabs.filter((key) => key.toLowerCase().includes(tabKeyword))
    : openTabs
  const bulkActive = !!state.bulkTask && !!state.activeId
  const activeValue = shownActive === null ? null : tabValues.get(shownActive) ?? null
  const activeError = shownActive !== null && state.selectedKey === shownActive && state.valueReadError?.key === shownActive
  const activeLoading =
    shownActive !== null && state.loadingValue && state.selectedKey === shownActive
  // 首次读取或缓存回收后重读失败也要留在当前页，展示错误与重试入口。
  const overviewActive =
    !!activeConnection && !bulkActive && (shownActive === null || (!activeLoading && !activeValue && !activeError))
  const hoverMeta = tabHover ? tabMeta(tabHover.key) : null
  const hoverValue = tabHover ? tabValues.get(tabHover.key) ?? null : null

  return (
    <section className="viewer s-value-viewer">
      {/*
        批量操作面板：必须有连接才显示。
        除了 store 在断开时会清理 bulkTask，这里再加一道渲染层的保险 ——
        面板里的「执行 / 取消」都依赖 activeId，无连接时露出来就是个死界面。
      */}
      {bulkActive ? <BulkOpsPanel /> : null}

      {/*
        近期书签各自保活。预算内的隐藏书签不卸载，筛选、排序、列宽、
        滚动位置与编辑草稿都留在各自的实例里。
      */}
      {shownTabs.map((key) => {
        const isActive = !bulkActive && !overviewActive && shownActive === key
        const cached = tabValues.get(key) ?? null
        // 回收时一并卸载隐藏的行、格式化结果和编辑器闭包，避免 React 继续持有快照。
        if (!cached && !isActive && !dirty(key)) return null
        const selectedNow = state.selectedKey === key
        return (
          <Activity key={`${state.activeId}:${key}`} mode={isActive ? 'visible' : 'hidden'}>
            <ValueDetailPane
              onRetry={() => void selectKey(key)}
              readError={selectedNow && state.valueReadError?.key === key ? state.valueReadError.message : undefined}
              value={cached}
              loading={isActive && !cached && state.loadingValue && selectedNow}
              refreshing={
                isActive && !!cached && selectedNow && (state.refreshingValue || state.loadingValue)
              }
              active={isActive}
              onRenamed={handleKeyRenamed}
            />
          </Activity>
        )
      })}

      {overviewActive ? (
        /* 未选中键 / 「详情」标签：服务端概览。按引擎分流，与原分支一致 */
        activeConnection!.engine === 'memcached' ? (
          <MemcachedOverview />
        ) : (
          <ServerOverview />
        )
      ) : null}

      {!activeConnection && !bulkActive ? (
        <div className="blank">
          <div className="blank-inner">
            <span className="blank-badge">Keyper</span>
            <p>{t('valueViewer.selectKeyMiddleListView')}</p>
            <p className="blank-hint">
              {t('valueViewer.browseAllSixTypes')}
            </p>
          </div>
        </div>
      ) : null}

      {/* ---------------- 底部键书签（方案 05）：固定详情 + 横向书签 + 更多 ---------------- */}
      {activeConnection && !bulkActive ? (
        <div className="viewer-tabs" role="tablist" aria-label={t('memcachedValueViewer.openKeys')}>
          <button
            type="button"
            role="tab"
            aria-selected={shownActive === null}
            className={`vt-home${shownActive === null ? ' active' : ''}`}
            onClick={showDetailTab}
            {...tipProps(t('memcachedValueViewer.currentConnectionDetails'))}
          >
            <DialogIcon name="home" size={13} />
            <span>{t('common.details')}</span>
          </button>

          <button
            type="button"
            className="vt-arrow"
            disabled={!tabArrows.left}
            onClick={() => scrollTabs(-1)}
            aria-label={t('common.scrollLeft')}
            {...tipProps(t('common.scrollLeft'))}
          >
            ‹
          </button>

          <div
            className="vt-strip"
            ref={tabStripRef}
            onScroll={syncTabArrows}
            onMouseLeave={cancelTabHover}
          >
            {shownTabs.length === 0 ? (
              <span className="vt-empty">{t('memcachedValueViewer.noKeyOpenSelectOne')}</span>
            ) : (
              shownTabs.map((key) => {
                const meta = tabMeta(key)
                const isActive = shownActive === key
                return (
                  <div
                    key={key}
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={0}
                    data-vtab={key}
                    className={`vt-tab${isActive ? ' active' : ''}`}
                    /* 类型色只在激活顶线与圆点上体现，不给整块标签上色 */
                    style={
                      meta
                        ? ({ '--vt-tc': `var(--badge-${meta.type}-fg)` } as React.CSSProperties)
                        : undefined
                    }
                    onMouseEnter={(event) => queueTabHover(key, event.currentTarget)}
                    onClick={() => activateTab(key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        activateTab(key)
                      }
                    }}
                    onAuxClick={(event) => {
                      if (event.button === 1) {
                        event.preventDefault()
                        closeTab(key)
                      }
                    }}
                  >
                    <span className={`vt-dot${meta ? '' : ' unknown'}`} />
                    {/* 不加 title / tipProps：书签悬停已有统计卡（含完整键名），
                        再挂一层提示会两个气泡叠在一起 */}
                    <span className="vt-name">
                      {dirty(key) && <span aria-label={t('safeEdit.unsaved')}>● </span>}{tabLabel(key, t)}
                    </span>
                    <button
                      type="button"
                      className="vt-x"
                      aria-label={t('memcachedValueViewer.closeKey', { key })}
                      {...tipProps(t('common.close'))}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeTab(key)
                      }}
                    >
                      ×
                    </button>
                  </div>
                )
              })
            )}
          </div>

          <button
            type="button"
            className="vt-arrow"
            disabled={!tabArrows.right}
            onClick={() => scrollTabs(1)}
            aria-label={t('common.scrollRight')}
            {...tipProps(t('common.scrollRight'))}
          >
            ›
          </button>

          <button
            type="button"
            className={`vt-more${tabMenuOpen ? ' on' : ''}`}
            disabled={!shownTabs.length}
            onClick={() => {
              cancelTabHover()
              setTabMenuOpen((prev) => !prev)
              setTabQuery('')
            }}
            {...tipProps(t('common.moreActions'))}
          >
            ⋯
          </button>

          {tabMenuOpen && shownTabs.length ? (
            <>
              <div
                className="popover-mask"
                onClick={() => {
                  setTabMenuOpen(false)
                  setTabQuery('')
                }}
              />
              <div className="vt-menu" role="menu">
                <div className="vt-menu-hd">
                  <b className="mono">
                    {tabKeyword ? `${visibleTabs.length} / ${shownTabs.length}` : shownTabs.length}
                  </b>
                  <span>{t('memcachedValueViewer.openKeysCountSuffix')}</span>
                  <button
                    type="button"
                    className="vt-menu-x"
                    aria-label={t('common.close')}
                    {...tipProps(t('memcachedValueViewer.close'))}
                    onClick={() => {
                      setTabMenuOpen(false)
                      setTabQuery('')
                    }}
                  >
                    {/* 内联叉号：DialogIcon 的 close 是「退出」图标，语义不对 */}
                    <svg viewBox="0 0 24 24" width={11} height={11} aria-hidden="true">
                      <path
                        d="m6 6 12 12M18 6 6 18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>

                <label className="vt-menu-search">
                  <DialogIcon name="search" size={12} />
                  <input
                    ref={tabMenuInputRef}
                    className="mono"
                    value={tabQuery}
                    spellCheck={false}
                    placeholder={t('memcachedValueViewer.searchOpenKeys')}
                    aria-label={t('memcachedValueViewer.searchOpenKeys')}
                    onChange={(event) => setTabQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        const first = visibleTabs[0]
                        if (first) activateTab(first)
                      } else if (event.key === 'ArrowDown') {
                        event.preventDefault()
                        const firstItem = document.querySelector<HTMLElement>('.vt-menu .vt-mi')
                        firstItem?.focus()
                      }
                    }}
                  />
                </label>

                <div className="vt-menu-list">
                  {visibleTabs.length ? (
                    visibleTabs.map((key) => {
                      const meta = tabMeta(key)
                      return (
                        <div
                          key={key}
                          role="menuitem"
                          tabIndex={0}
                          className={`vt-mi${shownActive === key ? ' active' : ''}`}
                          onMouseEnter={cancelTabHover}
                          onClick={() => activateTab(key)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              activateTab(key)
                            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                              event.preventDefault()
                              const items = Array.from(
                                document.querySelectorAll<HTMLElement>('.vt-menu .vt-mi'),
                              )
                              const current = items.indexOf(event.currentTarget)
                              const next = items[current + (event.key === 'ArrowDown' ? 1 : -1)]
                              if (next) next.focus()
                              else if (event.key === 'ArrowUp') tabMenuInputRef.current?.focus()
                            }
                          }}
                        >
                          <span className={`vt-t${meta ? ` type-${meta.type}` : ''}`}>
                            {meta ? meta.type.charAt(0).toUpperCase() : '?'}
                          </span>
                          <span className="vt-mi-k mono" {...tipProps(key)}>
                            {tabLabel(key, t, 20, 10)}
                          </span>
                          <button
                            type="button"
                            className="vt-mi-x"
                            aria-label={t('memcachedValueViewer.closeKey', { key })}
                            {...tipProps(t('common.close'))}
                            onClick={(event) => {
                              event.stopPropagation()
                              closeTab(key)
                            }}
                          >
                            ×
                          </button>
                        </div>
                      )
                    })
                  ) : (
                    <div className="vt-menu-empty">{t('common.noMatchingKeys')}</div>
                  )}
                </div>

                <div className="vt-menu-acts">
                  <button
                    type="button"
                    className="vt-act"
                    disabled={openTabs.length < 2}
                    onClick={() => runTabBulk('others')}
                  >
                    <DialogIcon name="clone" size={11} />
                    <span>{t('memcachedValueViewer.closeOthers')}</span>
                  </button>
                  <button
                    type="button"
                    className="vt-act"
                    disabled={
                      shownActive === null ||
                      openTabs.indexOf(shownActive) >= openTabs.length - 1
                    }
                    onClick={() => runTabBulk('right')}
                  >
                    <DialogIcon name="expand" size={11} />
                    <span>{t('memcachedValueViewer.closeRight')}</span>
                  </button>
                  <button
                    type="button"
                    className="vt-act danger"
                    onClick={() => runTabBulk('all')}
                  >
                    <DialogIcon name="trash" size={11} />
                    <span>{t('memcachedValueViewer.closeAll')}</span>
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {/*
        书签悬停统计卡：挂到 body，避免被 .value-area 的 overflow 裁掉。
        只读展示，pointer-events: none —— 卡片本身不接事件，鼠标离开标签即消失。
      */}
      {!bulkActive && tabHover && hoverMeta
        ? createPortal(
            <div
              className="vt-pop"
              data-side={tabHover.side}
              role="tooltip"
              style={{
                left: `${tabHover.left}px`,
                top: `${tabHover.top}px`,
                ['--vt-caret' as string]: `${tabHover.caret}px`,
              }}
            >
              <div className="vp-k">
                <span className={`vt-t type-${hoverMeta.type}`}>
                  {hoverMeta.type.charAt(0).toUpperCase()}
                </span>
                <span className="vp-name mono">{tabHover.key}</span>
                <span className="vp-type">{hoverMeta.type}</span>
              </div>

              <div className="vp-row">
                <i>TTL</i>
                <LiveTtl
                  as="b"
                  className="mono"
                  ttl={hoverMeta.ttl}
                  ttlAt={hoverMeta.ttlAt}
                  urgentChip={<span className="vp-chip">{t('memcachedValueViewer.expiringSoon')}</span>}
                />
              </div>

              <div className="vp-row">
                <i>{t('common.memory')}</i>
                <b className="mono">{hoverMeta.size != null ? formatBytes(hoverMeta.size) : '—'}</b>
              </div>

              {hoverValue ? (
                <>
                  <div className="vp-row">
                    <i>{t('valueViewer.encoding')}</i>
                    <b className="mono">{hoverValue.encoding ?? '—'}</b>
                  </div>
                  <div className="vp-row">
                    <i>{t('valueViewer.length')}</i>
                    <b className="mono">
                      {hoverValue.length != null ? hoverValue.length : '—'}
                      {hoverValue.size != null ? ` · ${formatBytes(hoverValue.size)}` : ''}
                    </b>
                  </div>
                </>
              ) : null}

              <div className="vp-hint">{t('memcachedValueViewer.clickSwitchCloseScroll')}</div>
            </div>,
            document.body,
          )
        : null}
    </section>
  )
}

/**
 * 大 key 分页的「加载更多」按钮。
 *
 * 只在 nextCursor 非空（还有未加载元素）时出现；已加载量与总数一起显示，
 * 让用户知道当前看到的只是键的一部分，而不是全部内容。
 */
function LoadMoreButton({
  value,
  loading,
  onLoad,
}: {
  value: KeyValue
  loading: boolean
  onLoad: () => void
}) {
  const { t } = useI18n()
  if (value.nextCursor == null) return null
  /* string 分段加载：length 是字节数（STRLEN），已加载量按当前文本字节计 */
  const isString = value.type === 'string'
  const loaded = isString
    ? utf8Bytes(typeof value.value === 'string' ? value.value : '')
    : Array.isArray(value.value)
      ? value.value.length
      : value.value
        ? Object.keys(value.value).length
        : 0
  const total = value.length ?? loaded
  return (
    <button
      className="btn btn-ghost load-more"
      disabled={loading}
      aria-busy={loading}
      onClick={onLoad}
      {...tipProps(t('valueViewer.loadMoreHint'))}
    >
      <DialogIcon name="arrow-down" size={12} className={loading ? 'spin' : undefined} />
      {loading
        ? t('valueViewer.loadingMore')
        : isString
          ? t('valueViewer.loadMoreBytes', { loaded: formatBytes(loaded), total: formatBytes(total) })
          : t('valueViewer.loadMoreCount', { loaded, total })}
    </button>
  )
}

interface ValueDetailPaneProps {
  readError?: string
  onRetry: () => void
  /** 该标签对应键的值快照（由书签层缓存并传入） */
  value: KeyValue | null
  /** 首次读取该键：展示骨架屏 */
  loading: boolean
  /** 重新读取该键：叠加轻量刷新遮罩 */
  refreshing: boolean
  /** 是否为当前激活标签：portal 浮层只在激活时挂载 */
  active: boolean
  /** 重命名成功：把书签与缓存迁移到新键名 */
  onRenamed: (from: string, to: string) => void
}

/**
 * 单个键标签的内容面板。
 *
 * 每个打开的书签各挂一个实例，外层用 <Activity> 控制显隐：
 * 切走的标签只是隐藏，编辑器草稿、筛选、排序与列宽全部保留，
 * 切回来无需重新挂载。数据由外层缓存传入，刷新走同一个 store。
 */
function ValueDetailPane({ value, readError, onRetry, loading, refreshing, active, onRenamed }: ValueDetailPaneProps) {
  const {
    state: sessionState,
    activeConnection,
    renameKey,
    setTtl,
    notify,
    refreshSelected,
    loadMoreValue,
    askConfirm,
    readWholeValue,
  } = useRedis()
  /* 订阅：本标签的会话（或全局）任一写入都重渲染 —— 与 Vue 的响应式粒度一致 */
  useObservable(useSessionStore())
  useObservable(settingsHolder)
  const { settings } = useSettings()
  const { t } = useI18n()
  const foreground = useContext(ForegroundContext)
  const autoRefreshMs = clampValueAutoRefreshSec(settings.valueAutoRefreshSec) * 1000

  /**
   * 服务端能力：由当前连接的 redis_version 推导。
   * hash 字段级 TTL 需要 Redis 7.4+，版本未知时按不支持处理。
   */
  const capabilities = resolveCapabilities(activeConnection?.version)

  /** 仅当前选中键使用会话里的读取时刻；隐藏书签不参与过期复核 */
  const valueAt =
    value && sessionState.selectedKey === value.key ? sessionState.selectedValueAt : null

  const [filter, setFilter] = useState('')
  /** ZSet 全局查询模式：null 表示列表视图（筛选已加载）；exact/range 时显示全局查询面板 */
  const [zsetQueryMode, setZsetQueryMode] = useState<ZsetQueryMode | null>(null)
  const zsetQueryScrollRef = useRef(0)
  const zsetRestoreScrollRef = useRef(false)
  const [pretty, setPretty] = useState(true)
  /** 自动换行：关闭后超长单行可横向滚动，便于比对长串 */
  const [wrap, setWrap] = useState(true)

  const [renameVisible, setRenameVisible] = useState(false)
  const [ttlVisible, setTtlVisible] = useState(false)
  const [editVisible, setEditVisible] = useState(false)
  /** 自动刷新开关：开启后按全局设置的间隔重新读取当前值 */
  const [autoRefresh, setAutoRefresh] = useState(false)
  /** Stream 内联页签：消息 / 消费组 / 待处理 */
  const [streamTab, setStreamTab] = useState<'messages' | 'groups' | 'pending'>('messages')
  const [streamGroup, setStreamGroup] = useState('')
  const [trimVisible, setTrimVisible] = useState(false)
  /** 复制 / 导出范围菜单：操作前展示已加载数与已知总数，区分全部与仅已加载 */
  const [transferMenu, setTransferMenu] = useState<{
    action: TransferAction
    top: number
    left: number
    /** 从「更多操作」菜单进入复制/导出子菜单时记录主菜单位置与来源，供右上角返回键还原 */
    backTo?: { top: number; left: number; menu: 'zset' | 'string' }
  } | null>(null)
  /** ZSet「更多操作」菜单：收纳精确查成员 / 按范围查询，避免与自动刷新挤压 */
  const [zsetQueryMenu, setZsetQueryMenu] = useState<{ top: number; left: number } | null>(null)
  /** string「更多」菜单：收纳编辑 / 复制 / 原文阅读 / 导出 */
  const [stringMoreMenu, setStringMoreMenu] = useState<{ top: number; left: number } | null>(null)
  /** string 原文阅读快照：打开时冻结原文，后台刷新不改变正在查看的内容 */
  const [readerSnapshot, setReaderSnapshot] = useState<{ text: string; partial?: boolean } | null>(null)

  /** 倒计时归零后只复核一次；键可能被续期，最终以服务端结果为准 */
  const expiryRecheckedAt = useRef<number | null>(null)
  const expiryRecheckAt = useRef(0)
  useEffect(() => {
    if (!foreground || !active || loading || refreshing || !value || !Number.isFinite(value.ttl) || value.ttl < 0 || valueAt == null) return
    const remaining = remainingTtl(value.ttl, valueAt)
    if (remaining <= 0) {
      if (expiryRecheckedAt.current === valueAt) return
      /*
       * 兼容服务端 TTL 异常（代理把永久键报成 0、秒级边界读回 0）：
       * 每次复核都会拿到新的 valueAt，只靠上面那行挡不住，这里再按秒限流，
       * 避免变成「读一次就立刻再读」的请求风暴。
       */
      const now = Date.now()
      if (now - expiryRecheckAt.current < 1000) return
      expiryRecheckAt.current = now
      expiryRecheckedAt.current = valueAt
      void refreshSelected()
      return
    }
    const timer = setTimeout(() => {
      expiryRecheckedAt.current = valueAt
      void refreshSelected()
    }, ttlRecheckDelay(remaining))
    return () => clearTimeout(timer)
  }, [foreground, active, loading, refreshing, value, valueAt, refreshSelected])

  useEffect(() => {
    setStreamTab('messages')
    setStreamGroup('')
  }, [value?.key])

  useEffect(() => {
    if (!capabilities.streamGroups && streamTab !== 'messages') {
      setStreamTab('messages')
      setStreamGroup('')
    }
  }, [capabilities.streamGroups, streamTab])

  /** 排序键：field（hash 字段名）/ value（内容或 score）/ member（zset 成员、stream ID） */
  const [sortKey, setSortKey] = useState<'field' | 'value' | 'member' | null>(null)
  const [sortAsc, setSortAsc] = useState(true)

  /**
   * 列宽（仅 hash / zset，按类型独立记录，仅会话内有效 —— 按要求不持久化）。
   * 用 CSS 变量驱动栅格而非拼接 grid-template-columns 字符串。
   */
  const [colWidth, setColWidth] = useState({
    hash: { ...DEFAULT_COL_WIDTH.hash },
    zset: { ...DEFAULT_COL_WIDTH.zset },
  })

  const tableRef = useRef<HTMLDivElement | null>(null)
  const areaRef = useRef<HTMLDivElement | null>(null)

  /*
   * 拖拽上下文：记录起始位置与起始宽度。
   * 用 ref 而非 state：拖拽过程每帧都读，state 会有批处理延迟。
   */
  const dragState = useRef<{
    type: 'hash' | 'zset'
    which: 'field' | 'value'
    startX: number
    startWidth: number
    available: number
    otherWidth: number
  } | null>(null)

  /**
   * 提供给栅格的 CSS 变量。
   *
   * hash：两列都可拖，分别输出 --w-first（field）与 --w-second（value）。
   * zset：**只有 member 列可拖**，因此只输出 --w-first；
   *       score 列由 CSS 的 `minmax(124px, 1fr)` 自行吸收容器余量，
   *       若在这里输出 --w-second 会把它钉成固定值，导致操作列不贴右边界。
   */
  const colVars: Record<string, string> =
    value?.type === 'hash'
      ? { '--w-first': `${colWidth.hash.field}px`, '--w-second': `${colWidth.hash.value}px` }
      : value?.type === 'zset'
        ? { '--w-first': `${colWidth.zset.field}px` }
        : {}

  function onColResizeMove(event: MouseEvent): void {
    const st = dragState.current
    if (!st) return
    // 基于起始宽度 + 总位移计算，而非逐次累加 —— 避免亚像素偏差累积
    const delta = event.clientX - st.startX
    const reserve = st.type === 'zset' ? SCORE_MIN : COL_MIN
    const next = Math.max(COL_MIN, Math.min(COL_MAX, st.available - reserve, st.startWidth + delta))
    setColWidth((prev) => {
      if (st.type === 'zset') return { ...prev, zset: { ...prev.zset, field: next } }
      // 小面板里另一列已被网格压缩，不能再用配置的默认宽度抵扣。
      const other = Math.max(COL_MIN, Math.min(st.otherWidth, st.available - next))
      const hash = st.which === 'field' ? { field: next, value: other } : { field: other, value: next }
      return { ...prev, hash }
    })
  }

  function stopColResize(): void {
    dragState.current = null
    document.body.classList.remove('col-resizing')
    window.removeEventListener('mousemove', onColResizeMove)
    window.removeEventListener('mouseup', stopColResize)
  }

  function startColResize(event: React.MouseEvent, which: 'field' | 'value'): void {
    const type = value?.type
    if (type !== 'hash' && type !== 'zset') return

    // 按下时读取真实列宽和可用空间，分栏拖动后无需等待窗口 resize。
    const cell = event.currentTarget.parentElement
    if (!cell || !tableRef.current) return
    const otherCell = which === 'field' ? cell.nextElementSibling : cell.previousElementSibling
    const indexWidth = tableRef.current.querySelector('.idx-head')?.getBoundingClientRect().width ?? 40
    const fixed = indexWidth + FIXED_COLS + (type === 'hash' && capabilities.hashFieldTtl ? HASH_TTL_COL : 0)

    event.preventDefault()
    event.stopPropagation()
    dragState.current = {
      type,
      which,
      startX: event.clientX,
      startWidth: cell.getBoundingClientRect().width,
      available: tableRef.current.clientWidth - fixed,
      otherWidth: otherCell?.getBoundingClientRect().width ?? COL_MIN,
    }

    document.body.classList.add('col-resizing')
    window.addEventListener('mousemove', onColResizeMove)
    window.addEventListener('mouseup', stopColResize)
  }

  /** 双击手柄恢复该列默认宽度 */
  function resetColWidth(which: 'field' | 'value'): void {
    const type = value?.type
    if (type !== 'hash' && type !== 'zset') return
    setColWidth((prev) => ({ ...prev, [type]: { ...prev[type], [which]: DEFAULT_COL_WIDTH[type][which] } }))
  }

  const keyword = filter.trim().toLowerCase()

  /** editor hook 的上下文：用 getter 捕获当前渲染的最新值 */
  const ctx = {
    getValue: () => value,
    getKeyword: () => keyword,
    getPretty: () => pretty,
    getCapabilities: () => capabilities,
    getSortKey: () => sortKey,
    getSortAsc: () => sortAsc,
  }

  /** 行视图（list / set / zset / stream 共用） */
  const lineView = useMemo(
    () => buildLineView(value, keyword, sortKey, sortAsc),
    [value, keyword, sortKey, sortAsc],
  )

  const [selectedListIndex, setSelectedListIndex] = useState<number | null>(null)

  /*
   * list 统计信息用 useMemo 收敛。
   *
   * 原实现是 IIFE：每次渲染都对所有元素 new Blob() 算字节数。
   * string 值的 value 不是数组，这里 items 为空、开销看似为零，
   * 但一旦是 list/stream 类型（或父组件因任何原因重渲染），
   * 每个元素都要分配一个 Blob 对象 —— 1000 个元素就是 1000 次分配。
   * 元素内容与顺序不变时没有重算的必要。
   */
  const listStats = useMemo(() => {
    const items =
      value && (value.type === 'list' || value.type === 'stream') && Array.isArray(value.value)
        ? (value.value as string[])
        : []
    let bytes = 0
    let largest = -1
    let largestSize = -1
    items.forEach((item, index) => {
      const size = utf8Bytes(item)
      bytes += size
      if (size > largestSize) {
        largestSize = size
        largest = index + 1
      }
    })
    /*
     * total 用服务端总数而不是已加载条数：分页后界面只持有前几页，
     * 「追加到末尾 / 删除确认里的第 N 项，共 M 项」必须以真实总数为准；
     * loaded 保留本地条数，供复制、字节统计等只针对已加载内容的逻辑使用。
     */
    return {
      total: value?.length ?? items.length,
      loaded: items.length,
      bytes,
      largest: largest > 0 ? `#${largest}` : '-',
    }
  }, [value])

  const stringEditor = useStringEditor(ctx)
  const valueFormats = useValueFormats(
    value?.key ?? '',
    stringEditor.stringParsed.raw,
    sessionState.activeId,
    'redis',
    stringEditor.stringParsed.jsonOk,
  )
  const hashEditor = useHashEditor(ctx)
  const listEditor = useListEditor(ctx, { listStats, selectedListIndex, setSelectedListIndex })
  const setEditor = useSetEditor(ctx, { setSelectedListIndex })
  const zsetEditor = useZsetEditor(ctx, { setSelectedListIndex })
  const streamEditor = useStreamEditor(ctx, { lineView, setSelectedListIndex })

  /**
   * 关闭全部类型的行右键菜单。
   * 各类型的菜单是独立状态，Esc 与窗口缩放必须全部关闭 ——
   * 只关当前类型会残留其它类型的浮层。
   */
  function closeAllRowMenus(): void {
    hashEditor.closeRowMenu()
    listEditor.closeListMenu()
    setEditor.closeSetMenu()
    zsetEditor.closeZsetMenu()
    streamEditor.closeStreamMenu()
    setTransferMenu(null)
    setZsetQueryMenu(null)
    setStringMoreMenu(null)
  }

  /** 打开 string「更多」菜单：按触发按钮位置定位，窄屏自动贴边/向上翻转 */
  function toggleStringMoreMenu(event: React.MouseEvent): void {
    if (stringMoreMenu) {
      setStringMoreMenu(null)
      return
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const width = 200
    const height = 192
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = rect.bottom + 6 + height > window.innerHeight - 8
      ? Math.max(8, rect.top - height - 6)
      : rect.bottom + 6
    setStringMoreMenu({ top, left })
  }

  /** 打开 ZSet「更多操作」菜单：按触发按钮位置定位，窄屏自动贴边/向上翻转 */
  function toggleZsetQueryMenu(event: React.MouseEvent): void {
    if (zsetQueryMenu) {
      setZsetQueryMenu(null)
      return
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const width = 220
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = rect.bottom + 6 > window.innerHeight - 140 ? Math.max(8, rect.top - 124) : rect.bottom + 6
    setZsetQueryMenu({ top, left })
  }

  /** 进入 ZSet 全局查询前记录列表滚动位置（筛选词保持不动，仅禁用筛选框） */
  function openZsetQuery(mode: ZsetQueryMode): void {
    if (!value || value.type !== 'zset') return
    closeAllRowMenus()
    if (zsetQueryMode === null) {
      zsetQueryScrollRef.current = tableRef.current?.scrollTop ?? 0
      zsetRestoreScrollRef.current = true
    }
    setZsetQueryMode(mode)
  }

  function closeZsetQuery(): void {
    setZsetQueryMode(null)
  }

  /*
   * 切换键时重置过滤词、排序与全部浮层状态，避免上一次的状态影响新键。
   * 必须用 ref 判断「键真的变了」：<Activity> 隐藏会销毁并重建 effect，
   * 若照旧无条件重置，每次切回标签都会把筛选与排序清掉，
   * 那正是保活要避免的。
   */
  const valueKey = value?.key ?? ''
  const lastValueKey = useRef(valueKey)
  useEffect(() => {
    if (lastValueKey.current === valueKey) return
    lastValueKey.current = valueKey
    setFilter('')
    setSortKey(null)
    setSortAsc(true)
    setSelectedListIndex(null)
    setReaderSnapshot(null)
    setZsetQueryMode(null)
    zsetRestoreScrollRef.current = false
    zsetQueryScrollRef.current = 0
    hashEditor.setEditingField(null)
    hashEditor.setTtlField(null)
    listEditor.setEditingListIndex(null)
    setEditor.setEditingSetMember(null)
    zsetEditor.setEditingZset(null)
    streamEditor.setViewingStreamEntry(null)
    closeAllRowMenus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey])

  /*
   * 滚动位置记忆。
   * Activity 隐藏时 display:none 会销毁布局盒，浏览器顺手把 scrollTop 归零。
   * 在 scroll 事件里持续记录（只在有高度时记，隐藏瞬间的 0 不会覆盖），
   * 重新激活后再由 layout effect 写回。
   */
  const scrollMemory = useRef(new Map<HTMLElement, { top: number; left: number }>())

  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const onScroll = (event: Event): void => {
      const el = event.target
      if (!(el instanceof HTMLElement) || el === area || !el.clientHeight) return
      if (!scrollMemory.current.has(el)) {
        for (const node of scrollMemory.current.keys()) {
          if (!node.isConnected) scrollMemory.current.delete(node)
        }
      }
      scrollMemory.current.set(el, { top: el.scrollTop, left: el.scrollLeft })
    }
    area.addEventListener('scroll', onScroll, true)
    return () => area.removeEventListener('scroll', onScroll, true)
  }, [valueKey])

  useLayoutEffect(() => {
    if (!active) return
    for (const [el, pos] of scrollMemory.current) {
      if (!el.isConnected) {
        scrollMemory.current.delete(el)
        continue
      }
      if (el.scrollTop !== pos.top) el.scrollTop = pos.top
      if (el.scrollLeft !== pos.left) el.scrollLeft = pos.left
    }
  }, [active])

  /* 退出 ZSet 全局查询：列表重新挂载后恢复进入查询前的滚动位置 */
  useLayoutEffect(() => {
    if (zsetQueryMode !== null || !zsetRestoreScrollRef.current) return
    zsetRestoreScrollRef.current = false
    const target = zsetQueryScrollRef.current
    const apply = (): void => {
      const el = tableRef.current
      if (el) el.scrollTop = target
    }
    apply()
    const raf = requestAnimationFrame(apply)
    return () => cancelAnimationFrame(raf)
  }, [zsetQueryMode, valueKey])

  /**
   * 标签切走时关闭全部 portal 浮层。
   * 这些菜单挂在 body 上，display:none 管不到它们，
   * 不主动关闭会带着上一个连接的数据留在屏幕上。
   */
  useTabBlur(closeAllRowMenus)

  /** 自动刷新：按全局设置间隔重读当前键 */
  const autoRefreshing = useRef(false)

  const tickAutoRefresh = useEffectEvent(async () => {
    if (autoRefreshing.current || !foreground || activeConnection?.status !== 'connected' ||
      !value || sessionState.selectedKey !== value.key || sessionState.loadingValue ||
      sessionState.refreshingValue || sessionState.loadingMoreValue) return
    /*
     * 标签被切走（Workspace display:none）时停表：
     * Activity 只暂停「同一标签内隐藏 pane」的 effect，跨标签的
     * display:none 不会暂停 —— 不加这道门控，后台标签会按间隔
     * 白打一次 Redis（SSH 场景还白耗隧道流量）。切回时 effect
     * 依赖 active 重新拉起，状态不清（保活定案）。
     */
    if (!active) return
    /*
     * 三种情况刻意跳过刷新，避免打断用户操作或造成无谓请求：
     * 1. 有弹窗打开（编辑 / TTL / 重命名）—— 刷新会让弹窗依据的旧值突然变化；
     * 2. 右键菜单打开 —— 菜单锚定在具体行上，数据变化会让它指向错位；
     * 3. 上一次刷新尚未返回 —— 防止慢连接下请求堆积。
     */
    if (
      listEditor.editingListIndex || listEditor.insertingList || listEditor.listMenu ||
      setEditor.editingSetMember || setEditor.addingMember || setEditor.setMenu ||
      zsetEditor.editingZset || zsetEditor.addingZset || zsetEditor.zsetMenu ||
      editVisible || trimVisible || stringEditor.stringEditing ||
      hashEditor.editingField ||
      hashEditor.addingField ||
      hashEditor.ttlField ||
      hashEditor.rowMenu ||
      renameVisible ||
      ttlVisible ||
      streamEditor.addingEntry ||
      streamEditor.viewingStreamEntry ||
      streamEditor.streamMenu
    ) {
      return
    }
    autoRefreshing.current = true
    try {
      // 静默刷新：自动刷新同样不该触发骨架屏，否则每 5 秒整个值区闪一次
      await refreshSelected({ silent: true })
    } finally {
      autoRefreshing.current = false
    }
  })

  useEffect(() => {
    if (!autoRefresh || !active || !foreground) return
    const timer = setInterval(() => void tickAutoRefresh(), autoRefreshMs)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, active, foreground, autoRefreshMs])

  // 切换类型 / 断开连接时自动关闭：自动刷新对 string 无意义
  useEffect(() => {
    if (value?.type !== 'hash' && value?.type !== 'list' && value?.type !== 'set' && value?.type !== 'zset' && value?.type !== 'stream') {
      setAutoRefresh(false)
    }
  }, [value?.type])

  /** Esc 关闭行菜单；窗口尺寸变化时坐标会失效，一并关闭 */
  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (event.key === 'Escape') closeAllRowMenus()
    }
    function onResize(): void {
      closeAllRowMenus()
    }
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeydown)
      window.removeEventListener('resize', onResize)
      // 拖拽监听同理：销毁时若仍在拖拽会残留全局监听
      stopColResize()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------------------------------------------------------------- 值级操作 */
  const searchPlaceholder =
    value?.type === 'hash'
      ? t('valueViewer.searchFieldValue')
      : value?.type === 'zset'
        ? t('valueViewer.searchLoadedMembers', { count: countValueRecords(value) })
        : value?.type === 'stream'
          ? t('valueViewer.searchIdFieldContent')
          : t('valueViewer.searchElementContent')

  /** 点击表头排序：同列再次点击切换升降序，换列则重置为升序 */
  function toggleSort(key: 'field' | 'value' | 'member'): void {
    let nextAsc = !sortAsc
    if (sortKey !== key) nextAsc = true
    if (value?.type === 'zset' && key === 'value') {
      const nextOrder: ZsetOrder = nextAsc ? 'asc' : 'desc'
      const currentOrder = value.order ?? 'desc'
      // 切换分数升降序：清空旧游标，从正确的一端重新取数（沿用已加载数量）
      if (nextOrder !== currentOrder) {
        setSortKey(key)
        setSortAsc(nextAsc)
        const loaded = countValueRecords(value)
        void refreshSelected({
          silent: true,
          order: nextOrder,
          limit: loaded > VALUE_PAGE_SIZE ? loaded : undefined,
        })
        return
      }
    }
    if (sortKey === key) {
      setSortAsc((prev) => !prev)
      return
    }
    setSortKey(key)
    // 默认升序；zset 未显式指定时的降序由 lineView 内的默认分支处理
    setSortAsc(true)
  }

  const matchedCount = !value ? 0 : value.type === 'string' ? 0 : value.type === 'hash' ? hashEditor.hashView.rows.length : lineView.rows.length
  const totalCount = !value ? 0 : value.type === 'hash' ? hashEditor.hashView.total : lineView.total
  const searchable = !!value && SEARCHABLE_TYPES.includes(value.type)

  /** 状态栏左侧：检测到文本格式时替换默认的双击编辑提示 */
  const detectionText =
    valueFormats.detected.length > 0
      ? t('valueFormats.detectedStatus', {
          formats: valueFormats.detected
            .map((item) =>
              item === 'tree'
                ? t('valueFormats.tree')
                : item === 'jwt'
                  ? t('valueFormats.jwt')
                  : item === 'base64'
                    ? t('valueFormats.base64')
                    : t('valueFormats.php'),
            )
            .join(' / '),
        })
      : null

  /** 复制 / 导出范围菜单：操作前展示已加载数与已知总数 */
  function openTransferMenuAt(
    action: TransferAction,
    anchor: { left: number; top: number; bottom: number },
    backTo?: { top: number; left: number; menu: 'zset' | 'string' },
  ): void {
    const width = 300
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))
    const top = anchor.bottom + 6 > window.innerHeight - 180 ? Math.max(8, anchor.top - 190) : anchor.bottom + 6
    setTransferMenu({ action, top, left, ...(backTo ? { backTo } : {}) })
  }

  function openTransferMenu(event: React.MouseEvent, action: TransferAction): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    openTransferMenuAt(action, { left: rect.left, top: rect.top, bottom: rect.bottom })
  }

  function closeTransferMenu(): void {
    setTransferMenu(null)
  }

  function runScopedTransfer(scope: TransferScope): void {
    const menu = transferMenu
    if (!menu || !value) return
    closeTransferMenu()
    const type = value.type
    if (menu.action === 'copy') {
      if (type === 'hash') void hashEditor.copyHash(scope)
      else if (type === 'list') void listEditor.copyList(scope)
      else if (type === 'set') void setEditor.copySet(scope)
      else if (type === 'zset') void zsetEditor.copyZset(scope)
      else if (type === 'stream') void streamEditor.copyStream(scope)
      else void copyValue(scope)
    } else if (type === 'hash') void hashEditor.exportHash(scope)
    else if (type === 'list') void listEditor.exportList(scope)
    else if (type === 'set') void setEditor.exportSet(scope)
    else if (type === 'zset') void zsetEditor.exportZset(scope)
    else if (type === 'stream') void streamEditor.exportStream(scope)
    else void exportValue(scope)
  }

  /** 保持既有展示行为：JSON 美化开启时复制/提交所见文本 */
  async function stringTextFor(raw: string): Promise<string> {
    if (!pretty) return raw
    if (raw.length >= LARGE_TEXT) {
      const result = await runJsonWorker({ action: 'format', text: raw, indent: 2 })
      return result?.action === 'format' && result.ok ? result.text : raw
    }
    const parsed = prettyJson(raw)
    return pretty && parsed.ok ? parsed.text : raw
  }

  async function copyValue(scope: TransferScope): Promise<void> {
    const current = value
    if (!current || current.type !== 'string') return
    const raw = typeof current.value === 'string' ? current.value : ''

    if (scope === 'loaded') {
      const text = stringEditor.stringView.text
      if (!raw && !text) {
        notify('err', t('memcachedValueViewer.contentEmpty'))
        return
      }
      const loadedBytes = utf8Bytes(raw)
      const totalBytes = current.length ?? loadedBytes
      const partial = current.truncated === true || current.nextCursor != null || totalBytes > loadedBytes
      const done = await copyText(text)
      if (!done) {
        notify('err', t('common.copyFailedCheckClipboardPermissions'))
        return
      }
      notify(
        'ok',
        partial
          ? t('valueTransfer.copiedStringPartial', { loaded: loadedBytes, total: totalBytes })
          : t('valueTransfer.copiedStringComplete', { bytes: loadedBytes }),
      )
      return
    }

    if (!checkFullExportable(current).allowed) {
      notify('err', t('valueTransfer.fullExportDisabled'))
      return
    }
    const result = await readWholeValue(current.key)
    if (handleTransferAbort(notify, result.status === 'cancelled'
      ? { status: 'cancelled', reason: 'stale' }
      : result.status === 'failed'
        ? { status: 'failed', error: result.error }
        : result.status === 'partial'
          ? { status: 'partial', count: 1, total: 1, reason: result.reason }
          : { status: 'complete', count: 1, total: 1 })) return
    if (result.status !== 'complete' && result.status !== 'partial') return
    const fullRaw = typeof result.value.value === 'string' ? result.value.value : raw
    const text = await stringTextFor(fullRaw)
    const loadedBytes = utf8Bytes(fullRaw)
    const totalBytes = result.value.length ?? current.length ?? loadedBytes
    const done = await copyText(text)
    if (!done) {
      notify('err', t('common.copyFailedCheckClipboardPermissions'))
      return
    }
    notify(
      'ok',
      result.status === 'partial'
        ? t('valueTransfer.copiedStringPartial', { loaded: loadedBytes, total: totalBytes })
        : t('valueTransfer.copiedStringComplete', { bytes: loadedBytes }),
    )
  }

  async function exportValue(scope: TransferScope): Promise<void> {
    const current = value
    if (!current || current.type !== 'string') return
    const key = current.key ?? 'value'
    const raw = typeof current.value === 'string' ? current.value : ''

    let content = ''
    let outcome: TransferOutcome
    if (scope === 'loaded') {
      const loadedBytes = utf8Bytes(raw)
      const totalBytes = current.length ?? loadedBytes
      const partial = current.truncated === true || current.nextCursor != null || totalBytes > loadedBytes
      content = stringEditor.stringView.text
      outcome = partial
        ? { status: 'partial', count: loadedBytes, total: totalBytes, reason: 'loaded-scope' }
        : { status: 'complete', count: loadedBytes, total: totalBytes }
    } else {
      if (!checkFullExportable(current).allowed) {
        notify('err', t('valueTransfer.fullExportDisabled'))
        return
      }
      const result = await readWholeValue(current.key)
      if (result.status === 'cancelled') {
        notify('ok', t('valueTransfer.cancelledStale'))
        return
      }
      if (result.status === 'failed') {
        notify('err', result.error === 'limit'
          ? t('valueTransfer.fullExportDisabled')
          : result.error === 'type-changed'
            ? t('valueTransfer.typeChanged')
            : result.error || t('valueTransfer.failed'))
        return
      }
      const fullRaw = typeof result.value.value === 'string' ? result.value.value : raw
      content = await stringTextFor(fullRaw)
      const bytes = utf8Bytes(fullRaw)
      const totalBytes = result.value.length ?? current.length ?? bytes
      outcome =
        result.status === 'partial'
          ? { status: 'partial', count: bytes, total: totalBytes, reason: result.reason }
          : { status: 'complete', count: bytes, total: totalBytes }
    }

    const res = await api.file.saveText({
      suggestedName: exportFileName(key, outcome),
      content,
    })
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.saved) {
      notify('ok', t('common.exportCancelled'))
      return
    }
    const path = res.data.path ?? t('common.localFile')
    if (outcome.status === 'partial') {
      notify(
        'ok',
        t('valueTransfer.exportedStringPartial', {
          loaded: outcome.count,
          total: outcome.total ?? '?',
          reason: partialReasonText(outcome.reason),
          path,
        }),
      )
    } else {
      notify('ok', t('valueTransfer.exportedStringComplete', { bytes: outcome.count, path }))
    }
  }

  /**
   * 手动刷新当前键。
   * 传 silent：键没有变，只需在值区叠加轻量 loading，
   * 不走骨架屏 —— 否则整块内容重绘，看起来像切换了键。
   */
  async function refreshValue(): Promise<void> {
    if (sessionState.selectedKey !== value?.key) return
    await refreshSelected({ silent: true })
  }

  async function handleRename(next: string): Promise<void> {
    setRenameVisible(false)
    const target = next
    if (!target || target === value?.key) return
    const from = value!.key
    if (!await renameKey(from, target)) return
    // 重命名不新增书签：把原书签与缓存原地改名，避免留下旧键名的死标签
    onRenamed(from, target)
  }

  async function handleTtl(next: string): Promise<void> {
    setTtlVisible(false)
    const seconds = Number(next)
    if (Number.isNaN(seconds)) {
      notify('err', t('editHashFieldTtlDialog.ttlNumber'))
      return
    }
    await setTtl(value!.key, seconds)
  }

  async function handleTrim(next: string): Promise<void> {
    setTrimVisible(false)
    const input = next.trim()
    const id = sessionState.activeId
    if (!id || !value || !input) return
    const strategy = input.includes('-') ? 'MINID' : 'MAXLEN'
    await askConfirm({
      scene: 'command',
      scope: t('confirm.streamScope'),
      target: { connectionId: id, db: sessionState.activeDb },
      details: [{ label: t('common.keyName'), copyable: true, value: value.key, mono: true }],
      title: t('stream.trimTitle'),
      message: t('stream.trimConfirm', { strategy, value: input }),
      confirmText: t('stream.trim'),
      requirePhrase: 'TRIM',
      warning: t('common.cannotUndone'),
      danger: true,
    }, async () => {
      const res = await api.redis.streamTrim(id, value.key, { strategy, value: input, approx: true })
      if (!res.ok) {
        notify('err', res.error)
        return
      }
      notify('ok', t('stream.trimDone', { count: res.data.affected }))
      await refreshSelected()
    })
  }

  return (
    <>
      {readError || value?.type === 'none' ? (
        <ReadIssue
          name={value?.key ?? sessionState.selectedKey ?? ''}
          message={readError}
          busy={loading || refreshing}
          onRetry={onRetry}
        />
      ) : value ? (
        <>
          {/*
            值区头部：
              第一行  胶囊类型 | key 名                ⋮
              第二行  TTL | encoding | 大小

            胶囊用 .type-badge + type-${type} 取该类型的徽标色，
            全称而非单字母缩写 —— 头部空间充足，全称更易读。
          */}
          <header
            className="viewer-head"
            data-update-edit={stringEditor.stringSaving || editVisible || renameVisible || ttlVisible || undefined}
          >
            <div className="key-line">
              <span className={`type-badge type-${value.type}`}>{value.type}</span>
              <span className="key-name mono ellipsis" {...tipProps(value.key)}>
                {value.key}
              </span>
              <ConnectionEnvBadge
                environment={activeConnection?.environment}
                readOnlyProtected={activeConnection?.readOnlyProtected === true}
                className="viewer-env"
              />

              <span className="spacer" />

              <ValueActions onRename={() => setRenameVisible(true)} onSetTtl={() => setTtlVisible(true)} />
            </div>

            <div className="meta-line">
              <span>
                {t('valueViewer.ttlLabel')}
                <LiveTtl as="b" className="mono" ttl={value?.ttl ?? -2} ttlAt={valueAt ?? undefined} />
              </span>
              <span className="sep">|</span>
              <span>
                {t('valueViewer.encodingLabel')}
                <b className="mono">{value.encoding ?? '-'}</b>
              </span>
              <span className="sep">|</span>
              <span>
                {t('memcachedValueViewer.size')}
                <b className="mono">{value.length ?? '-'}</b>
              </span>
            </div>
          </header>

          {/* ---------------- 工具栏（按类型分支） ---------------- */}
          {value.type === 'string' && !stringEditor.stringEditing ? (
            <div className="value-toolbar">
              <div className="seg-group">
                <ValueFormatMenu
                  format={valueFormats.format}
                  onSelect={(next) => void valueFormats.select(next)}
                />
                <button
                  className={`tool${pretty ? ' on' : ''}`}
                  {...tipProps(pretty ? t('memcachedValueViewer.jsonFormattingClickViewRaw') : t('memcachedValueViewer.clickReformatJson'))}
                  onClick={() => setPretty((prev) => !prev)}
                >
                  <DialogIcon name="info" size={12} className="ti" />
                  <span className="tool-label">{t('memcachedValueViewer.prettyPrintJson')}</span>
                </button>
                <button
                  aria-pressed={wrap}
                  className={`tool${wrap ? ' on' : ''}`}
                  {...tipProps(wrap ? t('memcachedValueViewer.wordWrapClickSwitch') : t('memcachedValueViewer.clickRestoreWordWrap'))}
                  onClick={() => setWrap((prev) => !prev)}
                >
                  <DialogIcon name="text" size={12} className="ti" />
                  <span className="tool-label">{t('memcachedValueViewer.wordWrap')}</span>
                </button>
                <button className="tool" {...tipProps(t('valueViewer.reloadKey'))} onClick={refreshValue}>
                  <DialogIcon name="refresh" size={12} className="ti" />
                  <span className="tool-label">{t('common.refresh')}</span>
                </button>
                <button
                  type="button"
                  className={`tool string-more-btn${stringMoreMenu ? ' on' : ''}`}
                  aria-label={t('common.more')}
                  aria-haspopup="menu"
                  aria-expanded={stringMoreMenu !== null}
                  {...tipProps(t('common.more'))}
                  onClick={toggleStringMoreMenu}
                >
                  <DialogIcon name="more" size={12} className="ti" />
                  <span className="tool-label">{t('common.more')}</span>
                </button>
              </div>
              <span className="spacer" />
              <FilterBox value={filter} onChange={setFilter} placeholder={t('memcachedValueViewer.searchValueContent')} className="string-filter" />
            </div>
          ) : value.type === 'hash' ? (
            <div className="value-toolbar">
              {/* 操作顺序与其他类型一致，窄面板允许换行 */}
              <div className="seg-group">
              <button className="tool" {...tipProps(t('valueViewer.copyScope'))} onClick={(event) => openTransferMenu(event, 'copy')}>
                <DialogIcon name="copy" size={12} className="ti" />
                <span className="tool-label">{t('common.copy')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.exportScope'))} onClick={(event) => openTransferMenu(event, 'export')}>
                <DialogIcon name="export" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.export')}</span>
              </button>
              <button
                className="tool main-action"
                {...tipProps(t('valueViewer.addField'))}
                onClick={() => hashEditor.setAddingField(true)}
              >
                <DialogIcon name="add" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.add')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.reloadKey'))} onClick={refreshValue}>
                <DialogIcon name="refresh" size={12} className="ti" />
                <span className="tool-label">{t('common.refresh')}</span>
              </button>
              {/* 分隔线：动作按钮与「自动刷新」开关语义不同，用一条竖线分组 */}
              <span className="seg-divider" aria-hidden="true" />
              <AutoRefreshSwitch value={autoRefresh} onChange={setAutoRefresh} />
              </div>

              <span className="spacer" />
              <FilterBox value={filter} onChange={setFilter} placeholder={t('valueViewer.searchFields')} className="field-filter" />
            </div>
          ) : value.type === 'list' ? (
            <div className="value-toolbar">
              {/* 操作顺序与其他类型一致，窄面板允许换行 */}
              <div className="seg-group">
              <button className="tool" {...tipProps(t('valueViewer.copyScope'))} onClick={(event) => openTransferMenu(event, 'copy')}>
                <DialogIcon name="copy" size={12} className="ti" />
                <span className="tool-label">{t('common.copy')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.exportScope'))} onClick={(event) => openTransferMenu(event, 'export')}>
                <DialogIcon name="export" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.export')}</span>
              </button>
              <button
                className="tool main-action"
                {...tipProps(t('valueViewer.appendElementEnd'))}
                onClick={() => listEditor.openInsertDialog(null, 'after')}
              >
                <DialogIcon name="add" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.append')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.reloadKey'))} onClick={refreshValue}>
                <DialogIcon name="refresh" size={12} className="ti" />
                <span className="tool-label">{t('common.refresh')}</span>
              </button>
              {/* 分隔线：动作按钮与「自动刷新」开关语义不同，用一条竖线分组 */}
              <span className="seg-divider" aria-hidden="true" />
              <AutoRefreshSwitch value={autoRefresh} onChange={setAutoRefresh} />
              </div>

              <span className="spacer" />
              <FilterBox value={filter} onChange={setFilter} placeholder={t('valueViewer.searchElements')} className="list-filter" />
            </div>
          ) : value.type === 'set' ? (
            <div className="value-toolbar">
              {/* 操作顺序与其他类型一致，窄面板允许换行 */}
              <div className="seg-group">
              <button className="tool" {...tipProps(t('valueViewer.copyScope'))} onClick={(event) => openTransferMenu(event, 'copy')}>
                <DialogIcon name="copy" size={12} className="ti" />
                <span className="tool-label">{t('common.copy')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.exportScope'))} onClick={(event) => openTransferMenu(event, 'export')}>
                <DialogIcon name="export" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.export')}</span>
              </button>
              <button
                className="tool main-action"
                {...tipProps(t('valueViewer.addMemberUnique'))}
                onClick={() => setEditor.setAddingMember(true)}
              >
                <DialogIcon name="add" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.add')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.reloadKey'))} onClick={refreshValue}>
                <DialogIcon name="refresh" size={12} className="ti" />
                <span className="tool-label">{t('common.refresh')}</span>
              </button>
              {/* 分隔线：动作按钮与「自动刷新」开关语义不同，用一条竖线分组 */}
              <span className="seg-divider" aria-hidden="true" />
              <AutoRefreshSwitch value={autoRefresh} onChange={setAutoRefresh} />
              </div>

              <span className="spacer" />
              <FilterBox value={filter} onChange={setFilter} placeholder={t('valueViewer.searchMembers')} className="list-filter" />
            </div>
          ) : value.type === 'zset' ? (
            <div className="value-toolbar zset-toolbar">
              {/* 操作顺序与其他类型一致，窄面板允许换行 */}
              <div className="seg-group">
              <button
                type="button"
                className="tool"
                aria-label={t('common.copy')}
                {...tipProps(t('valueViewer.copyScope'))}
                onClick={(event) => openTransferMenu(event, 'copy')}
              >
                <DialogIcon name="copy" size={12} className="ti" />
                <span className="tool-label">{t('common.copy')}</span>
              </button>
              <button
                type="button"
                className="tool main-action"
                aria-label={t('valueViewer.add')}
                {...tipProps(t('valueViewer.addMemberKeepScore'))}
                onClick={() => zsetEditor.setAddingZset(true)}
              >
                <DialogIcon name="add" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.add')}</span>
              </button>
              <button
                type="button"
                className="tool"
                aria-label={t('common.refresh')}
                {...tipProps(t('valueViewer.reloadKey'))}
                onClick={refreshValue}
              >
                <DialogIcon name="refresh" size={12} className="ti" />
                <span className="tool-label">{t('common.refresh')}</span>
              </button>
              {/* 全局查询入口：两项收进「更多操作」，避免窄屏下与自动刷新堆叠挤压 */}
              <button
                type="button"
                className={`tool zset-query-more-btn${zsetQueryMode !== null ? ' on' : ''}`}
                aria-label={t('common.moreActions')}
                aria-haspopup="menu"
                aria-expanded={zsetQueryMenu !== null}
                {...tipProps(t('common.moreActions'))}
                onClick={toggleZsetQueryMenu}
              >
                <DialogIcon name="more" size={12} className="ti" />
                <span className="tool-label">{t('common.moreActions')}</span>
              </button>
              {/* 分隔线：动作按钮与「自动刷新」开关语义不同，用一条竖线分组 */}
              <span className="seg-divider" aria-hidden="true" />
              <AutoRefreshSwitch value={autoRefresh} onChange={setAutoRefresh} />
              </div>

              <span className="spacer" />
              <div className="zset-query-launch">
                {/* 筛选已加载：只过滤当前已加载列表；进入全局查询时禁用但保留筛选词 */}
                <FilterBox
                  value={filter}
                  onChange={setFilter}
                  placeholder={t('valueViewer.searchLoadedMembers', { count: countValueRecords(value) })}
                  className="list-filter zset-loaded-filter"
                  disabled={zsetQueryMode !== null}
                />
              </div>
            </div>
          ) : value.type === 'stream' ? (
            /* stream 为只读日志：历史 entry 只读，但提供 XADD 追加新消息 */
            <div className="value-toolbar">
              {/* 操作顺序与其他类型一致，窄面板允许换行 */}
              <div className="seg-group">
              <button
                className="tool"
                {...tipProps(t('valueViewer.copyScope'))}
                onClick={(event) => openTransferMenu(event, 'copy')}
              >
                <DialogIcon name="copy" size={12} className="ti" />
                <span className="tool-label">{t('common.copy')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.exportScope'))} onClick={(event) => openTransferMenu(event, 'export')}>
                <DialogIcon name="export" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.export')}</span>
              </button>
              <button
                className="tool main-action"
                {...tipProps(t('valueViewer.appendMessage'))}
                onClick={() => streamEditor.setAddingEntry(true)}
              >
                <DialogIcon name="add" size={12} className="ti" />
                <span className="tool-label">{t('valueViewer.append')}</span>
              </button>
              <button className="tool" {...tipProps(t('stream.trimHint'))} onClick={() => setTrimVisible(true)}>
                <DialogIcon name="collapse" size={12} className="ti" />
                <span className="tool-label">{t('stream.trim')}</span>
              </button>
              <button className="tool" {...tipProps(t('valueViewer.reloadKey'))} onClick={refreshValue}>
                <DialogIcon name="refresh" size={12} className="ti" />
                <span className="tool-label">{t('common.refresh')}</span>
              </button>
              {/* 分隔线：动作按钮与「自动刷新」开关语义不同，用一条竖线分组 */}
              <span className="seg-divider" aria-hidden="true" />
              <AutoRefreshSwitch value={autoRefresh} onChange={setAutoRefresh} />
              </div>

              <span className="spacer" />
              <FilterBox value={filter} onChange={setFilter} placeholder={t('valueViewer.searchEntries')} className="list-filter" />
            </div>
          ) : searchable ? (
            <div className="value-toolbar">
              <FilterBox value={filter} onChange={setFilter} placeholder={searchPlaceholder} />
              <span className="counter mono">
                {matchedCount} / {totalCount}
              </span>
            </div>
          ) : null}

          {/* 值区外层：承载刷新时的轻量 loading 遮罩（不改变内部布局） */}
          <div
            className="value-area"
            ref={areaRef}
            style={{ '--index-digits': String(value.length ?? countValueRecords(value)).length } as React.CSSProperties}
          >
            {/* 树形格式自带工具条与内边距：外层 value-body 的 padding 归零，
                其他格式（原文/JSON 美化/解码视图等）保持原有 12px 8px 不变 */}
            <div className={`value-body${value.type === 'string' && valueFormats.format === 'tree' ? ' value-body-tree' : ''}`}>
              {value.type === 'stream' ? (
                <div className="stream-tabs">
                  <button
                    className={streamTab === 'messages' ? 'on' : ''}
                    onClick={() => setStreamTab('messages')}
                  >
                    {t('streamGroups.tabMessages')}
                  </button>
                  {capabilities.streamGroups ? (
                    <>
                      <button
                        className={streamTab === 'groups' ? 'on' : ''}
                        onClick={() => setStreamTab('groups')}
                      >
                        {t('streamGroups.tabGroups')}
                      </button>
                      <button
                        className={streamTab === 'pending' ? 'on' : ''}
                        onClick={() => setStreamTab('pending')}
                      >
                        {t('streamGroups.tabPending')}
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
              {value.type === 'string' && !keyword && valueFormats.format ? (
                <ValueFormatView formats={valueFormats} keyName={value.key} />
              ) : value.type === 'string' && !keyword && stringEditor.stringEditing ? (
                /* string 行内编辑态：取消/保存按钮置于文本框上方 */
                <div className="text-edit-area">
                  <div className="edit-actions">
                    <span className="edit-hint">{t('memcachedValueViewer.editingEscCancelCtrlEnter')}</span>
                    <span className="spacer" />
                    <button className="tool" disabled={stringEditor.stringSaving} onClick={stringEditor.cancelStringEdit}>
                      <DialogIcon name="cancel" size={12} className="ti" />
                      {t('common.cancel')}
                    </button>
                    <button
                      className="tool primary"
                      disabled={stringEditor.stringSaving}
                      onClick={() => void stringEditor.saveStringEdit()}
                    >
                      <DialogIcon name="save" size={12} className="ti" />
                      {stringEditor.stringSaving ? t('common.saving') : t('common.save')}
                    </button>
                  </div>
                  <textarea
                    ref={stringEditor.stringEditRef}
                    readOnly={stringEditor.stringSaving}
                    value={stringEditor.stringDraft}
                    onChange={(event) => stringEditor.setStringDraft(event.target.value)}
                    className="text-edit mono"
                    wrap={wrap ? 'soft' : 'off'}
                    spellCheck={false}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        stringEditor.cancelStringEdit()
                      } else if (event.key === 'Enter' && event.ctrlKey) {
                        event.preventDefault()
                        void stringEditor.saveStringEdit()
                      }
                    }}
                  />
                </div>
              ) : value.type === 'string' && !keyword ? (
                /*
                 * string：无搜索时逐行渲染（左侧行号列 + 行文本，双击进入编辑）。
                 *
                 * 用虚拟滚动而不是「超过 N 行就整块渲染」——
                 * 后者会让大值完全没有行号（getConfigPub 140 行即踩中），
                 * 用户看到的就是"行号消失、内容错位"。
                 * 虚拟滚动下 DOM 节点数只与视口高度有关，行号在任何行数下都存在。
                 */
                <>
                  <VirtualStringLines
                    lines={stringEditor.stringLines}
                    wrap={wrap}
                    onDoubleClick={stringEditor.enterStringEditExplicit}
                  />
                  {/* 超大 string 分段加载：还有未读字节时提供续读入口 */}
                  <LoadMoreButton
                    value={value}
                    loading={sessionState.loadingMoreValue}
                    onLoad={() => void loadMoreValue(value.key)}
                  />
                  {/*
                    只读标记：与 hash/list/set/zset/stream 放在同一位置 ——
                    值区底部的 .row-tip 行。其它类型的表格用 sticky 吸底，
                    string 是纯文本块，这里用普通吸底行达成同样的视觉位置：
                    贴住值区底边、始终可见（不随文本滚动）。

                    位置统一的意义：用户在任意类型下"只读"都在同一个地方，
                    不用每换一种类型就重新找一遍。
                  */}
                  <p className="row-tip text-row-tip">
                    <span className="tip-text">
                      {valueFormats.format == null && detectionText
                        ? detectionText
                        : t('memcachedValueViewer.doubleClickTextEditUse')}
                    </span>
                    <span
                      className="readonly-tag"
                      {...tipProps(t('memcachedValueViewer.valueAreaReadOnlyModify'))}
                    >
                      {t('valueViewer.readOnly')}
                    </span>
                  </p>
                </>
              ) : value.type === 'string' ? (
                /* string 搜索态：只显示命中行（带原始行号），命中片段高亮。同样虚拟滚动 */
                stringEditor.stringFilteredLines.length ? (
                  <VirtualStringLines
                    lines={stringEditor.stringFilteredLines}
                    filterKey={keyword}
                    wrap={wrap}
                    renderLine={(line) =>
                      stringEditor.highlightSegments(line.text).map((seg, i) =>
                        seg.hit ? (
                          <mark key={i} className="hit">
                            {seg.text}
                          </mark>
                        ) : (
                          <span key={i}>{seg.text}</span>
                        ),
                      )
                    }
                  />
                ) : (
                  <p className="lines-empty">
                    {t('memcachedValueViewer.noMatchingLinesClearSearch')}
                    <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>{t('common.clear')}</button>
                  </p>
                )
              ) : value.type === 'hash' ? (
                /* hash：field / value 两列 */
                <div ref={tableRef} className="pair-table" style={colVars as React.CSSProperties}>
                  <div className={`pair-head resizable${capabilities.hashFieldTtl ? ' with-ttl' : ''}`}>
                    <span className="th idx-head">#</span>
                    <div className="th-cell">
                      <button className={`th sortable${sortKey === 'field' ? ' on' : ''}`} onClick={() => toggleSort('field')}>
                        field
                        <SortIcon direction={sortKey === 'field' ? (sortAsc ? 'asc' : 'desc') : null} />
                      </button>
                      <span
                        className="col-handle"
                        {...tipProps(t('valueViewer.dragResizeColumnDoubleClick'))}
                        onMouseDown={(event) => startColResize(event, 'field')}
                        onDoubleClick={(event) => {
                          event.stopPropagation()
                          resetColWidth('field')
                        }}
                      />
                    </div>
                    <div className="th-cell">
                      <button className={`th sortable${sortKey === 'value' ? ' on' : ''}`} onClick={() => toggleSort('value')}>
                        value
                        <SortIcon direction={sortKey === 'value' ? (sortAsc ? 'asc' : 'desc') : null} />
                      </button>
                      <span
                        className="col-handle"
                        {...tipProps(t('valueViewer.dragResizeColumnDoubleClick'))}
                        onMouseDown={(event) => startColResize(event, 'value')}
                        onDoubleClick={(event) => {
                          event.stopPropagation()
                          resetColWidth('value')
                        }}
                      />
                    </div>
                    {/* 字段级 TTL 列仅在服务端支持时渲染（Redis 7.4+） */}
                    {capabilities.hashFieldTtl ? (
                      <span className="th ttl-head" {...tipProps(t('valueViewer.fieldLevelTtl'))}>
                        TTL
                      </span>
                    ) : null}
                    <span className="th ops-head">{t('common.operation')}</span>
                  </div>
                  <VirtualRows
                    estimateHeight={dataRowHeight(settings.density)}
                    rows={hashEditor.hashView.rows}
                    rowKey={keyByField}
                    scrollRef={tableRef}
                    filterKey={keyword}
                    renderRow={(row) => (
                    <div
                      key={row.field}
                      className={`pair-row${capabilities.hashFieldTtl ? ' with-ttl' : ''}${
                        hashEditor.selectedField === row.field ? ' selected' : ''
                      }`}
                      onClick={() => hashEditor.selectRow(row.field)}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        hashEditor.openRowMenu(event, row)
                      }}
                      onDoubleClick={() => hashEditor.editRowByDoubleClick(row)}
                    >
                      <span className="pair-idx mono">{row.index}</span>
                      <span className="pair-key mono"><CellText text={row.field} /></span>
                      <pre className="pair-value mono"><CellText text={row.text} /></pre>
                      {capabilities.hashFieldTtl ? (
                        <span className="pair-ttl">
                          <button
                            className={`ttl-chip mono ${ttlTone(hashEditor.fieldTtls?.[row.field] ?? -1)}`}
                            {...tipProps(t('valueViewer.setExpirationForField', { field: row.field }))}
                            onClick={() =>
                              hashEditor.setTtlField({ field: row.field, ttl: hashEditor.fieldTtls?.[row.field] ?? -1 })
                            }
                          >
                            {hashEditor.loadingTtls ? '…' : formatTtl(hashEditor.fieldTtls?.[row.field] ?? -1)}
                          </button>
                        </span>
                      ) : null}
                      <span className="pair-ops">
                        {timestampHint(row.text, row.field)}
                        <button className="op" {...tipProps(t('valueViewer.copyFieldNameValue'))} onClick={() => void hashEditor.copyFieldRow(row)}>
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_COPY}
                          </svg>
                        </button>
                        <button className="op" {...tipProps(t('valueViewer.editField'))} onClick={() => hashEditor.openFieldEditor(row)}>
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_EDIT}
                          </svg>
                        </button>
                        <button className="op danger" {...tipProps(t('valueViewer.deleteField'))} onClick={() => void hashEditor.removeField(row.field)}>
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_DELETE}
                          </svg>
                        </button>
                      </span>
                    </div>
                    )}
                  />
                  {/* 底部占位：始终渲染，承接 flex 剩余空间，保证表格底边不悬空 */}
                  <p className="row-tip" data-empty={!hashEditor.hashView.rows.length}>
                    {!hashEditor.hashView.rows.length && keyword && (
                      <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>
                        <DialogIcon name="cancel" size={12} />{t('common.clear')}
                      </button>
                    )}
                    <span className="tip-text">
                      {hashEditor.hashView.rows.length
                        ? t('valueViewer.doubleClickRowEditField')
                        : totalCount
                          ? t('valueViewer.noMatchingFieldsClearSearch')
                          : t('valueViewer.hashNoFieldsYetUse')}
                    </span>
                    <LoadMoreButton
                      value={value}
                      loading={sessionState.loadingMoreValue}
                      onLoad={() => void loadMoreValue(value.key)}
                    />
                    <span className="readonly-tag" {...tipProps(t('valueViewer.tableReadOnlyUseContext'))}>
                      {t('valueViewer.readOnly')}
                    </span>
                  </p>
                </div>
              ) : value.type === 'list' ? (
                <div ref={tableRef} className="pair-table">
                  <div className="pair-head list-head">
                    <span className="th idx-head">#</span>
                    <button className={`th sortable${sortKey === 'value' ? ' on' : ''}`} onClick={() => toggleSort('value')}>
                      value
                      <SortIcon direction={sortKey === 'value' ? (sortAsc ? 'asc' : 'desc') : null} />
                    </button>
                    <span className="th ops-head">{t('common.operation')}</span>
                  </div>
                  <VirtualRows
                    estimateHeight={dataRowHeight(settings.density)}
                    rows={lineView.rows}
                    rowKey={keyByIndex}
                    scrollRef={tableRef}
                    filterKey={keyword}
                    renderRow={(row) => (
                    <div
                      key={row.index}
                      className={`pair-row list-row${selectedListIndex === row.index ? ' selected' : ''}`}
                      onClick={() => setSelectedListIndex((prev) => (prev === row.index ? null : row.index))}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        listEditor.openListMenu(event, row)
                      }}
                      onDoubleClick={() => listEditor.openListEditor(row)}
                    >
                      <span className="pair-idx mono" {...tipProps(t('valueViewer.actualPositionList'))}>
                        {row.index + 1}
                      </span>
                      <pre className="pair-value mono"><CellText text={row.text} /></pre>
                      <span className="pair-ops">
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.copyItemsContent'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void listEditor.copyListRow(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_COPY}
                          </svg>
                        </button>
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.editItem'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            listEditor.openListEditor(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_EDIT}
                          </svg>
                        </button>
                        <button
                          className="op danger"
                          {...tipProps(t('valueViewer.deleteItem'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void listEditor.removeListElement(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_DELETE}
                          </svg>
                        </button>
                      </span>
                    </div>
                    )}
                  />
                  <p className="row-tip" data-empty={!lineView.rows.length}>
                    {!lineView.rows.length && keyword && (
                      <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>
                        <DialogIcon name="cancel" size={12} />{t('common.clear')}
                      </button>
                    )}
                    <span className="tip-text">
                      {lineView.rows.length
                        ? t('valueViewer.doubleClickRowEditElement')
                        : totalCount
                          ? t('valueViewer.noMatchingElementsClearSearch')
                          : t('valueViewer.listNoElementsYet')}
                    </span>
                    <LoadMoreButton
                      value={value}
                      loading={sessionState.loadingMoreValue}
                      onLoad={() => void loadMoreValue(value.key)}
                    />
                    <span className="readonly-tag" {...tipProps(t('valueViewer.tableReadOnlyUseContext'))}>
                      {t('valueViewer.readOnly')}
                    </span>
                  </p>
                </div>
              ) : value.type === 'set' ? (
                /* set：表格形态，但无序 —— 无排序、无插入，表头仅序号 / member / 操作 */
                <div ref={tableRef} className="pair-table">
                  <div className="pair-head list-head">
                    <span className="th idx-head">#</span>
                    <span className="th">member</span>
                    <span className="th ops-head">{t('common.operation')}</span>
                  </div>
                  <VirtualRows
                    estimateHeight={dataRowHeight(settings.density)}
                    rows={lineView.rows}
                    rowKey={keyByIndex}
                    scrollRef={tableRef}
                    filterKey={keyword}
                    renderRow={(row) => (
                    <div
                      key={row.index}
                      className={`pair-row list-row${selectedListIndex === row.index ? ' selected' : ''}`}
                      onClick={() => setSelectedListIndex((prev) => (prev === row.index ? null : row.index))}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        setEditor.openSetMenu(event, row)
                      }}
                      onDoubleClick={() => setEditor.openSetEditor(row)}
                    >
                      <span className="pair-idx mono" {...tipProps(t('valueViewer.lineCountOnlyNotStorage'))}>
                        {row.position}
                      </span>
                      <pre className="pair-value mono"><CellText text={row.text} /></pre>
                      <span className="pair-ops">
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.copyMember'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void setEditor.copySetMember(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_COPY}
                          </svg>
                        </button>
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.editMember'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            setEditor.openSetEditor(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_EDIT}
                          </svg>
                        </button>
                        <button
                          className="op danger"
                          {...tipProps(t('common.deleteMember'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void setEditor.removeSetMember(row.text)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_DELETE}
                          </svg>
                        </button>
                      </span>
                    </div>
                    )}
                  />
                  <p className="row-tip" data-empty={!lineView.rows.length}>
                    {!lineView.rows.length && keyword && (
                      <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>
                        <DialogIcon name="cancel" size={12} />{t('common.clear')}
                      </button>
                    )}
                    <span className="tip-text">
                      {lineView.rows.length
                        ? t('valueViewer.setMemberHint')
                        : totalCount
                          ? t('valueViewer.noMatchingMembersClearSearch')
                          : t('valueViewer.setNoMembersYet')}
                    </span>
                    <LoadMoreButton
                      value={value}
                      loading={sessionState.loadingMoreValue}
                      onLoad={() => void loadMoreValue(value.key)}
                    />
                    <span className="readonly-tag" {...tipProps(t('valueViewer.tableReadOnlyUseContext'))}>
                      {t('valueViewer.readOnly')}
                    </span>
                  </p>
                </div>
              ) : value.type === 'zset' && zsetQueryMode ? (
                <ZsetQueryPanel
                  connectionId={sessionState.activeId ?? ''}
                  db={sessionState.activeDb}
                  keyName={value.key}
                  mode={zsetQueryMode}
                  initialMember={filter}
                  onExit={closeZsetQuery}
                />
              ) : value.type === 'zset' ? (
                /* zset：表格形态，member / score 两列，序号即当前排名 */
                <div ref={tableRef} className="pair-table" style={colVars as React.CSSProperties}>
                  <div className="pair-head zset-head resizable">
                    <span className="th idx-head">#</span>
                    <div className="th-cell">
                      <button className={`th sortable${sortKey === 'member' ? ' on' : ''}`} onClick={() => toggleSort('member')}>
                        member
                        <SortIcon direction={sortKey === 'member' ? (sortAsc ? 'asc' : 'desc') : null} />
                      </button>
                      {/* 仅 member 列可拖拽；score 列由余量驱动，不提供手柄 */}
                      <span
                        className="col-handle"
                        {...tipProps(t('valueViewer.dragResizeColumnDoubleClick'))}
                        onMouseDown={(event) => startColResize(event, 'field')}
                        onDoubleClick={(event) => {
                          event.stopPropagation()
                          resetColWidth('field')
                        }}
                      />
                    </div>
                    <div className="th-cell">
                      <button
                        className={`th sortable score-head${sortKey === 'value' ? ' on' : ''}`}
                        onClick={() => toggleSort('value')}
                      >
                        score
                        <SortIcon
                          direction={
                            sortKey === 'value'
                              ? sortAsc
                                ? 'asc'
                                : 'desc'
                              : sortKey === null
                                ? 'desc'
                                : null
                          }
                        />
                      </button>
                    </div>
                    <span className="th ops-head">{t('common.operation')}</span>
                  </div>
                  <VirtualRows
                    estimateHeight={dataRowHeight(settings.density)}
                    rows={lineView.rows}
                    rowKey={keyByIndex}
                    scrollRef={tableRef}
                    filterKey={keyword}
                    renderRow={(row) => {
                      const readOnly = zsetEditor.rowIsReadOnly(row)
                      const specialMember =
                        row.memberMissing === true || row.memberLossy === true || row.left === ''
                      return (
                      <div
                        key={row.index}
                        className={`pair-row zset-row${selectedListIndex === row.index ? ' selected' : ''}${readOnly ? ' readonly-row' : ''}`}
                        onClick={() => setSelectedListIndex((prev) => (prev === row.index ? null : row.index))}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          zsetEditor.openZsetMenu(event, row)
                        }}
                        onDoubleClick={() => zsetEditor.openZsetEditor(row)}
                      >
                        <span
                          data-rank={row.rank}
                          className={`pair-idx mono${row.rank == null ? ' unknown' : ''}`}
                          {...tipProps(
                            valueAt
                              ? `${t('valueViewer.globalRankingByScore')} · ${new Date(valueAt).toLocaleTimeString()}`
                              : t('valueViewer.globalRankingByScore'),
                          )}
                        >
                          {row.rank == null ? t('valueViewer.unknownRank') : <span>{row.rank}</span>}
                        </span>
                        <span
                          className={`pair-key mono ellipsis${specialMember ? ' zset-special-member' : ''}`}
                          {...(specialMember ? tipProps(
                            row.memberMissing
                              ? t('valueEditorZset.missingMemberLabel')
                              : row.memberLossy
                                ? t('valueEditorZset.lossyMemberReadonly')
                                : row.left === ''
                                  ? t('valueEditorZset.emptyMemberLabel')
                                  : row.left,
                          ) : {})}
                        >
                          {!specialMember && <MemberMark member={row.left} />}
                          <CellText text={zsetEditor.displayMember(row.left, row.memberMissing)}
                            readable={!!row.left && !row.memberMissing && !row.memberLossy} />
                          {row.memberLossy || row.memberMissing ? (
                            <span className="zset-inline-tag">
                              {t('valueViewer.readOnly')}
                            </span>
                          ) : null}
                        </span>
                        {/* 显示用最短往返（去掉服务端 %.17g 的冗余位）；提示里给原始值，
                            复制 / ZADD / 编辑仍走原始分数字符串，不会把取整值写回 Redis */}
                        <pre className="pair-value mono score" {...tipProps(row.text)}>
                          {formatScore(row.text)}
                          {zsetEditor.zsetStats.scaleMax !== null && (
                            <span className="score-track" aria-hidden="true">
                              <span style={{ width: `${row.score / zsetEditor.zsetStats.scaleMax * 100}%` }} />
                            </span>
                          )}
                        </pre>
                        <span className="pair-ops">
                          {timestampHint(row.text)}
                          <button
                            className="op"
                            disabled={readOnly}
                            {...tipProps(t('valueViewer.copyMember'))}
                            onClick={(event) => {
                              event.stopPropagation()
                              void zsetEditor.copyZsetMember(row)
                            }}
                          >
                            <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                              {ICON_COPY}
                            </svg>
                          </button>
                          <button
                            className="op"
                            disabled={readOnly}
                            {...tipProps(t('valueViewer.editMember'))}
                            onClick={(event) => {
                              event.stopPropagation()
                              zsetEditor.openZsetEditor(row)
                            }}
                          >
                            <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                              {ICON_EDIT}
                            </svg>
                          </button>
                          <button
                            className="op danger"
                            disabled={readOnly}
                            {...tipProps(t('common.deleteMember'))}
                            onClick={(event) => {
                              event.stopPropagation()
                              void zsetEditor.removeZsetMember(row)
                            }}
                          >
                            <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                              {ICON_DELETE}
                            </svg>
                          </button>
                        </span>
                      </div>
                      )
                    }}
                  />
                  <p className="row-tip" data-empty={!lineView.rows.length}>
                    {!lineView.rows.length && keyword && (
                      <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>
                        <DialogIcon name="cancel" size={12} />{t('common.clear')}
                      </button>
                    )}
                    <span className="tip-text">
                      {lineView.rows.length
                        ? sortKey === 'member'
                          ? t('valueViewer.memberSortScopeHint', {
                              loaded: countValueRecords(value),
                              total: value.length ?? countValueRecords(value),
                            })
                          : t('valueViewer.memberHintSort')
                        : totalCount
                          ? keyword
                            ? t('valueViewer.noMatchingInLoadedScope', {
                                loaded: countValueRecords(value),
                                total: value.length ?? countValueRecords(value),
                              })
                            : t('valueViewer.noMatchingMembersClearSearch')
                          : t('valueViewer.zsetNoMembersYet')}
                    </span>
                    {keyword && !lineView.rows.length ? (
                      <button
                        type="button"
                        className="scope-hint-btn"
                        onClick={() => openZsetQuery('exact')}
                      >
                        {t('valueViewer.globalLookupAction')}
                      </button>
                    ) : null}
                    <LoadMoreButton
                      value={value}
                      loading={sessionState.loadingMoreValue}
                      onLoad={() => void loadMoreValue(value.key)}
                    />
                    <span className="readonly-tag" {...tipProps(t('valueViewer.tableReadOnlyUseContext'))}>
                      {t('valueViewer.readOnly')}
                    </span>
                  </p>
                </div>
              ) : value.type === 'stream' && streamTab !== 'messages' ? (
                <StreamAdminPanel
                  keyName={value.key}
                  tab={streamTab}
                  initialGroup={streamGroup}
                  pendingIdle={capabilities.streamPendingIdle}
                  onOpenPending={(group) => {
                    setStreamGroup(group)
                    setStreamTab('pending')
                  }}
                />
              ) : (
                /* stream：表格形态，entry ID / 字段 两列；只读，操作列仅复制与查看 */
                <div ref={tableRef} className="pair-table" style={colVars as React.CSSProperties}>
                  <div className="pair-head stream-head">
                    <span className="th idx-head">#</span>
                    <button className={`th sortable${sortKey === 'member' ? ' on' : ''}`} onClick={() => toggleSort('member')}>
                      entry ID
                      <SortIcon direction={sortKey === 'member' ? (sortAsc ? 'asc' : 'desc') : null} />
                    </button>
                    <div className="th-cell">
                      <span className="th">{t('common.field')}</span>
                      {/* stream 只读，字段列不提供拖拽 */}
                    </div>
                    <span className="th ops-head">{t('common.operation')}</span>
                  </div>
                  <VirtualRows
                    estimateHeight={dataRowHeight(settings.density)}
                    rows={streamEditor.streamView.rows}
                    rowKey={keyByIndex}
                    scrollRef={tableRef}
                    filterKey={keyword}
                    renderRow={(row) => (
                    <div
                      key={row.index}
                      className={`pair-row stream-row${selectedListIndex === row.index ? ' selected' : ''}`}
                      onClick={() => setSelectedListIndex((prev) => (prev === row.index ? null : row.index))}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        streamEditor.openStreamMenu(event, row)
                      }}
                    >
                      <span className="pair-idx mono">{row.index + 1}</span>
                      <span className="pair-key mono ellipsis" {...tipProps(streamEditor.streamIdOf(row))}>
                        {row.left}
                      </span>
                      <pre className="pair-value mono"><CellText text={row.text} /></pre>
                      <span className="pair-ops">
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.copyEntryId'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void streamEditor.copyStreamId(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_COPY}
                          </svg>
                        </button>
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.copyFieldContent'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            void streamEditor.copyStreamFields(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_TEXT}
                          </svg>
                        </button>
                        <button
                          className="op"
                          {...tipProps(t('valueViewer.viewFullContent'))}
                          onClick={(event) => {
                            event.stopPropagation()
                            streamEditor.openStreamViewer(row)
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="ico" aria-hidden="true">
                            {ICON_EYE}
                          </svg>
                        </button>
                      </span>
                    </div>
                    )}
                  />
                  <div className="row-tip" data-empty={!streamEditor.streamView.rows.length}>
                    {!streamEditor.streamView.rows.length && keyword && (
                      <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>
                        <DialogIcon name="cancel" size={12} />{t('common.clear')}
                      </button>
                    )}
                    <span className="tip-text">
                      {streamEditor.streamView.rows.length
                        ? t('valueViewer.streamReadOnlyLogRight')
                        : totalCount
                          ? t('valueViewer.noMatchingEntriesClearSearch')
                          : t('valueViewer.streamNoEntriesYet')}
                    </span>
                    <LoadMoreButton
                      value={value}
                      loading={sessionState.loadingMoreValue}
                      onLoad={() => void loadMoreValue(value.key)}
                    />
                    <span className="readonly-tag" {...tipProps(t('valueViewer.streamAppendOnlyLogHistorical'))}>
                      {t('valueViewer.readOnly')}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* 刷新当前键：值区居中 loading，不改动内部布局 */}
            {refreshing ? (
              <div className="value-refreshing">
                <span className="spinner" />
                <span className="refresh-text">{t('memcachedValueViewer.refreshing')}</span>
              </div>
            ) : null}
          </div>

        </>
      ) : loading ? (
        <SkeletonValue />
      ) : (
        <div className="blank">
          <div className="blank-inner">
            <span className="blank-badge">Keyper</span>
            <p>{t('valueViewer.selectKeyMiddleListView')}</p>
            <p className="blank-hint">
              {t('valueViewer.browseAllSixTypes')}
            </p>
          </div>
        </div>
      )}

      {/* ---------------- 行右键菜单（Teleport 到 body，五套按类型共用 RowMenuMask） ---------------- */}
      {/*
        所有 portal 浮层只在激活标签上挂载。
        portal 挂在 body 上，Activity 的 display:none 管不到它们；
        不按 active 门控的话，切走后隐藏标签的菜单 / 弹窗会留在屏幕上。
        这里只卸载浮层本身，浮层的开关状态（如 renameVisible）仍保留，
        切回来时能恢复原样。
      */}
      {active ? (
        <>
      {zsetQueryMenu && value?.type === 'zset' ? (
        <RowMenuMask onClose={() => setZsetQueryMenu(null)}>
          <div
            className="row-menu s-value-viewer zset-query-menu"
            role="menu"
            aria-label={t('zsetQuery.modeGroupLabel')}
            style={{ top: `${zsetQueryMenu.top}px`, left: `${zsetQueryMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head">{t('common.moreActions')}</div>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              onClick={() => {
                const origin = zsetQueryMenu
                const anchor = origin
                  ? { left: origin.left, top: origin.top, bottom: origin.top }
                  : { left: 8, top: 8, bottom: 8 }
                setZsetQueryMenu(null)
                openTransferMenuAt('export', anchor, origin ? { ...origin, menu: 'zset' } : undefined)
              }}
            >
              <DialogIcon name="export" size={13} className="rm-icon" />
              <span>{t('valueViewer.export')}</span>
            </button>
            <div className="rm-sep" />
            <button
              type="button"
              role="menuitem"
              className={`rm-item${zsetQueryMode === 'exact' ? ' active' : ''}`}
              onClick={() => openZsetQuery('exact')}
            >
              <DialogIcon name="search" size={13} className="rm-icon" />
              <span>{t('zsetQuery.exactTab')}</span>
              {zsetQueryMode === 'exact' ? <DialogIcon name="check" size={12} className="rm-check" /> : null}
            </button>
            <button
              type="button"
              role="menuitem"
              className={`rm-item${zsetQueryMode === 'range' ? ' active' : ''}`}
              onClick={() => openZsetQuery('range')}
            >
              <DialogIcon name="list" size={13} className="rm-icon" />
              <span>{t('zsetQuery.rangeTab')}</span>
              {zsetQueryMode === 'range' ? <DialogIcon name="check" size={12} className="rm-check" /> : null}
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {stringMoreMenu && value?.type === 'string' ? (
        <RowMenuMask onClose={() => setStringMoreMenu(null)}>
          <div
            className="row-menu s-value-viewer string-more-menu"
            role="menu"
            aria-label={t('common.more')}
            style={{ top: `${stringMoreMenu.top}px`, left: `${stringMoreMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head">{t('common.moreActions')}</div>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              disabled={valueFormats.format != null}
              {...tipProps(
                valueFormats.format
                  ? t('valueFormats.editDisabled')
                  : t('memcachedValueViewer.enterEditMode'),
              )}
              onClick={() => {
                setStringMoreMenu(null)
                stringEditor.enterStringEditExplicit()
              }}
            >
              <DialogIcon name="edit" size={13} className="rm-icon" />
              <span>{t('common.edit')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              onClick={() => {
                const origin = stringMoreMenu
                const anchor = origin
                  ? { left: origin.left, top: origin.top, bottom: origin.top }
                  : { left: 8, top: 8, bottom: 8 }
                setStringMoreMenu(null)
                openTransferMenuAt('copy', anchor, origin ? { ...origin, menu: 'string' } : undefined)
              }}
            >
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('common.copy')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              onClick={() => {
                setStringMoreMenu(null)
                setReaderSnapshot({
                  text: typeof value.value === 'string' ? value.value : '',
                  partial: value.truncated || value.nextCursor != null,
                })
              }}
            >
              <DialogIcon name="eye" size={13} className="rm-icon" />
              <span>{t('valueViewer.reader')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              onClick={() => {
                const origin = stringMoreMenu
                const anchor = origin
                  ? { left: origin.left, top: origin.top, bottom: origin.top }
                  : { left: 8, top: 8, bottom: 8 }
                setStringMoreMenu(null)
                openTransferMenuAt('export', anchor, origin ? { ...origin, menu: 'string' } : undefined)
              }}
            >
              <DialogIcon name="export" size={13} className="rm-icon" />
              <span>{t('valueViewer.export')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {transferMenu && value ? (
        <RowMenuMask onClose={closeTransferMenu}>
          <div
            className="row-menu s-value-viewer transfer-menu"
            style={{ top: `${transferMenu.top}px`, left: `${transferMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head transfer-head">
              <span>
                {transferMenu.action === 'copy'
                  ? t('valueTransfer.menuTitleCopy')
                  : t('valueTransfer.menuTitleExport')}
              </span>
              {transferMenu.backTo ? (
                <button
                  type="button"
                  className="transfer-back"
                  aria-label={t('common.back')}
                  {...tipProps(t('common.back'))}
                  onClick={() => {
                    const origin = transferMenu.backTo
                    setTransferMenu(null)
                    if (!origin) return
                    if (origin.menu === 'string') setStringMoreMenu({ top: origin.top, left: origin.left })
                    else setZsetQueryMenu({ top: origin.top, left: origin.left })
                  }}
                >
                  <DialogIcon name="arrow-left" size={12} />
                </button>
              ) : null}
            </div>
            {(() => {
              const isString = value.type === 'string'
              const loadedBytes = isString
                ? utf8Bytes(typeof value.value === 'string' ? value.value : '')
                : 0
              const loaded = isString ? loadedBytes : countValueRecords(value)
              const total = isString
                ? (value.length ?? loadedBytes)
                : (value.length ?? countValueRecords(value))
              const exportable = checkFullExportable(value)
              const allLabel = isString
                ? t('valueTransfer.scopeAllString', { total })
                : t('valueTransfer.scopeAll', { total })
              const loadedLabel = isString
                ? t('valueTransfer.scopeLoadedString', { loaded })
                : t('valueTransfer.scopeLoaded', { loaded })
              return (
                <>
                  <button
                    className="rm-item"
                    disabled={!exportable.allowed}
                    {...tipProps(
                      !exportable.allowed
                        ? t('valueTransfer.fullExportDisabled')
                        : allLabel,
                    )}
                    onClick={() => runScopedTransfer('all')}
                  >
                    <DialogIcon name={transferMenu.action === 'copy' ? 'copy' : 'export'} size={13} className="rm-icon" />
                    <span className="transfer-option">
                      <span>{allLabel}</span>
                      {!exportable.allowed ? (
                        <small>{t('valueTransfer.fullExportDisabled')}</small>
                      ) : null}
                    </span>
                  </button>
                  <button className="rm-item" onClick={() => runScopedTransfer('loaded')}>
                    <DialogIcon name={transferMenu.action === 'copy' ? 'copy' : 'export'} size={13} className="rm-icon" />
                    <span>{loadedLabel}</span>
                  </button>
                  {!exportable.allowed ? (
                    <div className="transfer-warning">
                      {t('valueTransfer.fullExportDisabled')} · {t('valueTransfer.limitHint', {
                        count: VALUE_PAGE_MAX,
                      })}
                    </div>
                  ) : null}
                </>
              )
            })()}
          </div>
        </RowMenuMask>
      ) : null}

      {readerSnapshot ? (
        <TextReaderDialog {...readerSnapshot} onClose={() => setReaderSnapshot(null)} />
      ) : null}

      {hashEditor.rowMenu ? (
        <RowMenuMask onClose={hashEditor.closeRowMenu}>
          <div
            className="row-menu s-value-viewer"
            style={{ top: `${hashEditor.rowMenu.top}px`, left: `${hashEditor.rowMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head mono ellipsis" {...tipProps(hashEditor.rowMenu.row.field)}>
              {hashEditor.rowMenu.row.field}
            </div>

            {/* 分组一：复制字段本身 */}
            <div className="rm-group">{t('common.field')}</div>
            <button className="rm-item" onClick={() => hashEditor.runRowMenuAction((row) => void hashEditor.copyFieldName(row.field))}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyFieldName')}</span>
            </button>
            <button className="rm-item" onClick={() => hashEditor.runRowMenuAction(hashEditor.copyFieldValue)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyFieldValue')}</span>
            </button>
            <button className="rm-item" onClick={() => hashEditor.runRowMenuAction(hashEditor.copyFieldRow)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyNameValue')}</span>
            </button>

            {/* 分组二：复制为可直接执行的命令 / 结构 */}
            <div className="rm-group">{t('valueViewer.otherFormats')}</div>
            <button className="rm-item" onClick={() => hashEditor.runRowMenuAction(hashEditor.copyAsCommand)}>
              <DialogIcon name="terminal" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyHsetCommand')}</span>
            </button>
            <button className="rm-item" onClick={() => hashEditor.runRowMenuAction(hashEditor.copyAsJsonEntry)}>
              <DialogIcon name="document" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyJsonKeyValuePairs')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {listEditor.listMenu ? (
        <RowMenuMask onClose={listEditor.closeListMenu}>
          <div
            className="row-menu s-value-viewer"
            style={{ top: `${listEditor.listMenu.top}px`, left: `${listEditor.listMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head mono">{t('valueViewer.itemIndex', { index: listEditor.listMenu.row.index + 1 })}</div>

            <div className="rm-group">{t('common.copy')}</div>
            <button className="rm-item" onClick={() => listEditor.runListMenuAction(listEditor.copyListRow)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyFieldValue')}</span>
            </button>
            <button className="rm-item" onClick={() => listEditor.runListMenuAction(listEditor.copyListAsCommand)}>
              <DialogIcon name="terminal" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyLsetCommand')}</span>
            </button>
            <button className="rm-item" onClick={() => listEditor.runListMenuAction(listEditor.copyListAsJson)}>
              <DialogIcon name="document" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyJson')}</span>
            </button>

            <div className="rm-group">{t('valueViewer.position')}</div>
            <button
              className="rm-item"
              onClick={() => listEditor.runListMenuAction((row) => listEditor.openInsertDialog(row, 'before'))}
            >
              <DialogIcon name="arrow-up" size={13} className="rm-icon" />
              <span>{t('valueViewer.insertBeforeItem')}</span>
            </button>
            <button
              className="rm-item"
              onClick={() => listEditor.runListMenuAction((row) => listEditor.openInsertDialog(row, 'after'))}
            >
              <DialogIcon name="arrow-down" size={13} className="rm-icon" />
              <span>{t('valueViewer.insertAfterItem')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {setEditor.setMenu ? (
        <RowMenuMask onClose={setEditor.closeSetMenu}>
          <div
            className="row-menu s-value-viewer"
            style={{ top: `${setEditor.setMenu.top}px`, left: `${setEditor.setMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head mono ellipsis" {...tipProps(setEditor.setMenu.row.text)}>
              {setEditor.setMenu.row.text}
            </div>

            <div className="rm-group">{t('common.copy')}</div>
            <button className="rm-item" onClick={() => setEditor.runSetMenuAction(setEditor.copySetMember)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyMemberContent')}</span>
            </button>
            <button className="rm-item" onClick={() => setEditor.runSetMenuAction(setEditor.copySetAsCommand)}>
              <DialogIcon name="terminal" size={13} className="rm-icon" />
              <span>{t('valueViewer.copySaddCommand')}</span>
            </button>
            <button className="rm-item" onClick={() => setEditor.runSetMenuAction(setEditor.copySetAsJson)}>
              <DialogIcon name="document" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyJson')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {zsetEditor.zsetMenu ? (
        <RowMenuMask onClose={zsetEditor.closeZsetMenu}>
          <div
            className="row-menu s-value-viewer"
            style={{ top: `${zsetEditor.zsetMenu.top}px`, left: `${zsetEditor.zsetMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div
              className="rm-head mono ellipsis"
              {...tipProps(
                zsetEditor.zsetMenu.row.memberLossy
                  ? t('valueEditorZset.lossyMemberReadonly')
                  : zsetEditor.zsetMenu.row.left,
              )}
            >
              {zsetEditor.displayMember(
                zsetEditor.zsetMenu.row.left,
                zsetEditor.zsetMenu.row.memberMissing,
              )}
              {zsetEditor.zsetMenu.row.rank != null ? (
                <span className="rm-score">#{zsetEditor.zsetMenu.row.rank}</span>
              ) : null}
              <span className="rm-score">score {formatScore(zsetEditor.zsetMenu.row.text)}</span>
            </div>

            <div className="rm-group">{t('common.copy')}</div>
            <button
              className="rm-item"
              disabled={zsetEditor.rowIsReadOnly(zsetEditor.zsetMenu.row)}
              onClick={() => zsetEditor.runZsetMenuAction(zsetEditor.copyZsetMember)}
            >
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyMember')}</span>
            </button>
            <button className="rm-item" onClick={() => zsetEditor.runZsetMenuAction(zsetEditor.copyZsetScore)}>
              <DialogIcon name="text" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyScore')}</span>
            </button>
            <button
              className="rm-item"
              disabled={zsetEditor.rowIsReadOnly(zsetEditor.zsetMenu.row)}
              onClick={() => zsetEditor.runZsetMenuAction(zsetEditor.copyZsetAsCommand)}
            >
              <DialogIcon name="terminal" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyZaddCommand')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {streamEditor.streamMenu ? (
        <RowMenuMask onClose={streamEditor.closeStreamMenu}>
          <div
            className="row-menu s-value-viewer"
            style={{ top: `${streamEditor.streamMenu.top}px`, left: `${streamEditor.streamMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head mono ellipsis" {...tipProps(streamEditor.streamIdOf(streamEditor.streamMenu.row))}>
              {streamEditor.streamIdOf(streamEditor.streamMenu.row)}
            </div>

            {/* 查看排在最前：表格里的字段是截断的，右键的第一诉求通常是看全 */}
            <button className="rm-item" onClick={() => streamEditor.runStreamMenuAction(streamEditor.openStreamViewer)}>
              <DialogIcon name="eye" size={13} className="rm-icon" />
              <span>{t('valueViewer.viewFullContent')}</span>
            </button>

            <div className="rm-group">{t('common.copy')}</div>
            <button className="rm-item" onClick={() => streamEditor.runStreamMenuAction(streamEditor.copyStreamId)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyEntryId')}</span>
            </button>
            <button className="rm-item" onClick={() => streamEditor.runStreamMenuAction(streamEditor.copyStreamFields)}>
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyFieldContent')}</span>
            </button>

            <div className="rm-group">{t('valueViewer.otherFormats')}</div>
            <button className="rm-item" onClick={() => streamEditor.runStreamMenuAction(streamEditor.copyStreamAsCommand)}>
              <DialogIcon name="terminal" size={13} className="rm-icon" />
              <span>{t('valueViewer.copyXaddCommand')}</span>
            </button>

            <div className="rm-sep" />

            <button
              className="rm-item danger"
              onClick={() => streamEditor.runStreamMenuAction((row) => void streamEditor.deleteStreamEntry(row))}
            >
              <DialogIcon name="trash" size={13} className="rm-icon" />
              <span>{t('stream.deleteMessage')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {/* ---------------- 弹窗（拆至 valueViewer/ValueDialogs，状态仍由本组件持有） ---------------- */}
      {value ? (
        <ValueDialogs
          value={value}
          editVisible={editVisible}
          onCloseEdit={() => setEditVisible(false)}
          renameVisible={renameVisible}
          ttlVisible={ttlVisible}
          trimVisible={trimVisible}
          onRename={(next) => void handleRename(next)}
          onTtl={(next) => void handleTtl(next)}
          onTrim={(next) => void handleTrim(next)}
          onCancelRename={() => setRenameVisible(false)}
          onCancelTtl={() => setTtlVisible(false)}
          onCancelTrim={() => setTrimVisible(false)}
          hashEditor={hashEditor}
          listEditor={listEditor}
          setEditor={setEditor}
          zsetEditor={zsetEditor}
          streamEditor={streamEditor}
          listTotal={listStats.total}
        />
      ) : null}
        </>
      ) : null}
    </>
  )
}
