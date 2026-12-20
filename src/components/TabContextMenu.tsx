import { Fragment, type CSSProperties, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'

/**
 * 主页页签栏右键菜单（方案 A · 经典紧凑）。
 *
 * 沿用 key-menu 的视觉语言：窄菜单 + 目标身份头 + 分组标题 + 小图标 + 右侧状态。
 * 菜单模型（显示哪些项、禁用态、动作回调）由 TabBar 负责组装；
 * 这里只做无状态渲染与点击关闭，方便后续继续套用其他视觉方案。
 */

export interface TabMenuItem {
  key: string
  label: string
  icon: DialogIconName
  disabled?: boolean
  danger?: boolean
  /** 右侧短状态，如「当前」 */
  right?: string
  onSelect: () => void
}

export interface TabMenuGroup {
  label: string
  items: TabMenuItem[]
}

export interface TabMenuModel {
  icon: DialogIconName
  /** 图标语义色（CSS 变量或色值），缺省走品牌色 */
  hue?: string
  title: string
  subtitle: string
  badge: string
  groups: TabMenuGroup[]
  /** 底部单独降权的危险项（关闭页签） */
  danger?: TabMenuItem | null
}

export interface TabContextMenuProps {
  menu: { model: TabMenuModel; top: number; left: number }
  menuRef: RefObject<HTMLDivElement | null>
  onClose: () => void
}

export function TabContextMenu({ menu, menuRef, onClose }: TabContextMenuProps) {
  const { model } = menu
  const hueStyle = model.hue ? ({ '--tm-hue': model.hue } as CSSProperties) : undefined

  function renderItem(item: TabMenuItem, extraClass = ''): ReactElement {
    return (
      <button
        key={item.key}
        type="button"
        className={`tm-item${item.danger ? ' is-danger' : ''}${extraClass}`}
        role="menuitem"
        disabled={item.disabled}
        onClick={() => {
          onClose()
          item.onSelect()
        }}
      >
        <span className="tm-icon">
          <DialogIcon name={item.icon} size={13} />
        </span>
        <span className="tm-text">{item.label}</span>
        {item.right ? <span className="tm-right">{item.right}</span> : null}
      </button>
    )
  }

  return createPortal(
    <div
      className="tab-menu-mask"
      onClick={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        ref={menuRef}
        className="tab-menu"
        role="menu"
        style={{ top: `${menu.top}px`, left: `${menu.left}px` }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="tm-head">
          <span className="tm-ic" style={hueStyle}>
            <DialogIcon name={model.icon} size={14} />
          </span>
          <div className="tm-id">
            <strong>{model.title}</strong>
            <small>{model.subtitle}</small>
          </div>
          <span className="tm-badge">{model.badge}</span>
        </div>

        {model.groups.map((group, index) => (
          <Fragment key={group.label}>
            {index > 0 ? <div className="tm-sep" /> : null}
            <div className="tm-label">{group.label}</div>
            {group.items.map((item) => renderItem(item))}
          </Fragment>
        ))}

        {model.danger ? (
          <>
            <div className="tm-sep" />
            {renderItem(model.danger)}
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}