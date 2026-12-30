import { blocksKeyChange } from '@/store/valueDrafts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import { DialogIcon } from '@/components/DialogIcon'
import {
  FavoriteContextMenu,
  type FavoriteMetaInfo,
} from '@/components/favorites/FavoriteContextMenu'
import { FilterBox } from '@/components/FilterBox'
import { LiveTtl } from '@/components/LiveTtl'
import { PromptDialog } from '@/components/PromptDialog'
import { tipProps } from '@/components/tip'
import { useSessionStore } from '@/hooks/useSessionStore'
import { useTabBlur } from '@/hooks/useTabBlur'
import { useI18n } from '@/i18n'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import type { ConfirmRequest } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { formatBytes, remainingTtl } from '@/utils/format'
import { emitMcKeysChanged } from '@/utils/memcachedEvents'
import { typeAbbr, typeLabel } from '@/utils/typeLabel'
import { buildRedisCommand } from '@/utils/valueText'
import { copyWholeKeyValue } from '@/utils/keyValueCopy'
import type { FavoriteEntry } from '@shared/types'

/** undefined = 元信息尚未取到；null = 键已不存在 */
type FavoriteMeta = FavoriteMetaInfo | null | undefined

const META_CONCURRENCY = 8

function entryId(entry: Pick<FavoriteEntry, 'db' | 'key'>): string {
  return `${entry.db}\u0000${entry.key}`
}

/**
 * 收藏视图。
 *
 * 收藏只存键名与库号，类型 / TTL 在打开视图时批量补取（并发 8）；
 * 取不到即标记失效，不静默删除 —— 用户可能只是暂时切到了别的实例。
 */
