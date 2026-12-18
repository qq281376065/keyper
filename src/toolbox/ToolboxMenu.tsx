import { useEffect, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { settings, settingsHolder, useSettings } from '@/services/settings'
import { globalActions } from '@/store/global'
import { useObservable } from '@/store/subscription'
import { resolveToolOrder, TOOLBOX_TOOLS } from './tools'
import { playIconStrokeDraw } from './iconFx'
import type { ToolboxTool } from './types'
import './toolbox.css'

/** 面板固定宽度（与样式里的 4 列磁贴布局匹配） */
const PANEL_WIDTH = 328
/** 面板与触发按钮的垂直间距 */
const PANEL_GAP = 6
/** 距视口边缘的最小留白 */
const VIEWPORT_MARGIN = 8
/** 磁贴网格列数（键盘排序按行跳转用，与 CSS grid-template-columns 保持一致） */
const GRID_COLS = 4
/** 按下后移动超过该距离（px）才视为拖拽，避免误触改变顺序 */
const DRAG_THRESHOLD = 5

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
  const { t } = useI18n()
  const { save } = useSettings()
  /* 订阅 settings store：toolboxOrder 变化（含设置读盘完成）时重算工具顺序 */
  useObservable(settingsHolder)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const [sortMode, setSortMode] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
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
    setSortMode(false)
    setDragId(null)
    dragRef.current = null
  }

  /* 磁贴 hover：图标按真实路径长度逐笔重绘一遍（线条级特效，见 ./iconFx.ts） */
  function onCardPointerEnter(event: React.PointerEvent<HTMLButtonElement>): void {
    iconFxRef.current?.()
    const svg = event.currentTarget.querySelector<SVGSVGElement>('.toolbox-card-ic svg')
    iconFxRef.current = svg ? playIconStrokeDraw(svg) : null
  }

  function onCardPointerLeave(): void {
    iconFxRef.current?.()
    iconFxRef.current = null
  }

  function toggle(): void {
    if (open) {
      close()
      return
    }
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
    setQuery('')
    setSortMode(false)
    setOpen(true)
  }

  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      /* 排序模式里 Esc 先退出排序模式（保留面板），再按一次才关面板 */
      if (sortMode && open) {
        closeSortMode()
        return
      }
      setOpen(false)
      setQuery('')
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  })

  /* 打开后把焦点交给搜索框，直接输入即可过滤（排序模式下搜索框隐藏，不抢焦点） */
  useEffect(() => {
    if (open && !sortMode) searchRef.current?.focus()
  }, [open, sortMode])

  /* 草稿写入：同步 ref + state；persist = true 时顺手落盘 */
  function commitOrder(next: string[], persist: boolean): void {
    draftRef.current = next
    setDraft(next)
    if (persist) void save({ toolboxOrder: next })
  }

  function enterSortMode(): void {
    const ids = orderedTools.map((tool) => tool.id)
    setQuery('')
    commitOrder(ids, false)
    setSortMode(true)
  }

  function closeSortMode(): void {
    setSortMode(false)
    setDragId(null)
    dragRef.current = null
  }

  function toggleSortMode(): void {
    if (sortMode) closeSortMode()
    else enterSortMode()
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

  /* 磁贴键盘换位：←/→ 移一格，↑/↓ 移一行（4 格） */
  function onCardKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, id: string): void {
    if (!sortMode) return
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
    const cur = draftRef.current
    const from = cur.indexOf(id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= cur.length) return
    const next = cur.slice()
    next.splice(from, 1)
    next.splice(to, 0, id)
    commitOrder(next, true)
    /* 焦点留在被移动的磁贴上（key 不变，DOM 节点被挪位后焦点自然保留） */
  }

  const keyword = query.trim().toLowerCase()
  const items = keyword
    ? viewTools.filter((tool) => {
        const haystack = [t(tool.label), ...(tool.keywords ?? [])].join(' ').toLowerCase()
        return haystack.includes(keyword)
      })
    : viewTools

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
            style={{ top: `${position.top}px`, left: `${position.left}px`, width: `${PANEL_WIDTH}px` }}
          >
            <div className="toolbox-head">
              <span className="toolbox-logo">
                <DialogIcon name="toolbox" size={16} />
              </span>
              <div className="toolbox-head-text">
                <span className="toolbox-title">{t('toolbox.title')}</span>
                <span className="toolbox-sub">{t('toolbox.subtitle')}</span>
              </div>
              <span className="toolbox-pill">BETA</span>
              {/* 面板右侧：调整工具排序（进入 / 退出排序模式） */}
              <button
                type="button"
                className={`toolbox-sort-btn${sortMode ? ' active' : ''}`}
                {...tipProps(t('toolbox.sort'))}
                aria-label={t('toolbox.sort')}
                aria-pressed={sortMode}
                onClick={toggleSortMode}
              >
                <DialogIcon name="sort" size={14} />
              </button>
            </div>

            {sortMode ? (
              <div className="toolbox-sortbar">
                <span className="toolbox-sort-hint">
                  <DialogIcon name="sort" size={12} />
                  <span>{t('toolbox.sortHint')}</span>
                </span>
                <button type="button" className="toolbox-sort-act" onClick={resetSortOrder}>
                  <DialogIcon name="reset" size={13} />
                  <span>{t('toolbox.sortReset')}</span>
                </button>
                <button type="button" className="toolbox-sort-act is-primary" onClick={closeSortMode}>
                  <DialogIcon name="check" size={13} />
                  <span>{t('toolbox.sortDone')}</span>
                </button>
              </div>
            ) : (
              <label className="toolbox-search">
                <span className="toolbox-search-ic">
                  <DialogIcon name="search" size={14} />
                </span>
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('toolbox.searchPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}

            {items.length > 0 ? (
              <div className={`toolbox-grid${sortMode ? ' is-sortable' : ''}`}>
                {items.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    data-tool-id={tool.id}
                    className={`toolbox-card toolbox-c-${tool.color}${tool.ready ? '' : ' is-upcoming'}${
                      sortMode ? ' is-sortable' : ''
                    }${dragId === tool.id ? ' is-dragging' : ''}`}
                    aria-label={sortMode ? `${t(tool.label)} — ${t('toolbox.sort')}` : t(tool.label)}
                    onClick={() => pickTool(tool)}
                    onPointerEnter={onCardPointerEnter}
                    onPointerLeave={onCardPointerLeave}
                    onPointerDown={(event) => onCardPointerDown(event, tool.id)}
                    onPointerMove={onCardPointerMove}
                    onPointerUp={(event) => endDrag(event, false)}
                    onPointerCancel={(event) => endDrag(event, true)}
                    onKeyDown={(event) => onCardKeyDown(event, tool.id)}
                  >
                    <span className="toolbox-card-ic">
                      <DialogIcon name={tool.icon} size={22} />
                    </span>
                    <span className="toolbox-card-name">{t(tool.label)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="toolbox-empty">{t('toolbox.empty')}</div>
            )}

            <div className="toolbox-foot">
              {t('toolbox.toolStats', {
                total: tools.length,
                ready: tools.filter((tool) => tool.ready).length,
                soon: tools.filter((tool) => !tool.ready).length,
              })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

export default ToolboxMenu