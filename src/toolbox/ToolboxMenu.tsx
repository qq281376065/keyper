import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { settings, settingsHolder, useSettings } from '@/services/settings'
import { globalActions } from '@/store/global'
import { useObservable } from '@/store/subscription'
import { resolveToolOrder, TOOLBOX_TOOLS } from './tools'
import { playIconStrokeDraw } from './iconFx'
import type { ToolboxCategory, ToolboxTool } from './types'
import './toolbox.css'

/** 面板首选宽度，窄窗口按视口留白收缩 */
const PANEL_WIDTH = 414
/** 面板与触发按钮的垂直间距 */
const PANEL_GAP = 6
/** 距视口边缘的最小留白 */
const VIEWPORT_MARGIN = 8
/** 磁贴网格列数（键盘排序按行跳转用，与 CSS grid-template-columns 保持一致） */
const GRID_COLS = 4
/** 按下后移动超过该距离（px）才视为拖拽，避免误触改变顺序 */
const DRAG_THRESHOLD = 5
/** 每页展示的工具数（4 列 × 4 行） */
const PAGE_SIZE = 16

type CategoryFilter = 'all' | ToolboxCategory

const CATEGORY_TABS: readonly { id: CategoryFilter; label: 'toolbox.catAll' | 'toolbox.catFormat' | 'toolbox.catCrypto' | 'toolbox.catConvert' | 'toolbox.catDev' }[] = [
  { id: 'all', label: 'toolbox.catAll' },
  { id: 'format', label: 'toolbox.catFormat' },
  { id: 'crypto', label: 'toolbox.catCrypto' },
  { id: 'convert', label: 'toolbox.catConvert' },
  { id: 'dev', label: 'toolbox.catDev' },
]

