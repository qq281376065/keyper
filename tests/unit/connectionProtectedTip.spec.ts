// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { ConnectionTooltip } from '@/components/ConnectionTooltip'
import { hideTip, tipHolder } from '@/components/tip'
import type { ConnectionItem } from '@/store/useRedis'

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) =>
      vars?.env ? `${key}:${vars.env}` : key,
    locale: 'zh-CN',
  }),
}))

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  hideTip(true)
})

afterEach(() => {
  hideTip(true)
  cleanup()
  vi.unstubAllGlobals()
  document.querySelectorAll('body > .conn-tip-float').forEach((node) => node.remove())
})

describe('连接列表只读保护提示', () => {
  it('默认仍把环境与只读保护合并成全局 tooltip', () => {
    const { container } = render(
      createElement(ConnectionEnvBadge, {
        environment: 'production',
        readOnlyProtected: true,
      }),
    )
    fireEvent.mouseEnter(container.firstElementChild as HTMLElement)
    expect(tipHolder.store.visible).toBe(true)
    expect(tipHolder.store.text).toContain('connectionEnv.envTooltip')
    expect(tipHolder.store.text).toContain('connectionEnv.protectedTooltip')
  })

  it('protectedTipInPanel 时锁标不再弹全局 tooltip，环境文字仍保留环境提示', () => {
    const { container } = render(
      createElement(ConnectionEnvBadge, {
        environment: 'production',
        readOnlyProtected: true,
        protectedTipInPanel: true,
      }),
    )
    const root = container.firstElementChild as HTMLElement
    const envText = screen.getByText('connectionEnv.production')
    const lock = screen.getByLabelText('connectionDialog.readOnlyProtection')

    fireEvent.mouseEnter(root)
    expect(tipHolder.store.visible).toBe(false)
    fireEvent.mouseEnter(lock)
    expect(tipHolder.store.visible).toBe(false)

    fireEvent.mouseEnter(envText)
    expect(tipHolder.store.visible).toBe(true)
    expect(tipHolder.store.text).toBe('connectionEnv.envTooltip:connectionEnv.production')
  })

  it('只保护未设置环境的锁标在 protectedTipInPanel 下没有任何全局 tooltip', () => {
    render(
      createElement(ConnectionEnvBadge, {
        readOnlyProtected: true,
        protectedTipInPanel: true,
      }),
    )
    fireEvent.mouseEnter(screen.getByLabelText('connectionDialog.readOnlyProtection'))
    expect(tipHolder.store.visible).toBe(false)
  })

  it('悬浮面板正文首位展示完整只读保护说明，位于端点块之前', () => {
    const anchor = document.createElement('button')
    document.body.appendChild(anchor)
    const conn = {
      id: 'conn-1',
      name: 'Prod Redis',
      engine: 'redis',
      host: '127.0.0.1',
      port: 6379,
      db: 0,
      status: 'connected',
      readOnlyProtected: true,
      tls: false,
      sshEnabled: false,
      pinned: false,
      latency: 5,
      mode: 'standalone',
      version: '7.2.4',
    } as unknown as ConnectionItem

    render(createElement(ConnectionTooltip, { conn, anchor, active: false }))
    const body = document.querySelector('.conn-tip-body') as HTMLElement | null
    expect(body).toBeTruthy()
    const first = (body as HTMLElement).firstElementChild as HTMLElement
    expect(first.className).toContain('conn-tip-protected')
    expect(first.textContent).toContain('connectionEnv.protectedTooltip')
    const endpoint = (body as HTMLElement).querySelector('.conn-tip-endpoint') as HTMLElement
    expect(
      first.compareDocumentPosition(endpoint) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})