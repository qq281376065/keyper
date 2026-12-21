// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'

vi.mock('@/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

afterEach(() => cleanup())

describe('R05 · 连接环境与只读保护徽标', () => {
  it('旧连接未标记环境且未开启保护时不渲染任何内容', () => {
    const { container } = render(createElement(ConnectionEnvBadge, {}))
    expect(container.firstChild).toBeNull()
  })

  it('同时显示环境文字与锁标，仅靠颜色不可传达的语义都有文本/可读标签', () => {
    const { container } = render(
      createElement(ConnectionEnvBadge, {
        environment: 'production',
        readOnlyProtected: true,
        className: 'viewer-env',
      }),
    )
    expect(screen.getByText('connectionEnv.production')).toBeTruthy()
    expect(screen.getByLabelText('connectionDialog.readOnlyProtection')).toBeTruthy()
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('conn-env-badge')
    expect(root.className).toContain('s-env-badge')
    expect(root.className).toContain('is-protected')
    expect(root.className).toContain('viewer-env')
  })

  it('未开启保护的带环境连接只显示环境文字，不显示锁标', () => {
    const { container } = render(
      createElement(ConnectionEnvBadge, {
        environment: 'testing',
        readOnlyProtected: false,
      }),
    )
    expect(screen.getByText('connectionEnv.testing')).toBeTruthy()
    expect(screen.queryByLabelText('connectionDialog.readOnlyProtection')).toBeNull()
    expect((container.firstElementChild as HTMLElement).className).not.toContain('is-protected')
  })

  it('窄场景可只显示锁标（showEnv=false），保护的 aria 标签仍存在', () => {
    render(
      createElement(ConnectionEnvBadge, {
        environment: 'production',
        readOnlyProtected: true,
        showEnv: false,
      }),
    )
    expect(screen.queryByText('connectionEnv.production')).toBeNull()
    expect(screen.getByLabelText('connectionDialog.readOnlyProtection')).toBeTruthy()
  })
})