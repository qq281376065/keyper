// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CompareSnapshot } from '@shared/types'
import type { ReadonlyCompareToolProps } from '@/toolbox/tools/ReadonlyCompareTool'
import { ReadonlyCompareTool } from '@/toolbox/tools/ReadonlyCompareTool'
import { TOOLBOX_TOOLS } from '@/toolbox/tools'

const readMock = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  api: {
    compare: {
      read: readMock,
    },
  },
}))

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/store/global', () => ({
  globalHolder: {
    store: { connections: [], activeId: null },
    subscribe: () => () => undefined,
    getVersion: () => 0,
  },
}))

afterEach(() => {
  cleanup()
  readMock.mockReset()
})

const connections = [
  {
    id: 'local',
    engine: 'redis',
    name: '本地开发',
    host: '127.0.0.1',
    port: 6379,
    db: 0,
    environment: 'development',
  },
  {
    id: 'staging',
    engine: 'redis',
    name: '预发布',
    host: '10.0.0.2',
    port: 6379,
    db: 2,
    environment: 'staging',
  },
  {
    id: 'prod',
    engine: 'redis',
    name: '生产只读',
    host: '10.0.0.3',
    port: 6379,
    db: 0,
    environment: 'production',
    readOnlyProtected: true,
  },
  {
    id: 'mc-local',
    engine: 'memcached',
    name: '本机缓存',
    host: '127.0.0.1',
    port: 11211,
    environment: 'development',
  },
  {
    id: 'mc-prod',
    engine: 'memcached',
    name: '缓存生产',
    host: '10.0.0.4',
    port: 11211,
    environment: 'production',
    readOnlyProtected: true,
  },
] as unknown as ReadonlyCompareToolProps['connections']

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function snap(overrides: Partial<CompareSnapshot> = {}): CompareSnapshot {
  return {
    source: {
      connectionId: 'local',
      connectionName: '本地开发',
      engine: 'redis',
      environment: 'development',
      readOnlyProtected: false,
      host: '127.0.0.1',
      port: 6379,
      db: 0,
    },
    key: 'cache:home:feed',
    readAt: 1766300000000,
    status: 'found',
    dataType: 'string',
    valueKind: 'json',
    ttl: 60,
    completeness: 'complete',
    value: '{"items":24}',
    ...overrides,
  }
}

function renderDialog(initialConnectionId?: string | null) {
  const view = render(
    createElement(ReadonlyCompareTool, {
      connections,
      initialConnectionId: initialConnectionId ?? null,
    } as ReadonlyCompareToolProps),
  )
  return view
}

function clickRun() {
  const button = document.querySelector<HTMLButtonElement>('.cmp-run-btn')!
  fireEvent.click(button)
  return button
}

