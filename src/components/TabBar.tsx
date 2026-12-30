import { scrollBehavior } from '@/utils/motion'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { DialogIcon } from '@/components/DialogIcon'
import {
  TabContextMenu,
  type TabMenuGroup,
  type TabMenuItem,
  type TabMenuModel,
} from '@/components/TabContextMenu'
import { tipProps } from '@/components/tip'
import { globalHolder, type TabRef } from '@/store/global'
import { tabKey } from '@/store/tabOrder'
import { useTabDrag } from './useTabDrag'
import type { ConnectionItem } from '@/store/useRedis'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import { useI18n } from '@/i18n'
import { CONNECTION_ENV_LABEL_KEYS } from '@shared/connection-policy'
import { copyText } from '@/utils/clipboard'
import { TOOLBOX_TOOLS, type ToolboxTool } from '@/toolbox'

/**
 * 多标签栏：
 * 主页固定在首位，工具和连接页签可以混合拖动排序。
 *
 * - 连接标签带关闭按钮 —— 关标签即断开连接（侧栏绿点熄灭），
 *   会话状态以快照留存，再次点该连接重连后即恢复；
 * - 工具标签带关闭按钮，无状态点，图标取工具自己的语义色；同一工具
 *   单实例（再点只激活）；
 * - 右键菜单（方案 A · 经典紧凑）：主页 / 工具 / 连接 / 页签栏空白各有
 *   对应菜单项；支持固定页签（批量关闭自动跳过）、复制名称 / 地址、刷新连接、
 *   分支关闭（其他 / 右侧）与按类型批量关闭；
 * - 标签溢出：左右箭头滚动 + 最右侧「更多页签」下拉（全集列表，
 *   可直接切换与关闭，溢出时才出现，平时不占视觉）；
 * - 切换/新开标签时激活标签自动滚入可见区。
 */

const CTX_MENU_WIDTH = 228
const LIST_WIDTH = 216

type CtxTarget =
  | { kind: 'background' }
  | { kind: 'home' }
  | { kind: 'tool'; tool: ToolboxTool }
  | { kind: 'conn'; id: string; conn?: ConnectionItem }

interface CtxState {
  target: CtxTarget
  top: number
  left: number
}