/** 标题插画的箱盖单独运动。渐变按实例隔离，保留朱砂色插画。 */
function ToolboxCase() {
  const gradient = useId()
  return (
    <svg className="toolbox-case" viewBox="0 0 40 34" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x2=".4" y2="1">
          <stop stopColor="#ff8767" />
          <stop offset="1" stopColor="#d32e19" />
        </linearGradient>
      </defs>
      <path fill="#ae2519" d="M2 14h36v14q0 4-4 4H6q-4 0-4-4Z" />
      <rect x="3" y="15" width="34" height="15" rx="3" fill={`url(#${gradient})`} />
      <path d="M4 28h31" stroke="#f7866a" />
      <g className="toolbox-case-lid">
        <rect x="13" y="3" rx="3" width="14" height="11" stroke="#9d271c" strokeWidth="3" fill="none" />
        <rect x="1" y="8" width="38" height="11" rx="3" fill="#ac2719" />
        <rect x="1" y="7" width="38" height="10" rx="3" fill={`url(#${gradient})`} />
        <path d="M4 8H36" stroke="#ffb6a1" />
        <rect className="toolbox-case-lock" x="16" y="14" width="8" height="8" rx="2" fill="#fff4d8" />
        <path d="M20 17v2" stroke="#af4322" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export interface ToolboxMenuProps {
  /**
   * 工具清单；不传时使用模块内置注册表（TOOLBOX_TOOLS）。
   * 传入自定义清单即可在其他页面复用同一套工具箱组件。
   */
  tools?: ToolboxTool[]
}

/**
 * 工具箱公共组件：顶栏入口按钮 + 下方弹出面板（标题栏 / 搜索 / 4 列磁贴 / 底部提示）。
 *
 * 定位方式与 ThemeSwitch / LanguageSwitch 一致：fixed 定位，
 * 面板以入口按钮为轴心水平居中并夹在视口内；点击遮罩或按 Esc 关闭。
 * 工具功能不写在这里——由工具清单条目的 `onSelect` 注入，本模块内维护。
 *
 * 工具排序（面板右上方「调整排序」按钮）：
 *   · 点击进入排序模式：搜索框换成排序条（提示 + 恢复默认 + 完成），磁贴可拖拽 / 方向键换位；
 *   · 顺序持久化到 settings.toolboxOrder（空数组 = 默认顺序）；读取时经 resolveToolOrder
 *     归一化，工具增删不会出现缺格 / 重复；
 *   · 拖拽用 Pointer Events 自绘（不依赖 HTML5 DnD 的拖影），松手即落盘；
 *     键盘：聚焦磁贴后按 ←/→/↑/↓ 每次移动一格（↑/↓ 跨一行 = 4 格）。
 */
export function ToolboxMenu({ tools = TOOLBOX_TOOLS }: ToolboxMenuProps) {
  const { locale, t } = useI18n()
  const { save } = useSettings()
  /* 订阅 settings store：toolboxOrder 变化（含设置读盘完成）时重算工具顺序 */
  useObservable(settingsHolder)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [searchActive, setSearchActive] = useState(false)
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  /* 翻页方向：驱动列表左右滑入动画；null = 未翻页（首次打开/搜索重置） */
  const [pageDir, setPageDir] = useState<'next' | 'prev' | null>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const [sortMode, setSortMode] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  /* 分类条溢出：可见分类数量 + “更多”菜单开关 */
  const [visibleCatCount, setVisibleCatCount] = useState(CATEGORY_TABS.length)
  const [moreOpen, setMoreOpen] = useState(false)
  const catRowRef = useRef<HTMLDivElement | null>(null)
  const catMeasureRef = useRef<HTMLDivElement | null>(null)
  const moreWrapRef = useRef<HTMLDivElement | null>(null)
  /* 拖拽中的 id（仅用于样式：被拖起的那一格抬升 + 半透明）；null = 未在拖拽 */
  const [dragId, setDragId] = useState<string | null>(null)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  /* 草稿顺序的同步副本：指针事件回调里要拿「最新」的 draft（state 闭包会滞后一帧） */
  const draftRef = useRef<string[]>([])
  /* 当前指针拖拽会话：按下即登记，移动超过阈值才置 active（松手才算一次排序） */
  const dragRef = useRef<{ id: string; pointerId: number; startX: number; startY: number; active: boolean } | null>(null)
  /* 磁贴 hover 的图标描边动画取消函数（移出磁贴 / 关闭面板时取消） */
  const iconFxRef = useRef<(() => void) | null>(null)

  /* 读取已保存的顺序并按注册表归一化（未知 id 忽略、缺失工具补末尾） */
  const orderedTools = resolveToolOrder(tools, settings.toolboxOrder)
  /* 排序模式展示草稿顺序；普通模式展示已保存顺序 */
  const viewTools = sortMode ? resolveToolOrder(tools, draft) : orderedTools

  function close(): void {
    iconFxRef.current?.()
    iconFxRef.current = null
    setOpen(false)
    setQuery('')
    setCategory('all')
    setHoverId(null)
    setPage(0)
    setPageDir(null)
    setSortMode(false)
    setDragId(null)
    setMoreOpen(false)
    dragRef.current = null
  }

  /* 磁贴 hover：图标按真实路径长度逐笔重绘一遍（线条级特效，见 ./iconFx.ts），并同步底栏动态简介 */
  function onCardPointerEnter(event: React.PointerEvent<HTMLButtonElement>, id: string): void {
    if (sortMode) return
    setHoverId(id)
    iconFxRef.current?.()
    const svg = event.currentTarget.querySelector<SVGSVGElement>('.toolbox-card-ic svg')
    iconFxRef.current = svg ? playIconStrokeDraw(svg) : null
  }

  function onCardPointerLeave(id: string): void {
    setHoverId((cur) => (cur === id ? null : cur))
    iconFxRef.current?.()
    iconFxRef.current = null
  }

  function positionPanel(): void {
    const rect = anchorRef.current?.getBoundingClientRect()
    if (rect) {
      /* 面板以入口图标为轴心水平居中；贴近窗口边缘时再夹进视口 */
      const centered = rect.left + rect.width / 2 - PANEL_WIDTH / 2
      const maxLeft = window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN
      setPosition({
        top: rect.bottom + PANEL_GAP,
        left: Math.min(Math.max(VIEWPORT_MARGIN, centered), Math.max(VIEWPORT_MARGIN, maxLeft)),
      })
    }
  }

  useLayoutEffect(() => {
    if (!open) return
    positionPanel()
    window.addEventListener('resize', positionPanel)
    return () => window.removeEventListener('resize', positionPanel)
  }, [open])

  function openPanel(): void {
    setQuery('')
    setCategory('all')
    setHoverId(null)
    setPage(0)
    setPageDir(null)
    setSortMode(false)
    setMoreOpen(false)
    setSearchActive(false)
    setOpen(true)
  }

  function toggle(): void {
    if (open) {
      close()
      return
    }
    openPanel()
  }

  /* 页签栏右键菜单的「打开工具箱」入口（与入口按钮走同一套定位与复位逻辑） */
  useEffect(() => {
    const onOpenToolbox = (): void => openPanel()
    window.addEventListener('keyper:open-toolbox', onOpenToolbox)
    return () => window.removeEventListener('keyper:open-toolbox', onOpenToolbox)
  })

  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (!open || event.isComposing) return
      if (event.key === '/' && !sortMode && !event.ctrlKey && !event.altKey && !event.metaKey &&
          event.target !== searchRef.current) {
        event.preventDefault()
        setMoreOpen(false)
        setSearchActive(true)
        searchRef.current?.focus()
        return
      }
      if (!sortMode && !moreOpen && !event.ctrlKey && !event.altKey && !event.metaKey &&
          (event.key === 'PageUp' || event.key === 'PageDown')) {
        event.preventDefault()
        goPage(safePage + (event.key === 'PageDown' ? 1 : -1))
        return
      }
      if (event.key !== 'Escape') return
      event.preventDefault()
      /* “更多分类”下拉打开时，Esc 先收起下拉，不直接关整个工具箱 */
      if (moreOpen) {
        setMoreOpen(false)
        return
      }
      /* 排序模式里 Esc 先退出排序模式（保留面板），再按一次才关面板 */
      if (sortMode) {
        closeSortMode()
        return
      }
      if (query) clearSearch()
      else close()
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  })

  /* 初次打开支持直接输入。用户点击、输入或重新聚焦后才显示搜索框光圈。 */
  useEffect(() => {
    if (open && !sortMode) searchRef.current?.focus()
  }, [open, sortMode])

  /* 搜索条件或分类变化时回到第一页，避免停留在已不存在的页码上 */
  useEffect(() => {
    setPage(0)
    setPageDir(null)
  }, [query, category])

  /* 草稿写入：同步 ref + state；persist = true 时顺手落盘 */
  function commitOrder(next: string[], persist: boolean): void {
    draftRef.current = next
    setDraft(next)
    if (persist) void save({ toolboxOrder: next })
  }

  function enterSortMode(): void {
    const ids = orderedTools.map((tool) => tool.id)
    setQuery('')
    setHoverId(null)
    commitOrder(ids, false)
    setMoreOpen(false)
    setSearchActive(false)
    setSortMode(true)
  }

  function selectCategory(next: CategoryFilter): void {
    setQuery('')
    setCategory(next)
    setMoreOpen(false)
  }

  function closeSortMode(): void {
    setSortMode(false)
    setDragId(null)
    setHoverId(null)
    dragRef.current = null
  }

  function clearSearch(): void {
    setQuery('')
    setCategory('all')
    setSearchActive(true)
    searchRef.current?.focus()
  }

  /* 恢复默认顺序：清空自定义顺序（空数组 = 默认），草稿同步回注册表顺序 */
  function resetSortOrder(): void {
    commitOrder(tools.map((tool) => tool.id), false)
    void save({ toolboxOrder: [] })
  }

  /* ---- 磁贴拖拽（Pointer Events）---- */
  function onCardPointerDown(event: React.PointerEvent<HTMLButtonElement>, id: string): void {
    if (!sortMode) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    dragRef.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      /* 某些环境不支持 pointer capture：退化为跟随移动事件（仍在当前元素上冒泡即可） */
    }
  }

  function onCardPointerMove(event: React.PointerEvent<HTMLButtonElement>): void {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    if (!session.active) {
      if (Math.abs(event.clientX - session.startX) + Math.abs(event.clientY - session.startY) < DRAG_THRESHOLD) {
        return
      }
      session.active = true
      setDragId(session.id)
    }
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    const overEl = hit ? (hit.closest('.toolbox-card') as HTMLElement | null) : null
    const overId = overEl?.dataset.toolId
    if (!overId || overId === session.id) return
    const cur = draftRef.current
    const from = cur.indexOf(session.id)
    const to = cur.indexOf(overId)
    if (from < 0 || to < 0 || from === to) return
    /* 实时换位：把被拖的磁贴挪到悬停格的位置（其余顺移） */
    const next = cur.slice()
    next.splice(from, 1)
    next.splice(to, 0, session.id)
    commitOrder(next, false)
  }

  function endDrag(event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean): void {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    dragRef.current = null
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      /* 忽略：capture 可能已被浏览器回收 */
    }
    if (!session.active) return
    setDragId(null)
    if (!cancelled) {
      /* 松手落盘：只有真的发生了拖拽才写设置 */
      void save({ toolboxOrder: draftRef.current })
    }
  }

  function focusCard(index: number): void {
    anchorRef.current?.querySelectorAll<HTMLButtonElement>('.toolbox-card')[index]?.focus()
  }

  function onSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    setSearchActive(true)
    if (event.nativeEvent.isComposing || !visibleItems.length) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      focusCard(event.key === 'ArrowUp' ? visibleItems.length - 1 : 0)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pickTool(visibleItems.find((tool) => tool.id === hoverId) ?? visibleItems[0])
    }
  }

  /* 磁贴键盘换位：←/→ 移一格，↑/↓ 移一行（4 格） */
  function onCardKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, id: string): void {
    if (event.nativeEvent.isComposing) return
    const delta =
      event.key === 'ArrowLeft'
        ? -1
        : event.key === 'ArrowRight'
          ? 1
          : event.key === 'ArrowUp'
            ? -GRID_COLS
            : event.key === 'ArrowDown'
              ? GRID_COLS
              : 0
    if (delta === 0) return
    event.preventDefault()
    if (!sortMode) {
      const index = visibleItems.findIndex((item) => item.id === id)
      focusCard(index + delta)
      return
    }
    const cur = draftRef.current
    const from = cur.indexOf(id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= cur.length) return
    const next = cur.slice()
    next.splice(from, 1)
    next.splice(to, 0, id)
    commitOrder(next, true)
    /* 重新排序时 React 可能移动焦点节点，保持键盘操作的磁贴可见。 */
    const card = event.currentTarget
    requestAnimationFrame(() => {
      if (!card.isConnected) return
      card.focus({ preventScroll: true })
      card.scrollIntoView({ block: 'nearest' })
    })
  }

  const keyword = query.trim().toLowerCase()
  const items = keyword
    ? viewTools.filter((tool) => {
        const haystack = [tool.id, t(tool.label), t(tool.desc), ...(tool.keywords ?? [])].join(' ').toLowerCase()
        return haystack.includes(keyword)
      })
    : !sortMode && category !== 'all'
      ? viewTools.filter((tool) => tool.category === category)
      : viewTools
  const hoveredTool = hoverId ? items.find((tool) => tool.id === hoverId) ?? null : null
  /* 排序模式展示完整清单（跨页拖拽会丢失目标），普通模式按页切片 */
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const paged = !sortMode && items.length > PAGE_SIZE
  const visibleItems = paged ? items.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE) : items

  /* 分类条放不下时，超出的分类收进“更多”下拉菜单 */
  const visibleCats = CATEGORY_TABS.slice(0, visibleCatCount)
  const hiddenCats = CATEGORY_TABS.slice(visibleCatCount)
  const activeHiddenCat = hiddenCats.find((tab) => !keyword && category === tab.id) ?? null

  useLayoutEffect(() => {
    if (!open || sortMode) return
    const row = catRowRef.current
    const measure = catMeasureRef.current
    if (!row || !measure) return

    const recalc = (): void => {
      /* 用布局宽度，避免开场缩放改变可见分类数量。 */
      const widths = Array.from(measure.children).map((el) => parseFloat(getComputedStyle(el).width))
      if (!widths.length) return
      const rowStyle = getComputedStyle(row)
      const pillGap = parseFloat(rowStyle.columnGap)
      const totalAll = widths.reduce((sum, w) => sum + w, 0) + pillGap * (widths.length - 1)
      const baseAvail = row.clientWidth - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight)
      if (totalAll <= baseAvail + 0.5) {
        setVisibleCatCount(widths.length)
        return
      }
      /* 需要“更多”：为溢出按钮预留宽度；首次尚未渲染时先用估值，渲染后按实测宽度复算 */
      const moreWidth = moreWrapRef.current?.offsetWidth ?? 56
      const avail = baseAvail - moreWidth - pillGap
      let used = 0
      let count = 0
      for (let i = 0; i < widths.length; i++) {
        const add = widths[i] + (i > 0 ? pillGap : 0)
        if (used + add > avail + 0.5) break
        used += add
        count += 1
      }
      setVisibleCatCount(Math.max(0, Math.min(count, widths.length - 1)))
    }

    recalc()
    const ro = new ResizeObserver(recalc)
    ro.observe(row)
    ro.observe(measure)
    if (moreWrapRef.current) ro.observe(moreWrapRef.current)
    window.addEventListener('resize', recalc)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', recalc)
    }
  }, [open, sortMode, locale, visibleCatCount, category, keyword])

  /* 分类全部放得下时收起“更多”菜单，避免状态残留 */
  useEffect(() => {
    if (!hiddenCats.length && moreOpen) setMoreOpen(false)
  }, [hiddenCats.length, moreOpen])

  /* 点击“更多”区域之外时收起下拉菜单 */
  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!moreWrapRef.current?.contains(event.target as Node)) setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [moreOpen])

  function goPage(next: number): void {
    const target = Math.min(Math.max(0, next), pageCount - 1)
    if (target === safePage) return
    setHoverId(null)
    setPageDir(target > safePage ? 'next' : 'prev')
    setPage(target)
  }

  function pickTool(tool: ToolboxTool): void {
    /* 排序模式下点击不触发工具（磁贴只用于拖拽 / 键盘换位） */
    if (sortMode) return
    close()
    if (tool.onSelect) {
      tool.onSelect()
      return
    }
    /*
     * 占位工具：在右侧内容区打开它的工具页签（同一工具单实例），
     * 左侧连接列表自动收窄 —— 联动规则统一由 store 的 openToolTab 负责。
     */
    globalActions.openToolTab(tool.id)
  }

  return (
    <div ref={anchorRef} className="s-toolbox-switch">
      <button
        className={`bar-btn toolbox-trigger${open ? ' open' : ''}`}
        {...tipProps(t('toolbox.title'))}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <DialogIcon name="toolbox" size={15} />
      </button>

      {open ? (
        <>
          <div className="popover-mask" onClick={close} />
          <div
            className={`toolbox-pop${sortMode ? ' is-sorting' : ''}`}
            role="dialog"
            aria-label={t('toolbox.title')}
            style={{
              top: position.top,
              left: position.left,
              width: PANEL_WIDTH,
              maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
              maxHeight: `calc(100vh - ${position.top + VIEWPORT_MARGIN}px)`,
            }}
          >
            {sortMode ? (
              <div className="toolbox-sortbar" role="group" aria-label={t('toolbox.sortHint')}>
                <span className="toolbox-sort-hint">
                  <DialogIcon name="sort" size={16} />
                  <b>{t('toolbox.sort')}</b>
                </span>
                <button type="button" className="toolbox-sort-act" onClick={resetSortOrder}>
                  <DialogIcon name="reset" size={13} />
                  <span>{t('toolbox.sortReset')}</span>
                </button>
                <button type="button" className="toolbox-sort-act is-primary" onClick={closeSortMode}>
                  <span>{t('toolbox.sortDone')}</span>
                </button>
              </div>
            ) : (
              <>
                <div className="toolbox-top">
                  <div className="toolbox-title">
                    <ToolboxCase />
                    {t('toolbox.title')}
                    <span className="toolbox-count">{tools.length}</span>
                  </div>
                  <button
                    type="button"
                    className="toolbox-sort-btn"
                    {...tipProps(t('toolbox.sort'))}
                    aria-label={t('toolbox.sort')}
                    onClick={enterSortMode}
                  >
                    <DialogIcon name="sort" size={15} />
                  </button>
                  <button
                    type="button"
                    className="toolbox-close-btn"
                    {...tipProps(t('common.close'))}
                    aria-label={t('common.close')}
                    onClick={close}
                  >
                    <DialogIcon name="cancel" size={15} />
                  </button>
                </div>
                <div
                  className={`toolbox-search${searchActive ? ' is-active' : ''}`}
                  onPointerDown={() => setSearchActive(true)}
                  onClick={() => searchRef.current?.focus()}
                >
                  <span className="toolbox-search-ic">
                    <DialogIcon name="search" size={16} />
                  </span>
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(event) => {
                      setSearchActive(true)
                      setQuery(event.target.value)
                      setCategory('all')
                      setHoverId(null)
                    }}
                    onKeyDown={onSearchKeyDown}
                    onBlur={() => setSearchActive(true)}
                    placeholder={t('toolbox.searchPlaceholder')}
                    aria-label={t('toolbox.searchPlaceholder')}
                    aria-keyshortcuts="/"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {query ? (
                    <button
                      type="button"
                      className="toolbox-clear-btn"
                      {...tipProps(t('filterBox.clearSearch'))}
                      aria-label={t('filterBox.clearSearch')}
                      onClick={clearSearch}
                    >
                      <DialogIcon name="cancel" size={15} />
                    </button>
                  ) : <kbd aria-hidden="true">/</kbd>}
                </div>
                <div className="toolbox-catrow" ref={catRowRef}>
                  <div className="toolbox-pills" role="tablist" aria-label={t('toolbox.title')}>
                    {visibleCats.map((tab) => {
                      const active = category === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={`toolbox-pill-btn${active ? ' on' : ''}`}
                          onClick={() => selectCategory(tab.id)}
                        >
                          {t(tab.label)}
                        </button>
                      )
                    })}
                  </div>
                  {hiddenCats.length > 0 ? (
                    <div className="toolbox-morewrap" ref={moreWrapRef}>
                      <button
                        type="button"
                        className={`toolbox-pill-btn toolbox-more-btn${activeHiddenCat ? ' on' : ''}${
                          moreOpen ? ' is-open' : ''
                        }`}
                        aria-haspopup="menu"
                        aria-expanded={moreOpen}
                        aria-label={
                          activeHiddenCat
                            ? `${t('toolbox.more')}: ${t(activeHiddenCat.label)}`
                            : t('toolbox.moreCats')
                        }
                        onClick={() => setMoreOpen((value) => !value)}
                      >
                        <span>{activeHiddenCat ? t(activeHiddenCat.label) : t('toolbox.more')}</span>
                        <DialogIcon name="chevron-down" size={10} />
                      </button>
                      {moreOpen ? (
                        <div className="toolbox-moremenu" role="menu" aria-label={t('toolbox.moreCats')}>
                          {hiddenCats.map((tab) => {
                            const active = category === tab.id
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={active}
                                className={`toolbox-moreitem${active ? ' on' : ''}`}
                                onClick={() => selectCategory(tab.id)}
                              >
                                <span>{t(tab.label)}</span>
                                {active ? <DialogIcon name="check" size={12} /> : null}
                              </button>
                            )
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {/* 隐藏的测量行：不参与布局，只用来取得各分类胶囊的完整宽度 */}
                  <div className="toolbox-cat-measure" ref={catMeasureRef} aria-hidden="true">
                    {CATEGORY_TABS.map((tab) => (
                      <span key={tab.id} className="toolbox-pill-btn">
                        {t(tab.label)}
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}

            {items.length > 0 ? (
              <div className="toolbox-grid-viewport" key={`${sortMode ? 'sort' : category}-${safePage}`}>
                <div
                  className={`toolbox-grid${sortMode ? ' is-sortable' : ''}${
                    paged && pageDir ? ` is-slide-${pageDir}` : ''
                  }`}
                >
                  {visibleItems.map((tool, index) => {
                    const label = t(tool.label)
                    const tip = tipProps({ text: label, placement: 'top', nowrap: true })
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        data-tool-id={tool.id}
                        style={sortMode || (paged && pageDir) ? undefined : { animationDelay: `${index * 18}ms` }}
                        className={`toolbox-card toolbox-c-${tool.color}${tool.ready ? '' : ' is-upcoming'}${
                          sortMode ? ' is-sortable' : ''
                        }${dragId === tool.id ? ' is-dragging' : ''}`}
                        aria-label={sortMode ? `${label} — ${t('toolbox.sort')}` : label}
                        onClick={() => pickTool(tool)}
                        onPointerEnter={(event) => onCardPointerEnter(event, tool.id)}
                        onPointerLeave={() => onCardPointerLeave(tool.id)}
                        onFocus={() => setHoverId(tool.id)}
                        onBlur={() => setHoverId((cur) => (cur === tool.id ? null : cur))}
                        onMouseEnter={(event) => {
                          /* 标题被省略号截断时才弹出自绘 tooltip，完整展示标题 */
                          const name = event.currentTarget.querySelector<HTMLElement>('.toolbox-card-name')
                          if (name && (name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1)) {
                            tip.onMouseEnter(event)
                          }
                        }}
                        onMouseLeave={tip.onMouseLeave}
                        onMouseDown={tip.onMouseDown}
                        onPointerDown={(event) => onCardPointerDown(event, tool.id)}
                        onPointerMove={onCardPointerMove}
                        onPointerUp={(event) => endDrag(event, false)}
                        onPointerCancel={(event) => endDrag(event, true)}
                        onKeyDown={(event) => onCardKeyDown(event, tool.id)}
                      >
                        <span className="toolbox-card-ic">
                          <DialogIcon name={tool.icon} size={sortMode ? 16 : 19} />
                        </span>
                        <span className="toolbox-card-name">{label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="toolbox-empty">
                <DialogIcon name="search" size={28} />
                <span>{t('toolbox.empty')}</span>
                <button type="button" onClick={clearSearch}>{t('filterBox.clearSearch')}</button>
              </div>
            )}

            <div className="toolbox-foot">
              <div className="toolbox-foot-main" aria-live="polite">
                {sortMode ? (
                  <span>{t('toolbox.sortFootHint')}</span>
                ) : hoveredTool ? (
                  <>
                    <DialogIcon name={hoveredTool.icon} size={14} />
                    <span>{t(hoveredTool.desc)}</span>
                  </>
                ) : (
                  <>
                    <DialogIcon name="info" size={14} />
                    <span>{t(keyword ? 'toolbox.searchHint' : 'toolbox.footHint')}</span>
                  </>
                )}
              </div>
              {paged ? (
                <div className="toolbox-pager">
                  <button
                    type="button"
                    className="toolbox-pager-btn"
                    aria-label={t('toolbox.prevPage')}
                    disabled={safePage <= 0}
                    onClick={() => goPage(safePage - 1)}
                    {...tipProps(t('toolbox.prevPage'))}
                  >
                    <DialogIcon name="chevron-left" size={14} />
                  </button>
                  <span className="toolbox-page-num" aria-live="polite">
                    {t('toolbox.pageIndicator', {
                      page: String(safePage + 1).padStart(2, '0'),
                      total: String(pageCount).padStart(2, '0'),
                    })}
                  </span>
                  <button
                    type="button"
                    className="toolbox-pager-btn"
                    aria-label={t('toolbox.nextPage')}
                    disabled={safePage >= pageCount - 1}
                    onClick={() => goPage(safePage + 1)}
                    {...tipProps(t('toolbox.nextPage'))}
                  >
                    <DialogIcon name="chevron-right" size={14} />
                  </button>
                </div>
              ) : !sortMode ? (
                <span className="toolbox-pager">{t('toolbox.resultCount', { count: items.length })}</span>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

export default ToolboxMenu