describe('第四阶段 R06 · ReadonlyCompareTool 只读对比工具', () => {
  it('已注册为工具箱工具，并使用工具箱页签壳层', () => {
    const tool = TOOLBOX_TOOLS.find((item) => item.id === 'readonlycompare')
    expect(tool).toMatchObject({
      label: 'toolbox.readonlyCompareTitle',
      desc: 'toolbox.readonlyCompareHint',
      category: 'dev',
      icon: 'compare',
      ready: true,
    })
    renderDialog('local')
    expect(document.querySelector('.tk-scroll .tk-rc-app')).toBeTruthy()
    expect(document.querySelector('.tk-rc-side')).toBeTruthy()
    expect(document.querySelector('.tk-rc-main .tk-rc-card')).toBeTruthy()
  })

  it('默认按当前连接选择左侧，右侧只列出同引擎连接；切换到 Memcached 后右侧同步为同引擎', () => {
    renderDialog('local')
    const left = screen.getByLabelText('compare.leftSide') as HTMLSelectElement
    const right = screen.getByLabelText('compare.rightSide') as HTMLSelectElement
    expect(left.value).toBe('local')
    expect(right.value).toBe('staging')
    const rightIds = Array.from(right.options).map((option) => option.value)
    expect(rightIds).not.toContain('mc-local')
    expect(rightIds).toContain('prod')
    expect(document.querySelector('.cmp-readonly-bar')?.textContent).toBe('compare.readonlyNotice')

    fireEvent.change(left, { target: { value: 'mc-local' } })
    expect(left.value).toBe('mc-local')
    expect(right.value).toBe('mc-prod')
    const mcRightIds = Array.from(right.options).map((option) => option.value)
    expect(mcRightIds).toEqual(['', 'mc-local', 'mc-prod'])
    expect(document.querySelector('.cmp-source-card.is-left .cmp-db-input')).toBeNull()
    expect(document.querySelector('.cmp-source-card.is-right .cmp-db-input')).toBeNull()
  })

  it('默认选中的是 Memcached 时右侧也按同引擎挑选，不混入 Redis', () => {
    renderDialog('mc-prod')
    const left = screen.getByLabelText('compare.leftSide') as HTMLSelectElement
    const right = screen.getByLabelText('compare.rightSide') as HTMLSelectElement
    expect(left.value).toBe('mc-prod')
    expect(right.value).toBe('mc-local')
  })

  it('空键名与非法库号在表单内校验，不发起只读请求', () => {
    renderDialog('local')
    clickRun()
    expect(document.querySelector('.cmp-form-error')?.textContent).toBe('compare.keyRequired')
    expect(readMock).not.toHaveBeenCalled()

    const keyInput = document.querySelector<HTMLInputElement>('#cmp-key-input')!
    fireEvent.change(keyInput, { target: { value: 'cache:home:feed' } })
    const leftDb = document.querySelector<HTMLInputElement>('.cmp-source-card.is-left .cmp-db-input')!
    fireEvent.change(leftDb, { target: { value: '-1' } })
    clickRun()
    expect(document.querySelector('.cmp-form-error')?.textContent).toBe('compare.invalidDb')
    expect(readMock).not.toHaveBeenCalled()

    fireEvent.change(leftDb, { target: { value: '1.5' } })
    clickRun()
    expect(document.querySelector('.cmp-form-error')?.textContent).toBe('compare.invalidDb')
    expect(readMock).not.toHaveBeenCalled()
  })

  it('按左→右顺序读取，加载中禁用按钮，结果展示来源/读取时间/TTL 与 JSON 路径差异', async () => {
    const leftDeferred = deferred<{ ok: true; data: CompareSnapshot }>()
    const rightDeferred = deferred<{ ok: true; data: CompareSnapshot }>()
    readMock
      .mockReturnValueOnce(leftDeferred.promise)
      .mockReturnValueOnce(rightDeferred.promise)
    renderDialog('local')
    fireEvent.change(document.querySelector('#cmp-key-input')!, {
      target: { value: 'cache:home:feed' },
    })
    const button = clickRun()
    expect(button.disabled).toBe(true)
    expect(document.querySelector('.cmp-loading')?.textContent).toBe(
      'compare.loadingTitlecompare.loadingDesc',
    )
    expect(readMock).toHaveBeenCalledTimes(1)
    expect(readMock).toHaveBeenNthCalledWith(1, {
      connectionId: 'local',
      key: 'cache:home:feed',
      db: 0,
    })

    await act(async () => {
      leftDeferred.resolve({ ok: true, data: snap() })
      await leftDeferred.promise
    })
    await waitFor(() => expect(readMock).toHaveBeenCalledTimes(2))
    expect(readMock).toHaveBeenNthCalledWith(2, {
      connectionId: 'staging',
      key: 'cache:home:feed',
      db: 2,
    })

    const rightSnap = snap({
      source: {
        connectionId: 'staging',
        connectionName: '预发布',
        engine: 'redis',
        environment: 'staging',
        readOnlyProtected: false,
        host: '10.0.0.2',
        port: 6379,
        db: 2,
      },
      value: '{"items":23}',
    })
    await act(async () => {
      rightDeferred.resolve({ ok: true, data: rightSnap })
      await rightDeferred.promise
    })
    await waitFor(() => expect(document.querySelector('.cmp-verdict.is-different')).toBeTruthy())
    expect(document.querySelector('.cmp-verdict-title')?.textContent).toBe('compare.verdictDifferent')
    const verdictChips = document.querySelector('.cmp-findings')?.textContent ?? ''
    expect(verdictChips).toContain('compare.findingContent')
    const facts = document.querySelector('.cmp-snap-grid')?.textContent ?? ''
    expect(facts).toContain('本地开发 · 127.0.0.1:6379 / db0')
    expect(facts).toContain('预发布 · 10.0.0.2:6379 / db2')
    expect(facts).toContain('compare.readAt')
    expect(facts).toContain('compare.ttlSeconds')
    expect(facts).toContain('compare.complete')

    const jsonRows = document.querySelector('.cmp-table tbody')?.textContent ?? ''
    expect(jsonRows).toContain('$.items')
    expect(jsonRows).toContain('24')
    expect(jsonRows).toContain('23')
    expect(jsonRows).toContain('compare.diffStateChanged')

    // 修改键名立即清空旧结果，回到空态，避免把旧差异误当成新键的结论
    fireEvent.change(document.querySelector('#cmp-key-input')!, {
      target: { value: 'another:key' },
    })
    expect(document.querySelector('.cmp-result')).toBeNull()
    expect(document.querySelector('.cmp-state')?.textContent).toContain('compare.emptyTitle')
  })

  it('左右互换同步交换连接与库号', () => {
    renderDialog('local')
    fireEvent.click(document.querySelector('.cmp-swap')!)
    const left = screen.getByLabelText('compare.leftSide') as HTMLSelectElement
    const right = screen.getByLabelText('compare.rightSide') as HTMLSelectElement
    expect(left.value).toBe('staging')
    expect(right.value).toBe('local')
    expect(document.querySelector<HTMLInputElement>('.cmp-source-card.is-left .cmp-db-input')!.value).toBe('2')
    expect(document.querySelector<HTMLInputElement>('.cmp-source-card.is-right .cmp-db-input')!.value).toBe('0')
  })

  it('不支持的 Redis 类型判为 unknown，展示未知原因且不伪造差异', async () => {
    const listSnap = snap({
      dataType: 'list',
      valueKind: 'unsupported',
      value: null,
      completeness: 'unknown',
      completenessReason: 'unsupported-type',
      size: 3,
    })
    readMock.mockResolvedValue({ ok: true, data: listSnap })
    renderDialog('local')
    fireEvent.change(document.querySelector('#cmp-key-input')!, {
      target: { value: 'queue:email:pending' },
    })
    clickRun()
    await waitFor(() => expect(document.querySelector('.cmp-verdict.is-unknown')).toBeTruthy())
    expect(document.querySelector('.cmp-findings')?.textContent).toContain(
      'compare.reasonLeftUnsupported',
    )
    expect(document.querySelector('.cmp-findings')?.textContent).toContain(
      'compare.reasonRightUnsupported',
    )
    expect(document.querySelector('.cmp-snap-empty')?.textContent).toBe('compare.noPreview')
    expect(document.querySelector('.cmp-details')).toBeNull()
  })

  it('单侧 API 失败时转成错误快照展示，结论保持 unknown 并提示读取失败原因', async () => {
    readMock
      .mockResolvedValueOnce({ ok: false, error: 'timeout' })
      .mockResolvedValueOnce({ ok: true, data: snap() })
    renderDialog('local')
    fireEvent.change(document.querySelector('#cmp-key-input')!, {
      target: { value: 'cache:home:feed' },
    })
    clickRun()
    await waitFor(() => expect(document.querySelector('.cmp-verdict.is-unknown')).toBeTruthy())
    expect(document.querySelector('.cmp-findings')?.textContent).toContain('compare.reasonLeftError')
    expect(document.querySelector('.cmp-snap-error')?.textContent).toBe('compare.sideReadFailed')
  })

  it('加载过程中修改输入使旧请求失效，慢响应不会把旧结果写回界面', async () => {
    const slow = deferred<{ ok: true; data: CompareSnapshot }>()
    readMock.mockReturnValueOnce(slow.promise)
    renderDialog('local')
    const keyInput = document.querySelector<HTMLInputElement>('#cmp-key-input')!
    fireEvent.change(keyInput, { target: { value: 'first:key' } })
    clickRun()
    fireEvent.change(keyInput, { target: { value: 'second:key' } })
    await act(async () => {
      slow.resolve({ ok: true, data: snap() })
      await slow.promise
    })
    expect(readMock).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.cmp-result')).toBeNull()
    expect(document.querySelector('.cmp-state')?.textContent).toContain('compare.emptyTitle')
  })
})