export function TabBar() {
  const {
    state,
    activateTab,
    activateToolTab,
    closeTab,
    closeToolTab,
    closeOtherTabs,
    closeTabsToRight,
    closeAllTabsByKind,
    toggleTabPin,
    reorderTab,
    activateAndRefresh,
    notify,
  } = useRedis()
  const { t } = useI18n()
  useObservable(globalHolder)

  const activeToolId = state.activeToolId
  const tabs = state.tabOrder.map((ref) => {
    const key = tabKey(ref)
    if (ref.kind === 'tool') {
      return { kind: ref.kind, key, tool: TOOLBOX_TOOLS.find((tool) => tool.id === ref.id) }
    }
    return { kind: ref.kind, key, id: ref.id, conn: state.connections.find((item) => item.id === ref.id) }
  })
  const pinnedTabKeys = state.pinnedTabKeys
  /** 主页激活 = 没有激活连接也没有激活工具页 */
  const homeActive = !state.activeTabId && !activeToolId

  function isTabPinned(kind: 'tool' | 'conn', id: string): boolean {
    return pinnedTabKeys.includes(`${kind}:${id}`)
  }

  /* ---------------------------------------------------------------- 溢出滚动 */
  const stripEl = useRef<HTMLDivElement | null>(null)
  useTabDrag(stripEl, reorderTab)
  const [overflowing, setOverflowing] = useState(false)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  function updateScrollState(): void {
    const el = stripEl.current
    if (!el) return
    setOverflowing(el.scrollWidth > el.clientWidth + 1)
    setCanLeft(el.scrollLeft > 0)
    setCanRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 1)
  }

  /** 箭头步进：一次滚过大约一屏的 80%，比固定像素更贴合不同窗口宽 */
  function scrollStrip(dir: 1 | -1): void {
    const el = stripEl.current
    if (!el) return
    el.scrollBy({ left: dir * Math.floor(el.clientWidth * 0.8), behavior: scrollBehavior() })
  }

  useEffect(() => {
    updateScrollState()
    const observer = new ResizeObserver(() => updateScrollState())
    if (stripEl.current) observer.observe(stripEl.current)
    return () => observer.disconnect()
  }, [])

  /* 标签数量变化（开/关）或固定图标显隐影响总宽；overflow 消失时 scrollLeft 会归零 */
  useEffect(() => {
    requestAnimationFrame(updateScrollState)
  }, [tabs.length, pinnedTabKeys.length])

  /** 激活标签滚入可见区（inline:nearest —— 已可见时不动，不打扰滚动位置） */
  function scrollActiveIntoView(): void {
    stripEl.current?.querySelector('.tab.active')?.scrollIntoView({
      behavior: scrollBehavior(),
      inline: 'nearest',
      block: 'nearest',
    })
  }

  useEffect(() => {
    requestAnimationFrame(scrollActiveIntoView)
  }, [state.activeTabId, activeToolId])

  /* ---------------------------------------------------------------- 右键菜单 */
  const [ctx, setCtx] = useState<CtxState | null>(null)
  const ctxMenuRef = useRef<HTMLDivElement | null>(null)

  function sameRef(a: TabRef, b: TabRef): boolean {
    if (a.kind !== b.kind) return false
    if (a.kind === 'home' || b.kind === 'home') return true
    return a.id === b.id
  }

  function isRefPinned(ref: TabRef): boolean {
    if (ref.kind === 'home') return true
    return isTabPinned(ref.kind, ref.id)
  }

  const visualOrder: TabRef[] = [{ kind: 'home' }, ...state.tabOrder]

  function hasClosableOthers(target: TabRef): boolean {
    return visualOrder.some((ref) => !sameRef(ref, target) && ref.kind !== 'home' && !isRefPinned(ref))
  }

  function hasClosableRight(target: TabRef): boolean {
    const index = visualOrder.findIndex((ref) => sameRef(ref, target))
    if (index < 0) return false
    return visualOrder.slice(index + 1).some((ref) => ref.kind !== 'home' && !isRefPinned(ref))
  }

  function hasUnpinnedKind(kind: 'tool' | 'conn'): boolean {
    return visualOrder.some((ref) => ref.kind === kind && !isRefPinned(ref))
  }

  function statusBadge(conn: ConnectionItem | undefined): string {
    if (conn?.status === 'connected') return t('connectionTooltip.statusConnected')
    if (conn?.status === 'connecting') return t('connectionTooltip.statusConnecting')
    if (conn?.status === 'error') return t('connectionTooltip.statusError')
    return t('connectionTooltip.statusDisconnected')
  }

  function connHue(conn: ConnectionItem | undefined): string {
    if (conn?.status === 'connected') return 'var(--green)'
    if (conn?.status === 'connecting') return 'var(--warning, #e6a23c)'
    if (conn?.status === 'error') return 'var(--danger)'
    return 'var(--text-muted)'
  }

  function handleTogglePin(kind: 'tool' | 'conn', id: string, name: string): void {
    const next = toggleTabPin(kind, id)
    if (next === null) return
    notify('ok', next ? t('tabBar.pinnedTab', { name }) : t('tabBar.unpinnedTab', { name }))
  }

  function handleCopyName(name: string): void {
    void copyText(name).then((ok) => {
      if (!ok) {
        notify('err', t('common.copyFailedCheckClipboardPermissions'))
        return
      }
      notify('ok', t('tabBar.copiedTabName', { name }))
    })
  }

  function handleCopyAddress(address: string): void {
    void copyText(address).then((ok) => {
      if (!ok) {
        notify('err', t('common.copyFailedCheckClipboardPermissions'))
        return
      }
      notify('ok', t('tabBar.copiedAddress', { address }))
    })
  }

  /** 页签操作里的「关闭其他 / 关闭右侧」共用同一组构造逻辑 */
  function closeGroup(ref: TabRef): TabMenuGroup {
    return {
      label: t('tabBar.menuGroupClose'),
      items: [
        {
          key: 'closeOthers',
          label: t('tabBar.closeOtherTabs'),
          icon: 'close',
          disabled: !hasClosableOthers(ref),
          onSelect: () => closeOtherTabs(ref),
        },
        {
          key: 'closeRight',
          label: t('tabBar.closeTabsRight'),
          icon: 'close',
          disabled: !hasClosableRight(ref),
          onSelect: () => closeTabsToRight(ref),
        },
      ],
    }
  }

  function batchCloseGroup(): TabMenuGroup {
    return {
      label: t('tabBar.menuGroupBatch'),
      items: [
        {
          key: 'closeAllConn',
          label: t('tabBar.closeAllConnTabs'),
          icon: 'close',
          danger: true,
          disabled: !hasUnpinnedKind('conn'),
          onSelect: () => closeAllTabsByKind('conn'),
        },
        {
          key: 'closeAllTools',
          label: t('tabBar.closeAllToolTabs'),
          icon: 'close',
          disabled: !hasUnpinnedKind('tool'),
          onSelect: () => closeAllTabsByKind('tool'),
        },
      ],
    }
  }

  /** 根据右键目标组装方案 A 的菜单模型（项、禁用态与动作都在这里收口） */
  function buildCtxModel(target: CtxTarget): TabMenuModel | null {
    if (target.kind === 'background') {
      return {
        icon: 'list',
        title: t('tabBar.backgroundTitle'),
        subtitle: t('tabBar.backgroundSubtitle'),
        badge: t('tabBar.tabCount', { count: visualOrder.length }),
        groups: [
          {
            label: t('tabBar.menuGroupTab'),
            items: [
              {
                key: 'newConn',
                label: t('common.newConnection'),
                icon: 'add',
                onSelect: () => window.dispatchEvent(new Event('keyper:new-connection')),
              },
              {
                key: 'toolbox',
                label: t('tabBar.openToolbox'),
                icon: 'toolbox',
                onSelect: () => window.dispatchEvent(new Event('keyper:open-toolbox')),
              },
            ],
          },
          {
            label: t('tabBar.menuGroupBatchClose'),
            items: [
              {
                key: 'closeAllConn',
                label: t('tabBar.closeAllConnTabs'),
                icon: 'close',
                danger: true,
                disabled: !hasUnpinnedKind('conn'),
                onSelect: () => closeAllTabsByKind('conn'),
              },
              {
                key: 'closeAllTools',
                label: t('tabBar.closeAllToolTabs'),
                icon: 'close',
                disabled: !hasUnpinnedKind('tool'),
                onSelect: () => closeAllTabsByKind('tool'),
              },
            ],
          },
        ],
      }
    }

    if (target.kind === 'home') {
      const ref: TabRef = { kind: 'home' }
      return {
        icon: 'home',
        title: t('tabBar.home'),
        subtitle: t('tabBar.homeSubtitle'),
        badge: t('tabBar.pinBadge'),
        groups: [
          {
            label: t('tabBar.menuGroupTab'),
            items: [
              {
                key: 'switch',
                label: homeActive ? t('tabBar.currentAtHome') : t('tabBar.backHome'),
                icon: 'home',
                disabled: homeActive,
                right: homeActive ? t('tabBar.currentTab') : undefined,
                onSelect: () => activateTab(null),
              },
              {
                key: 'closeOthers',
                label: t('tabBar.closeOtherTabs'),
                icon: 'close',
                disabled: !hasClosableOthers(ref),
                onSelect: () => closeOtherTabs(ref),
              },
              {
                key: 'closeRight',
                label: t('tabBar.closeTabsRight'),
                icon: 'close',
                disabled: !hasClosableRight(ref),
                onSelect: () => closeTabsToRight(ref),
              },
            ],
          },
          batchCloseGroup(),
        ],
      }
    }

    if (target.kind === 'tool') {
      const { tool } = target
      const ref: TabRef = { kind: 'tool', id: tool.id }
      const name = t(tool.label)
      const active = activeToolId === tool.id
      const pinned = isTabPinned('tool', tool.id)
      const items: TabMenuItem[] = [
        {
          key: 'switch',
          label: t('tabBar.switchToTab'),
          icon: 'convert',
          disabled: active,
          right: active ? t('tabBar.currentTab') : undefined,
          onSelect: () => activateToolTab(tool.id),
        },
        {
          key: 'pin',
          label: pinned ? t('tabBar.unpinTab') : t('tabBar.pinTab'),
          icon: 'pin',
          onSelect: () => handleTogglePin('tool', tool.id, name),
        },
        {
          key: 'copyName',
          label: t('tabBar.copyTabName'),
          icon: 'text',
          onSelect: () => handleCopyName(name),
        },
      ]
      return {
        icon: tool.icon,
        hue: `var(--${tool.color})`,
        title: name,
        subtitle: t('tabBar.toolSubtitle'),
        badge: t('tabBar.toolBadge'),
        groups: [
          { label: t('tabBar.menuGroupTab'), items },
          closeGroup(ref),
        ],
        danger: {
          key: 'close',
          label: t('tabBar.closeTab'),
          icon: 'cancel',
          danger: true,
          onSelect: () => closeToolTab(tool.id),
        },
      }
    }

    /* 连接页签 */
    const { id } = target
    const conn = target.conn ?? state.connections.find((item) => item.id === id)
    const name = conn?.name ?? id
    const address = conn ? `${conn.host}:${conn.port}` : id
    const ref: TabRef = { kind: 'conn', id }
    const active = !activeToolId && state.activeTabId === id
    const pinned = isTabPinned('conn', id)
    return {
      icon: 'database',
      hue: connHue(conn),
      title: name,
      subtitle: address,
      badge: statusBadge(conn),
      groups: [
        {
          label: t('tabBar.menuGroupTab'),
          items: [
            {
              key: 'switch',
              label: t('tabBar.switchToTab'),
              icon: 'convert',
              disabled: active,
              right: active ? t('tabBar.currentTab') : undefined,
              onSelect: () => activateTab(id),
            },
            {
              key: 'refresh',
              label: t('tabBar.refreshConnection'),
              icon: 'refresh',
              disabled: conn?.status !== 'connected',
              onSelect: () => void activateAndRefresh(id),
            },
            {
              key: 'pin',
              label: pinned ? t('tabBar.unpinTab') : t('tabBar.pinTab'),
              icon: 'pin',
              onSelect: () => handleTogglePin('conn', id, name),
            },
            {
              key: 'copyName',
              label: t('tabBar.copyTabName'),
              icon: 'text',
              onSelect: () => handleCopyName(name),
            },
            {
              key: 'copyAddress',
              label: t('tabBar.copyAddress'),
              icon: 'link',
              onSelect: () => handleCopyAddress(address),
            },
          ],
        },
        closeGroup(ref),
      ],
      danger: {
        key: 'close',
        label: t('tabBar.closeTab'),
        icon: 'cancel',
        danger: true,
        onSelect: () => closeTab(id),
      },
    }
  }

  function openCtxMenu(event: React.MouseEvent, target: CtxTarget): void {
    event.preventDefault()
    event.stopPropagation()
    setListOpen(false)
    /*
     * 菜单挂在 body 的 fixed 浮层里：初始按鼠标位置向下展开，
     * 左右夹进视口；高度按实际尺寸二次落位（底部放不下则向上翻转）。
     */
    const anchor = { top: event.clientY, bottom: event.clientY }
    const left = Math.max(8, Math.min(event.clientX, window.innerWidth - CTX_MENU_WIDTH - 8))
    setCtx({ target, top: event.clientY + 4, left })
    requestAnimationFrame(() => {
      setCtx((prev) => {
        if (!prev) return prev
        return { ...prev, ...placeMenu(ctxMenuRef.current, { top: prev.top, left: prev.left }, anchor) }
      })
    })
  }

  useEffect(() => {
    if (!ctx) return
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setCtx(null)
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [ctx])

  /**
   * 菜单按实际高度落位：
   * 向下放不下则贴锚点顶边向上展开，上下都放不下贴顶交给内部滚动。
   */
  function placeMenu(
    el: HTMLElement | null,
    pos: { top: number; left: number },
    rect: { top: number; bottom: number },
  ): { top: number; left: number } {
    if (!el) return pos
    const height = el.offsetHeight
    let top = rect.bottom + 4
    if (top + height > window.innerHeight - 8) top = rect.top - height - 4
    return { ...pos, top: Math.max(8, Math.min(top, window.innerHeight - height - 8)) }
  }

  const ctxModel = ctx ? buildCtxModel(ctx.target) : null

  /* ---------------------------------------------------------------- 更多页签下拉 */
  const [listOpen, setListOpen] = useState(false)
  const moreBtnEl = useRef<HTMLButtonElement | null>(null)
  const listMenuRef = useRef<HTMLDivElement | null>(null)
  const [listPos, setListPos] = useState({ top: 0, left: 0 })

  function toggleList(): void {
    if (listOpen) {
      setListOpen(false)
      return
    }
    setCtx(null)
    const rect = moreBtnEl.current?.getBoundingClientRect()
    if (!rect) return
    /* 右缘与锚点对齐，向下展开 */
    const pos = { top: rect.bottom + 4, left: Math.max(8, rect.right - LIST_WIDTH) }
    setListPos(pos)
    setListOpen(true)
    requestAnimationFrame(() =>
      setListPos((p) => placeMenu(listMenuRef.current, p, { top: rect.top, bottom: rect.bottom })),
    )
  }

  function pickTab(id: string | null): void {
    activateTab(id)
    setListOpen(false)
    /*
     * 点"当前已激活"的标签时 activeTabId 不变，effect 不触发 ——
     * 但用户是从下拉里选的，标签本体可能在溢出区外看不见，显式滚入。
     */
    requestAnimationFrame(scrollActiveIntoView)
  }

  function pickToolTab(id: string): void {
    activateToolTab(id)
    setListOpen(false)
    requestAnimationFrame(scrollActiveIntoView)
  }

  return (
    <div
      className="tabbar s-tab-bar"
      onContextMenu={(event) => {
        if (event.defaultPrevented) return
        /* 右侧溢出按钮保留自身交互，不抢成页签栏空白菜单 */
        if ((event.target as HTMLElement).closest('button')) return
        openCtxMenu(event, { kind: 'background' })
      }}
    >
      {overflowing ? (
        <button
          className="tabbar-btn"
          disabled={!canLeft}
          {...tipProps(t('common.scrollLeft'))}
          onClick={() => scrollStrip(-1)}
        >
          <DialogIcon name="chevron-left" size={13} />
        </button>
      ) : null}

      <div ref={stripEl} className="tab-strip" onScroll={updateScrollState}>
        <button
          className={`tab tab-home${homeActive ? ' active' : ''}`}
          {...tipProps(t('tabBar.home'))}
          onClick={() => activateTab(null)}
          onContextMenu={(event) => openCtxMenu(event, { kind: 'home' })}
        >
          <DialogIcon name="home" size={13} />
          <span>{t('tabBar.home')}</span>
        </button>

        {tabs.map((tab) => {
          if (tab.kind === 'tool') {
            const { tool } = tab
            if (!tool) return null
            const pinned = isTabPinned('tool', tool.id)
            return (
              <button
                key={tab.key}
                data-tab-key={tab.key}
                className={`tab tab-tool${activeToolId === tool.id ? ' active' : ''}`}
                style={{ '--tab-hue': `var(--${tool.color})` } as CSSProperties}
                {...tipProps(`${t(tool.label)} · BETA`)}
                onClick={() => activateToolTab(tool.id)}
                onContextMenu={(event) => openCtxMenu(event, { kind: 'tool', tool })}
              >
                <span className="tab-tool-ic">
                  <DialogIcon name={tool.icon} size={13} />
                </span>
                <span className="tab-name ellipsis">{t(tool.label)}</span>
                {pinned ? (
                  <span className="tab-pin" role="img" aria-label={t('tabBar.pinned')}>
                    <DialogIcon name="pin" size={11} />
                  </span>
                ) : null}
                <span
                  className="tab-close"
                  {...tipProps(t('tabBar.closeTab'))}
                  onClick={(event) => {
                    event.stopPropagation()
                    closeToolTab(tool.id)
                  }}
                >
                  <DialogIcon name="cancel" size={12} />
                </span>
              </button>
            )
          }

          const pinned = isTabPinned('conn', tab.id)
          const tabTip = tab.conn
            ? [
                `${tab.conn.name} · ${tab.conn.host}:${tab.conn.port}`,
                ...(tab.conn.environment
                  ? [
                      t('connectionEnv.envTooltip', {
                        env: t(CONNECTION_ENV_LABEL_KEYS[tab.conn.environment]),
                      }),
                    ]
                  : []),
                ...(tab.conn.readOnlyProtected === true
                  ? [t('connectionEnv.protectedTooltip')]
                  : []),
              ].join(' · ')
            : tab.id
          return (
            <button
              key={tab.key}
              data-tab-key={tab.key}
              className={`tab${!activeToolId && state.activeTabId === tab.id ? ' active' : ''}`}
              {...tipProps(tabTip)}
              onClick={() => activateTab(tab.id)}
              onContextMenu={(event) =>
                openCtxMenu(event, { kind: 'conn', id: tab.id, conn: tab.conn })
              }
            >
              {/* 状态点：连接健康度一眼可辨（与侧栏 rail 同语义） */}
              <span className={`tab-dot is-${tab.conn?.status ?? 'disconnected'}`} />
              <span className="tab-name ellipsis">{tab.conn?.name ?? tab.id}</span>
              <ConnectionEnvBadge
                environment={tab.conn?.environment}
                readOnlyProtected={tab.conn?.readOnlyProtected === true}
                className="tab-env-inline"
              />
              {pinned ? (
                <span className="tab-pin" role="img" aria-label={t('tabBar.pinned')}>
                  <DialogIcon name="pin" size={11} />
                </span>
              ) : null}
              <span
                className="tab-close"
                {...tipProps(t('tabBar.closeTabDisconnect'))}
                onClick={(event) => {
                  event.stopPropagation()
                  closeTab(tab.id)
                }}
              >
                <DialogIcon name="cancel" size={12} />
              </span>
            </button>
          )
        })}
      </div>

      {overflowing ? (
        <button
          className="tabbar-btn"
          disabled={!canRight}
          {...tipProps(t('common.scrollRight'))}
          onClick={() => scrollStrip(1)}
        >
          <DialogIcon name="chevron-right" size={13} />
        </button>
      ) : null}

      {overflowing ? (
        <button ref={moreBtnEl} className="tabbar-btn" {...tipProps(t('tabBar.moreTabs'))} onClick={toggleList}>
          <DialogIcon name="more" size={15} />
        </button>
      ) : null}

      {/* 右键菜单（方案 A）：按目标动态组装，浮层挂 body 避免被页签栏裁剪 */}
      {ctx && ctxModel ? (
        <TabContextMenu
          menu={{ model: ctxModel, top: ctx.top, left: ctx.left }}
          menuRef={ctxMenuRef}
          onClose={() => setCtx(null)}
        />
      ) : null}

      {/* 更多页签：全集列表，可切换 / 可关闭 */}
      {listOpen ? (
        <>
          <div
            className="popover-mask"
            onClick={() => setListOpen(false)}
            onContextMenu={(event) => {
              event.preventDefault()
              setListOpen(false)
            }}
          />
          <div
            ref={listMenuRef}
            className="menu tab-list"
            style={{ top: `${listPos.top}px`, left: `${listPos.left}px`, width: `${LIST_WIDTH}px` }}
          >
            <button className={`menu-item${homeActive ? ' active' : ''}`} onClick={() => pickTab(null)}>
              <DialogIcon name="home" size={13} className="mi-icon" />
              <span className="ellipsis">{t('tabBar.home')}</span>
            </button>
            {tabs.map((tab) => {
              if (tab.kind === 'tool') {
                const { tool } = tab
                if (!tool) return null
                return (
                  <button
                    key={tab.key}
                    className={`menu-item${activeToolId === tool.id ? ' active' : ''}`}
                    style={{ '--tab-hue': `var(--${tool.color})` } as CSSProperties}
                    onClick={() => pickToolTab(tool.id)}
                  >
                    <span className="tab-tool-ic mi-icon">
                      <DialogIcon name={tool.icon} size={13} />
                    </span>
                    <span className="tl-name ellipsis">{t(tool.label)}</span>
                    {isTabPinned('tool', tool.id) ? (
                      <span className="tab-pin" role="img" aria-label={t('tabBar.pinned')}>
                        <DialogIcon name="pin" size={11} />
                      </span>
                    ) : null}
                    <span
                      className="tl-close"
                      {...tipProps(t('tabBar.closeTab'))}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeToolTab(tool.id)
                      }}
                    >
                      <DialogIcon name="cancel" size={12} />
                    </span>
                  </button>
                )
              }
              return (
                <button
                  key={tab.key}
                  className={`menu-item${!activeToolId && state.activeTabId === tab.id ? ' active' : ''}`}
                  onClick={() => pickTab(tab.id)}
                >
                  <span className={`tab-dot is-${tab.conn?.status ?? 'disconnected'}`} />
                  <span className="tl-name ellipsis">{tab.conn?.name ?? tab.id}</span>
                  {isTabPinned('conn', tab.id) ? (
                    <span className="tab-pin" role="img" aria-label={t('tabBar.pinned')}>
                      <DialogIcon name="pin" size={11} />
                    </span>
                  ) : null}
                  <span
                    className="tl-close"
                    {...tipProps(t('tabBar.closeTab'))}
                    onClick={(event) => {
                      event.stopPropagation()
                      closeTab(tab.id)
                    }}
                  >
                    <DialogIcon name="cancel" size={12} />
                  </span>
                </button>
              )
            })}
          </div>
        </>
      ) : null}
    </div>
  )
}

export default TabBar