export function FavoritesPanel() {
  const {
    state,
    activeConnection,
    openFavorite,
    removeFavorite,
    clearFavorites,
    removeKeyInDb,
    renameKeyInDb,
    setTtlInDb,
    moveFavorite,
    markSelected,
    askConfirm,
    notify,
  } = useRedis()
  useObservable(useSessionStore())
  const { t } = useI18n()
  const engine = activeConnection?.engine ?? 'redis'
  const [meta, setMeta] = useState<Record<string, FavoriteMeta>>({})
  const [metaLoading, setMetaLoading] = useState(false)
  const [tick, setTick] = useState(0)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ entry: FavoriteEntry; top: number; left: number } | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [renameTarget, setRenameTarget] = useState<FavoriteEntry | null>(null)
  const [ttlTarget, setTtlTarget] = useState<FavoriteEntry | null>(null)

  const connId = state.activeId
  const entries = state.favorites

  useEffect(() => {
    if (!connId) {
      setMeta({})
      setMetaLoading(false)
      return
    }
    let cancelled = false
    const next: Record<string, FavoriteMeta> = {}
    setMeta({})
    setMetaLoading(entries.length > 0)
    void (async () => {
      for (let i = 0; i < entries.length; i += META_CONCURRENCY) {
        const batch = entries.slice(i, i + META_CONCURRENCY)
        const items = await Promise.all(
          batch.map(async (entry) => {
            if (engine === 'memcached') {
              const res = await api.memcached.get(connId, entry.key)
              if (!res.ok) return undefined
              if (!res.data.found) return null
              return {
                type: null,
                ttl: res.data.ttl ?? null,
                ttlAt: res.data.ttl != null ? Date.now() : undefined,
                bytes: res.data.bytes,
              } satisfies FavoriteMetaInfo
            }
            const res = await api.redis.lookupKey(connId, entry.key, entry.db)
            if (!res.ok) return undefined
            return res.data
              ? { type: res.data.type, ttl: res.data.ttl, ttlAt: Date.now() }
              : null
          }),
        )
        if (cancelled) return
        batch.forEach((entry, index) => {
          next[entryId(entry)] = items[index]
        })
        setMeta({ ...next })
      }
      if (!cancelled) setMetaLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [connId, entries, tick, engine])

  const groups = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const visible = keyword ? entries.filter((entry) => entry.key.toLowerCase().includes(keyword)) : entries
    const map = new Map<number, FavoriteEntry[]>()
    for (const entry of visible) {
      const bucket = map.get(entry.db) ?? []
      bucket.push(entry)
      map.set(entry.db, bucket)
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [entries, query])

  const filteredCount = groups.reduce((total, [, list]) => total + list.length, 0)
  const dbCount = useMemo(() => new Set(entries.map((entry) => entry.db)).size, [entries])
  const staleCount = useMemo(
    () => Object.values(meta).filter((item) => item === null).length,
    [meta],
  )

  async function clearAll(): Promise<void> {
    await askConfirm({
      scene: 'favorites',
      target: connId ? { connectionId: connId, db: 'all' } : undefined,
      force: true,
      title: t('favorites.clearTitle'),
      description: t('confirm.favoritesScope'),
      message: t('favorites.clearMessage', { count: entries.length }),
      confirmText: t('favorites.clearConfirm'),
      danger: true,
    }, async () => { await clearFavorites() })
  }

  /**
   * 删除键（不是取消收藏）。
   *
   * 确认框复用全局 ConfirmDialog，明细里带库号 —— 收藏按库分桶，删除走的是显式
   * 带 db 的通道；用户此刻未必在该库视图，不写清库号很容易以为删的是当前库。
   * force：不受「删除键前确认」设置影响（跨库、且收藏页的删除是低频动作）。
   *
   * 删后保留收藏并把这条标记为失效：面板既有原则是"不静默删除收藏"。
   */
  async function askDelete(entry: FavoriteEntry, info: FavoriteMeta): Promise<void> {
    if (!connId || info === null) return
    if (blocksKeyChange(notify, connId, [entry.key], entry.db)) return

    const details: NonNullable<ConfirmRequest['details']> = [{ label: t('common.keyName'), copyable: true, value: entry.key, mono: true }]
    const ttlSeconds = info?.ttl == null ? undefined : remainingTtl(info.ttl, info.ttlAt ?? Date.now())
    const expiration =
      info?.ttl == null ? '—' : info.ttl > 0 ? t('session.seconds', { seconds: info.ttl }) : t('common.noExpiration')
    if (engine === 'memcached') {
      details.push({ label: t('common.expiration'), value: expiration, ttlSeconds, mono: true, tone: 'muted' })
      if (info?.bytes != null) {
        details.push({ label: t('common.size'), value: formatBytes(info.bytes), mono: true, tone: 'muted' })
      }
    } else {
      details.push({ label: t('common.db'), value: `DB ${entry.db}`, mono: true })
      if (info?.type) details.push({ label: t('common.type'), keyType: true, value: info.type, mono: true })
      details.push({ label: t('common.expiration'), value: expiration, ttlSeconds, mono: true, tone: 'muted' })
    }

    await askConfirm({
      scene: 'delete',
      target: { connectionId: connId, db: entry.db },
      title: t('common.deleteKey'),
      message:
        engine === 'memcached'
          ? t('memcachedKeyBrowser.keyRemovedCurrentInstance')
          : t('favorites.deleteKeyMessage', { db: entry.db }),
      details,
      warning: t('common.actionCannotUndoneKeyAll'),
      confirmText: t('common.delete'),
      danger: true,
      force: true,
    }, async () => {
      let done = false
      if (engine === 'memcached') {
        try {
          const res = await api.memcached.remove(connId, entry.key)
          done = res.ok && res.data.ok
          if (!done) notify('err', res.ok ? (res.data.message ?? t('common.deleteFailed')) : res.error)
        } catch (error) {
          notify('err', error instanceof Error ? error.message : t('common.deleteFailed'))
        }
        if (done && state.selectedKey === entry.key) {
          state.selectedKey = null
          state.selectedValue = null
        }
      } else {
        done = await removeKeyInDb(entry.key, entry.db)
      }
      if (!done) return

      /* 保留收藏、把这条标记为失效（meta 置 null 即「已不存在」），不必整表重读 */
      setMeta((prev) => ({ ...prev, [entryId(entry)]: null }))
      notify('ok', t('session.deletedCountKeys', { count: 1 }))
    })
  }

  /* ---------------------------------------------------------------- 右键菜单 */

  /**
   * 打开收藏右键菜单。
   *
   * 定位同键栏：先按鼠标位置原样放置，渲染后再量取真实尺寸修正 ——
   * 菜单高度随引擎（Redis 多一项「设置 TTL」）变化，用固定常量估算会跳。
   */
  function openMenu(event: React.MouseEvent, entry: FavoriteEntry): void {
    event.preventDefault()
    const clientX = event.clientX
    const clientY = event.clientY
    setMenu({ entry, left: clientX, top: clientY })
    requestAnimationFrame(() => {
      const el = menuRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      // 右侧不够就向左翻；底部不够就上移，并留 4px 边距
      const left =
        clientX + rect.width > window.innerWidth ? Math.max(4, clientX - rect.width) : clientX
      const top =
        clientY + rect.height > window.innerHeight
          ? Math.max(4, window.innerHeight - rect.height - 4)
          : clientY
      if (left !== clientX || top !== clientY) setMenu({ entry, left, top })
    })
  }

  function closeMenu(): void {
    setMenu(null)
  }

  /**
   * 菜单动作的统一入口。
   * 必须先取出目标再关菜单：动作若在闭包里二次读取 menu，此时它已被置空。
   */
  function runEntryAction(action: (entry: FavoriteEntry) => void): void {
    const entry = menu?.entry
    if (!entry) return
    closeMenu()
    action(entry)
  }

  /** Esc 关闭菜单；视口变化时坐标会失效，一并关闭 */
  useEffect(() => {
    function onKeydown(event: KeyboardEvent): void {
      if (event.key === 'Escape') closeMenu()
    }
    function onResize(): void {
      closeMenu()
    }
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeydown)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  /* 菜单经 portal 挂在 body 上，标签隐藏时不会跟着消失，必须主动关闭 */
  useTabBlur(closeMenu)

  async function menuCopyName(entry: FavoriteEntry): Promise<void> {
    const done = await copyText(entry.key)
    notify(done ? 'ok' : 'err', done ? t('common.copiedKeyName') : t('common.copyFailedCheckClipboardPermissions'))
  }

  /**
   * 复制键值：收藏项可能不在当前库，读值显式带库号
   * （键栏的同名动作不带库号，因为它操作的必然是当前库的键）。
   */
  async function menuCopyValue(entry: FavoriteEntry): Promise<void> {
    if (!connId) return
    if (engine === 'memcached') {
      const res = await api.memcached.get(connId, entry.key)
      if (!res.ok) {
        notify('err', t('keyBrowser.failedLoadKeyValue', { error: res.error }))
        return
      }
      if (!res.data.found) {
        notify('err', t('memcachedKeyBrowser.keyExpiredDeleted'))
        return
      }
      const done = await copyText(res.data.data)
      notify(
        done ? 'ok' : 'err',
        done
          ? t('keyBrowser.copiedKeyValue', { count: res.data.data.length })
          : t('common.copyFailedCheckClipboardPermissions'),
      )
      return
    }
    await copyWholeKeyValue(connId, entry.key, entry.db, notify)
    }

  /** 复制为读取命令：只生成读取类命令，类型未知时退化为 TYPE + TTL */
  async function menuCopyCommand(entry: FavoriteEntry): Promise<void> {
    const command =
      engine === 'memcached'
        ? `get ${entry.key}`
        : buildRedisCommand(entry.key, meta[entryId(entry)]?.type ?? null)
    const done = await copyText(command)
    notify(done ? 'ok' : 'err', done ? t('keyBrowser.copiedCommand') : t('common.copyFailedCheckClipboardPermissions'))
  }

  async function handleRenameConfirm(next: string): Promise<void> {
    const entry = renameTarget
    setRenameTarget(null)
    if (!entry || !connId) return
    const target = engine === 'memcached' ? next.trim() : next
    if (!target || target === entry.key || blocksKeyChange(notify, connId, [entry.key, target], entry.db)) return

    if (engine === 'memcached') {
      /* Memcached 没有库号与 RENAME：主进程按「读 → 写新键 → 删旧键」组合执行 */
      const res = await api.memcached.rename(connId, entry.key, target)
      if (!res.ok) {
        notify('err', res.error)
        return
      }
      if (!res.data.ok) {
        notify('err', res.data.message ?? t('common.renameFailed'))
        return
      }
      notify('ok', res.data.message ?? t('common.renamed'))
      if (state.selectedKey === entry.key) markSelected(target)
      emitMcKeysChanged(connId)
      await moveFavorite(entry.key, target, entry.db)
      return
    }
    await renameKeyInDb(entry.key, target, entry.db)
  }

  async function handleTtlConfirm(input: string): Promise<void> {
    const entry = ttlTarget
    setTtlTarget(null)
    if (!entry) return
    const seconds = Number(input.trim())
    const value = Number.isFinite(seconds) ? seconds : 0
    const done = await setTtlInDb(entry.key, value, entry.db)
    if (!done) return
    /* 本地同步元信息：TTL 变了不必整表重读 */
    setMeta((prev) => {
      const current = prev[entryId(entry)]
      if (!current) return prev
      return { ...prev, [entryId(entry)]: { ...current, ttl: value > 0 ? value : -1, ttlAt: Date.now() } }
    })
  }

  const ttlInitial = ttlTarget
    ? (() => {
        const info = meta[entryId(ttlTarget)]
        return info?.ttl != null && info.ttl > 0 ? String(info.ttl) : ''
      })()
    : ''

  return (
    <section className="fav-panel">
      <header className="fav-head">
        <FilterBox
          value={query}
          onChange={setQuery}
          placeholder={t('favorites.searchPlaceholder')}
          className="fav-search"
        />
        <button
          type="button"
          className="btn-ghost icon"
          aria-label={t('favorites.refresh')}
          aria-busy={metaLoading}
          {...tipProps(t('favorites.refresh'))}
          onClick={() => setTick((value) => value + 1)}
        >
          <DialogIcon name="refresh" size={15} />
        </button>
        <button
          type="button"
          className="btn-ghost icon fav-clear"
          aria-label={t('favorites.clear')}
          disabled={!entries.length}
          {...tipProps(t('favorites.clear'))}
          onClick={() => void clearAll()}
        >
          <DialogIcon name="clear" size={16} />
        </button>
      </header>

      <div className="fav-body">
        {!entries.length ? (
          <p className="fav-empty">{t('favorites.empty')}</p>
        ) : !groups.length ? (
          <p className="fav-empty">{t('favorites.noMatches', { query: query.trim() })}</p>
        ) : (
          groups.map(([db, list]) => (
            <div className="fav-group" key={db}>
              {engine === 'memcached' ? null : (
                <div className="fav-db mono">{t('favorites.dbGroup', { db })}</div>
              )}
              {list.map((entry) => {
                const info = meta[entryId(entry)]
                const stale = info === null
                /*
                 * 选中态有两个来源：
                 * 1) 键栏当前选中的键（state.selectedKey）—— 点开收藏后 openFavorite 会
                 *    切到条目库并 selectKey，键栏选中它时收藏行也应同步高亮。Redis 按
                 *    「键名 + 库号」匹配，同名键可能同时收藏在多个库，只比键名会误标；
                 *    Memcached 无库号，只比键名。
                 * 2) 右键菜单的目标行 —— 与键栏「右键即选中」一致，让"操作对象是谁"
                 *    一目了然。菜单打开期间由它独占选中外观（键栏右键是替换选中，
                 *    若同时保留 selectedKey 行会出现两行高亮反而说不清操作对象）；
                 *    关闭菜单后回落回 selectedKey。这里只做视觉高亮，不改
                 *    state.selectedKey / activeDb：收藏跨库，贸然选中有把值区切到
                 *    同名错库键的风险。
                 */
                const isMenuTarget = menu != null && entryId(menu.entry) === entryId(entry)
                const selected = menu != null
                  ? isMenuTarget
                  : state.selectedKey === entry.key &&
                    (engine === 'memcached' || entry.db === state.activeDb)
                return (
                  <div
                    className={`fav-row${stale ? ' stale' : ''}${selected ? ' active' : ''}`}
                    key={entryId(entry)}
                    onContextMenu={(event) => openMenu(event, entry)}
                  >
                    <span className="fav-star on" aria-hidden="true">
                      <DialogIcon name="star" size={12} />
                    </span>
                    <button
                      className="fav-key mono ellipsis"
                      {...tipProps(entry.key)}
                      onClick={() => void openFavorite(entry)}
                    >
                      {entry.key}
                    </button>
                    {info?.type ? (
                      <span className={`type-badge type-${info.type}`} {...tipProps(typeLabel(info.type))}>
                        {typeAbbr(info.type)}
                      </span>
                    ) : null}
                    {info ? (
                      info.ttl == null ? (
                        <span className="fav-ttl mono">—</span>
                      ) : (
                        <LiveTtl className="fav-ttl mono" ttl={info.ttl} ttlAt={info.ttlAt} />
                      )
                    ) : stale ? (
                      <span className="fav-stale">{t('favorites.stale')}</span>
                    ) : (
                      <span className="fav-ttl mono">—</span>
                    )}
                    {/* 方案 C：动作条平时不占位，悬停 / 聚焦时顶替 TTL 区域 */}
                    <div className="fav-actions">
                      <button
                        className="fav-act"
                        {...tipProps(t('favorites.remove'))}
                        onClick={() => void removeFavorite(entry)}
                      >
                        <DialogIcon name="star" size={11} />
                        <span className="lbl">{t('favorites.remove')}</span>
                      </button>
                      <span className="fav-act-sep" />
                      <button
                        className="fav-act danger"
                        disabled={stale}
                        {...tipProps(stale ? t('favorites.keyAlreadyGone') : t('common.deleteKey'))}
                        onClick={() => void askDelete(entry, info)}
                      >
                        <DialogIcon name="trash" size={11} />
                        <span className="lbl">{t('common.deleteKey')}</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ))
        )}
      </div>

      {/* 收藏右键菜单：与键栏同一套骨架，跨库动作显式带库号 */}
      {menu ? (
        <FavoriteContextMenu
          menu={menu}
          menuRef={menuRef}
          onClose={closeMenu}
          engine={engine}
          stale={meta[entryId(menu.entry)] === null}
          type={meta[entryId(menu.entry)]?.type ?? null}
          runEntryAction={runEntryAction}
          onViewValue={(entry) => void openFavorite(entry)}
          onCopyName={(entry) => void menuCopyName(entry)}
          onCopyValue={(entry) => void menuCopyValue(entry)}
          onCopyCommand={(entry) => void menuCopyCommand(entry)}
          onRemoveFavorite={(entry) => void removeFavorite(entry)}
          onRename={(entry) => setRenameTarget(entry)}
          onSetTtl={(entry) => setTtlTarget(entry)}
          onDelete={(entry) => void askDelete(entry, meta[entryId(entry)])}
        />
      ) : null}

      {/* 重命名键：与键栏同一个 PromptDialog；Memcached 额外说明组合实现的限制 */}
      {renameTarget ? (
        <PromptDialog
          title={t('common.renameKey')}
          label={t('common.newKeyName')}
          initialValue={renameTarget.key}
          placeholder={t('common.enterNewKeyName')}
          hint={
            engine === 'memcached'
              ? t('memcachedKeyBrowser.memcachedNoRenameCommand')
              : t('keyBrowser.renamingPreservesOriginalTtlValue')
          }
          confirmText={t('common.rename')}
          onConfirm={(next) => void handleRenameConfirm(next)}
          onCancel={() => setRenameTarget(null)}
        />
      ) : null}

      {/* 设置 TTL（仅 Redis） */}
      {ttlTarget ? (
        <PromptDialog
          title={t('common.setTtl')}
          label={t('keyBrowser.timeLive')}
          initialValue={ttlInitial}
          placeholder={t('keyBrowser.blank0MeansNoExpiration')}
          hint={t('keyBrowser.enter0LeaveBlankRemove')}
          confirmText={t('keyBrowser.apply')}
          onConfirm={(next) => void handleTtlConfirm(next)}
          onCancel={() => setTtlTarget(null)}
        />
      ) : null}

      <footer className="fav-status">
        <span className="mono">{t('favorites.statsTotal', { count: entries.length })}</span>
        {engine === 'redis' ? (
          <>
            <span className="sep">·</span>
            <span className="mono">{t('favorites.statsDbs', { count: dbCount })}</span>
          </>
        ) : null}
        {query.trim() ? (
          <>
            <span className="sep">·</span>
            <span className="mono">
              {t('favorites.statsFiltered', { shown: filteredCount, total: entries.length })}
            </span>
          </>
        ) : null}
        {staleCount ? (
          <>
            <span className="sep">·</span>
            <span className="mono fav-status-stale">
              {t('favorites.statsStale', { count: staleCount })}
            </span>
          </>
        ) : null}
        <span className="spacer" />
        {metaLoading ? <span className="mono">{t('favorites.statsLoading')}</span> : null}
      </footer>
    </section>
  )
}
