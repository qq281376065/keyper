import { createPortal } from 'react-dom'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { typeAbbr, typeLabel } from '@/utils/typeLabel'
import type { FavoriteEntry, RedisKeyItem } from '@shared/types'

/**
 * 收藏行右键菜单（与键栏 KeyContextMenu 同一套骨架与样式）。
 *
 * 语义差异只有一处：收藏条目自带库号，跨库动作（读值 / 重命名 / 改 TTL / 删除）
 * 全部走显式 db 通道，因此菜单头把库号写出来 —— 用户此刻未必在该库视图里，
 * 不写库号很容易以为操作的是当前库。
 *
 * 键已不存在（stale）时，除「复制键名」「取消收藏」外的项全部禁用：
 * 它们要么要读服务端、要么会对着一个不存在的键做写操作。
 */

export interface FavoriteMetaInfo {
  /** Redis 的类型；Memcached 没有类型 */
  type: RedisKeyItem['type'] | null
  /** 剩余秒数；null 表示服务端不提供 TTL */
  ttl: number | null
  ttlAt?: number
  /** Memcached 的值字节数（Redis 不提供） */
  bytes?: number
}

export interface FavoriteContextMenuProps {
  menu: { entry: FavoriteEntry; top: number; left: number }
  menuRef: React.RefObject<HTMLDivElement | null>
  onClose: () => void
  engine: 'redis' | 'memcached'
  /** 键已不存在：需要访问服务端的项全部禁用 */
  stale: boolean
  /** Redis 的值类型（Memcached 为 null） */
  type: RedisKeyItem['type'] | null
  /** 动作统一入口：先取目标再关菜单（与键栏同语义，避免回调里读到已置空的 state） */
  runEntryAction: (action: (entry: FavoriteEntry) => void) => void
  onViewValue: (entry: FavoriteEntry) => void
  onCopyName: (entry: FavoriteEntry) => void
  onCopyValue: (entry: FavoriteEntry) => void
  onCopyCommand: (entry: FavoriteEntry) => void
  onRemoveFavorite: (entry: FavoriteEntry) => void
  onRename: (entry: FavoriteEntry) => void
  onSetTtl: (entry: FavoriteEntry) => void
  onDelete: (entry: FavoriteEntry) => void
}

export function FavoriteContextMenu({
  menu,
  menuRef,
  onClose,
  engine,
  stale,
  type,
  runEntryAction,
  onViewValue,
  onCopyName,
  onCopyValue,
  onCopyCommand,
  onRemoveFavorite,
  onRename,
  onSetTtl,
  onDelete,
}: FavoriteContextMenuProps) {
  const { t } = useI18n()
  const { entry } = menu
  /** 禁用项的提示统一为「键已不存在」；可用项不挂提示 */
  const staleTip = stale ? t('favorites.keyAlreadyGone') : ''

  return createPortal(
    <div
      className="key-menu-mask s-key-browser"
      onClick={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        ref={menuRef}
        className="key-menu fav-menu s-key-browser"
        style={{ top: `${menu.top}px`, left: `${menu.left}px` }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="km-head">
          {type ? (
            <span className={`type-badge type-${type}`} {...tipProps(typeLabel(type))}>
              {typeAbbr(type)}
            </span>
          ) : engine === 'memcached' ? (
            <span className="type-badge type-string" {...tipProps(t('memcachedKeyBrowser.memcachedValue'))}>
              M
            </span>
          ) : (
            <DialogIcon name="star" size={13} className="km-prefix-icon" />
          )}
          <span className="mono ellipsis" {...tipProps(entry.key)}>
            {entry.key}
          </span>
          {engine === 'memcached' ? null : <span className="km-db mono">{t('favorites.dbGroup', { db: entry.db })}</span>}
        </div>

        <button
          className="km-item"
          disabled={stale}
          {...tipProps(staleTip)}
          onClick={() => runEntryAction(onViewValue)}
        >
          <DialogIcon name="eye" size={14} className="km-icon" />
          <span>{t('keyBrowser.viewValue')}</span>
        </button>

        <div className="km-group">{t('common.copy')}</div>
        <button className="km-item" onClick={() => runEntryAction(onCopyName)}>
          <DialogIcon name="text" size={14} className="km-icon" />
          <span>{t('common.copyKeyName')}</span>
        </button>
        <button
          className="km-item"
          disabled={stale}
          {...tipProps(staleTip)}
          onClick={() => runEntryAction(onCopyValue)}
        >
          <DialogIcon name="copy" size={14} className="km-icon" />
          <span>{t('keyBrowser.copyKeyValue')}</span>
        </button>
        <button
          className="km-item"
          disabled={stale}
          {...tipProps(staleTip)}
          onClick={() => runEntryAction(onCopyCommand)}
        >
          <DialogIcon name="terminal" size={14} className="km-icon" />
          <span>{t('keyBrowser.copyCommand')}</span>
        </button>

        <div className="km-group">{t('keyBrowser.manage')}</div>
        <button className="km-item" onClick={() => runEntryAction(onRemoveFavorite)}>
          <DialogIcon name="star" size={14} className="km-icon" />
          <span>{t('favorites.remove')}</span>
        </button>
        <button
          className="km-item"
          disabled={stale}
          {...tipProps(staleTip)}
          onClick={() => runEntryAction(onRename)}
        >
          <DialogIcon name="edit" size={14} className="km-icon" />
          <span>{t('common.renameKey')}</span>
        </button>
        {/* Memcached 键栏的右键菜单不提供改 TTL（协议语义与 Redis 不同），这里保持一致 */}
        {engine === 'redis' ? (
          <button
            className="km-item"
            disabled={stale}
            {...tipProps(staleTip)}
            onClick={() => runEntryAction(onSetTtl)}
          >
            <DialogIcon name="clock" size={14} className="km-icon" />
            <span>{t('common.setTtl')}</span>
          </button>
        ) : null}

        <div className="km-sep" />

        <button
          className="km-item danger"
          disabled={stale}
          {...tipProps(staleTip)}
          onClick={() => runEntryAction(onDelete)}
        >
          <DialogIcon name="trash" size={14} className="km-icon" />
          <span>{t('common.deleteKey')}</span>
        </button>
      </div>
    </div>,
    document.body,
  )
}
