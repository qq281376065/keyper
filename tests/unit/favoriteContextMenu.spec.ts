import { createElement, createRef } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FavoriteContextMenu } from '@/components/favorites/FavoriteContextMenu'
import { t } from '@/i18n'
import type { FavoriteEntry } from '@shared/types'

/**
 * 收藏右键菜单的结构与禁用语义。
 *
 * 不测文案（三种语言各一份），只测「哪些项存在、哪些项在键已不存在时被禁用、
 * 点击是否经由统一入口取目标」—— 这三条是菜单可用性的骨架。
 */

const entry: FavoriteEntry = { key: 'user:1001:profile', db: 3, at: 0 }

/*
 * 菜单组件 → @/i18n → @/services/settings → @/api 会把 mock 拉进来，
 * 而 mock 引用了 Vite 构建时注入的 __APP_VERSION__。测试里没有 define，先补上。
 */
vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

type MenuProps = React.ComponentProps<typeof FavoriteContextMenu>

function renderMenu(overrides: Partial<MenuProps> = {}) {
  const props: MenuProps = {
    menu: { entry, top: 10, left: 10 },
    menuRef: createRef<HTMLDivElement>(),
    onClose: vi.fn(),
    engine: 'redis',
    stale: false,
    type: 'hash',
    runEntryAction: (action) => action(entry),
    onViewValue: vi.fn(),
    onCopyName: vi.fn(),
    onCopyValue: vi.fn(),
    onCopyCommand: vi.fn(),
    onRemoveFavorite: vi.fn(),
    onRename: vi.fn(),
    onSetTtl: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  }
  render(createElement(FavoriteContextMenu, props))
  const menu = document.body.querySelector('.fav-menu') as HTMLElement
  const items = [...menu.querySelectorAll<HTMLButtonElement>('.km-item')]
  return { props, menu, items, labels: items.map((item) => item.textContent ?? '') }
}

afterEach(cleanup)

describe('FavoriteContextMenu', () => {
  it('Redis：与键栏菜单同构的八项，全部可用', () => {
    const { items, labels, menu } = renderMenu()
    expect(items).toHaveLength(8)
    expect(labels).toEqual([
      t('keyBrowser.viewValue'),
      t('common.copyKeyName'),
      t('keyBrowser.copyKeyValue'),
      t('keyBrowser.copyCommand'),
      t('favorites.remove'),
      t('common.renameKey'),
      t('common.setTtl'),
      t('common.deleteKey'),
    ])
    expect(items.every((item) => !item.disabled)).toBe(true)
    /* 菜单头必须写出库号：跨库动作按它执行 */
    expect(menu.querySelector('.km-db')?.textContent).toBe(t('favorites.dbGroup', { db: 3 }))
    expect(menu.querySelector('.type-badge')?.className).toContain('type-hash')
  })

  it('键已不存在：只有「复制键名」与「取消收藏」可用', () => {
    const { items, labels } = renderMenu({ stale: true })
    const enabled = items.filter((item) => !item.disabled).map((item) => item.textContent ?? '')
    expect(enabled).toEqual([t('common.copyKeyName'), t('favorites.remove')])
    /* 删除键必须禁用：对着不存在的键弹确认框只会误导 */
    expect(items[labels.indexOf(t('common.deleteKey'))].disabled).toBe(true)
  })

  it('Memcached：不提供「设置 TTL」，其余同构', () => {
    const { items, labels, menu } = renderMenu({ engine: 'memcached', type: null })
    expect(items).toHaveLength(7)
    expect(labels).not.toContain(t('common.setTtl'))
    expect(menu.querySelector('.km-db')).toBeNull()
  })

  it('点击菜单项经由统一入口取目标，调用方拿到的是条目本身', () => {
    const runEntryAction = vi.fn((action: (entry: FavoriteEntry) => void) => action(entry))
    const onDelete = vi.fn()
    const { items, labels } = renderMenu({ runEntryAction, onDelete })
    items[labels.indexOf(t('common.deleteKey'))].click()
    expect(runEntryAction).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith(entry)
  })

  it('点击遮罩关闭菜单', () => {
    const onClose = vi.fn()
    renderMenu({ onClose })
    const mask = document.body.querySelector('.key-menu-mask') as HTMLElement
    mask.click()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
