// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZsetMemberLookupResult, ZsetRangeQueryResult } from '@shared/types'
import { ZsetQueryPanel } from '@/components/ZsetQueryPanel'

vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

const lookupMock = vi.hoisted(() => vi.fn())
const rangeMock = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  api: {
    redis: {
      zsetLookup: lookupMock,
      zsetRange: rangeMock,
    },
  },
}))

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

afterEach(() => {
  cleanup()
  lookupMock.mockReset()
  rangeMock.mockReset()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function renderPanel(overrides: Partial<Parameters<typeof ZsetQueryPanel>[0]> = {}) {
  const props = {
    connectionId: 'conn-1',
    db: 0,
    keyName: 'phase2:zset',
    mode: 'exact' as const,
    onExit: vi.fn(),
    ...overrides,
  }
  const view = render(
    createElement(ZsetQueryPanel, {
      connectionId: props.connectionId,
      db: props.db,
      keyName: props.keyName,
      mode: props.mode,
      initialMember: props.initialMember,
      onExit: props.onExit,
    }),
  )
  return { ...view, props }
}

function lookupResult(overrides: Partial<ZsetMemberLookupResult> = {}): ZsetMemberLookupResult {
  return {
    status: 'found',
    key: 'phase2:zset',
    member: ' team ',
    score: '0',
    rank: 3,
    total: 10,
    readAt: 1766276256000,
    neighbors: [
      { member: 'near:above', score: '2', rank: 2 },
      { member: ' team ', score: '0', rank: 3 },
      { member: 'near:below', score: '-1', rank: 4 },
    ],
    ...overrides,
  }
}

describe('第二阶段 R04 · ZsetQueryPanel 交互与竞态清理', () => {
  it('精确查询原样提交成员（不 trim），展示零分/排名/原文，连接切换后旧慢请求不覆盖新状态', async () => {
    const first = deferred<{ ok: true; data: ZsetMemberLookupResult }>()
    lookupMock.mockReturnValueOnce(first.promise)
    const { rerender, props } = renderPanel()

    const input = document.querySelector<HTMLTextAreaElement>('.zset-query-member-input')!
    fireEvent.change(input, { target: { value: ' team ' } })
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.lookupAction' }))
    expect(lookupMock).toHaveBeenCalledWith('conn-1', 'phase2:zset', ' team ', { db: 0 })
    expect(document.querySelector('.zset-query-loading')?.textContent).toBe('zsetQuery.lookingUp')

    await act(async () => {
      first.resolve({ ok: true, data: lookupResult() })
      await first.promise
    })
    await waitFor(() => expect(document.querySelector('.zset-query-exact-result')).toBeTruthy())
    expect(document.querySelector('.zset-query-raw')?.textContent).toBe(' team ')
    expect(document.querySelector('.zset-query-score')?.textContent).toBe('0')
    expect(screen.queryByText('zsetQuery.scoreAsTime')).toBeNull()
    expect(document.querySelector('.zset-query-facts')?.textContent).toContain('zsetQuery.rankValue')
    expect(document.querySelector('.zset-query-result-hint')?.textContent).toBe('zsetQuery.requeryHint')
    // 结果卡片不再重复放「重新查询」，仅保留上方主按钮
    expect(document.querySelector('.zset-query-requery-btn')).toBeNull()
    expect(screen.getByRole('button', { name: 'zsetQuery.lookupAgain' })).toBeTruthy()
    // 首次发现已带附近成员，点击展开不重复请求
    const neighborToggle = document.querySelector<HTMLButtonElement>('.zset-query-neighbors-toggle')!
    fireEvent.click(neighborToggle)
    expect(lookupMock).toHaveBeenCalledTimes(1)
    const targetNeighbor = document.querySelector('.zset-query-neighbor-row.is-target')!
    expect(targetNeighbor.children).toHaveLength(3)
    expect(targetNeighbor.querySelector('.zset-query-neighbor-member .zset-query-target-tag')).toBeTruthy()

    // 切连接后旧状态清空；再发一个慢请求并在返回前切库，旧结果不能写入
    rerender(
      createElement(ZsetQueryPanel, {
        connectionId: 'conn-2',
        db: 0,
        keyName: 'phase2:zset',
        mode: 'exact',
        onExit: props.onExit,
      }),
    )
    expect(screen.getByText('zsetQuery.lookupIdle')).toBeTruthy()
    const stale = deferred<{ ok: true; data: ZsetMemberLookupResult }>()
    lookupMock.mockReturnValueOnce(stale.promise)
    fireEvent.change(document.querySelector<HTMLTextAreaElement>('.zset-query-member-input')!, {
      target: { value: 'stale' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.lookupAction' }))
    rerender(
      createElement(ZsetQueryPanel, {
        connectionId: 'conn-2',
        db: 1,
        keyName: 'phase2:zset',
        mode: 'exact',
        onExit: props.onExit,
      }),
    )
    await act(async () => {
      stale.resolve({
        ok: true,
        data: lookupResult({ member: 'stale', score: '99', rank: 1, status: 'found' }),
      })
      await stale.promise
    })
    expect(document.querySelector('.zset-query-exact-result')).toBeNull()
    expect(screen.getByText('zsetQuery.lookupIdle')).toBeTruthy()
  })

  it('带入原筛选词，快捷键提交，编辑后立即作废旧请求与已显示结果', async () => {
    const old = deferred<{ ok: true; data: ZsetMemberLookupResult }>()
    lookupMock.mockReturnValueOnce(old.promise)
    renderPanel({ db: 3, initialMember: ' Team::42 ' })
    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(input.value).toBe(' Team::42 ')
    expect(screen.getByText('DB 3')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true })
    expect(lookupMock).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
    expect(lookupMock).toHaveBeenCalledWith('conn-1', 'phase2:zset', ' Team::42 ', { db: 3 })
    fireEvent.change(input, { target: { value: 'next\nuser' } })
    lookupMock.mockResolvedValueOnce({ ok: true, data: lookupResult({ member: 'next\nuser', score: '1770000000123' }) })
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
    const local = (await screen.findByText('zsetQuery.scoreAsTime')).nextElementSibling!
    expect(local.textContent).toContain('.123')
    expect(local.textContent).toContain('toolbox.tsMs')
    expect(lookupMock).toHaveBeenLastCalledWith('conn-1', 'phase2:zset', 'next\nuser', { db: 3 })
    await act(async () => {
      old.resolve({ ok: true, data: lookupResult({ member: ' Team::42 ' }) })
      await old.promise
    })
    expect(document.querySelector('.zset-query-score')?.textContent).toBe('1770000000123')
    fireEvent.change(input, { target: { value: '' } })
    expect(document.querySelector('.zset-query-score')).toBeNull()
    lookupMock.mockResolvedValueOnce({ ok: true, data: lookupResult({ member: '', score: '1770000000' }) })
    fireEvent.click(screen.getByText('zsetQuery.lookupAction'))
    expect(lookupMock).toHaveBeenLastCalledWith('conn-1', 'phase2:zset', '', { db: 3 })
    expect((await screen.findByText('zsetQuery.scoreAsTime')).nextElementSibling?.textContent).toContain('toolbox.tsSec')
  })

  it('未找到成员时沿用统一字段展示原始分数、排名和读取时间', async () => {
    lookupMock.mockResolvedValueOnce({
      ok: true,
      data: lookupResult({ status: 'missing', score: null, rank: null, total: 10 }),
    })
    renderPanel({ initialMember: 'nobody' })
    fireEvent.click(screen.getByText('zsetQuery.lookupAction'))
    expect(await screen.findByText('zsetQuery.statusMissingDetail')).toBeTruthy()
    const labels = [...document.querySelectorAll('.zset-query-facts dt')].map((el) => el.textContent)
    expect(labels).toEqual([
      'zsetQuery.fieldMember',
      'zsetQuery.fieldRawScore',
      'zsetQuery.fieldGlobalRank',
      'zsetQuery.fieldReadAt',
    ])
    expect(document.querySelector('.zset-query-fact dd.zset-query-missing-value')?.textContent).toBe(
      '—',
    )
    expect(document.querySelector('.zset-query-facts')?.textContent).toContain(
      'zsetQuery.rankMissingValue',
    )
    expect(document.querySelector('.zset-query-facts dd.zset-query-read-time')).toBeTruthy()
    expect(document.querySelector('.zset-query-exact-result .zset-query-meta')).toBeNull()
  })

  it.each([
    ['key-missing', 'statusKeyMissing'],
    ['wrong-type', 'statusWrongType'],
    ['timeout', 'statusTimeout'],
    ['permission', 'statusPermission'],
    ['error', 'statusError'],
    ['missing', 'statusMissingDetail'],
    ['changed', 'statusChangedDetail'],
  ] as const)('无底层报错文本时仍明确显示 %s 的本地化提示', async (status, key) => {
    lookupMock.mockResolvedValueOnce({ ok: true, data: lookupResult({ status }) })
    renderPanel()
    fireEvent.click(screen.getByText('zsetQuery.lookupAction'))
    expect(await screen.findByText(`zsetQuery.${key}`)).toBeTruthy()
    expect(document.querySelector('.zset-query-score')).toBeNull()
    expect(screen.getByText('zsetQuery.lookupAgain')).toBeTruthy()
  })

  it('附近成员跟随库号，权限不足时保留原查询，重试期间修改输入会丢弃迟到结果', async () => {
    const pending = deferred<{ ok: true; data: ZsetMemberLookupResult }>()
    lookupMock
      .mockResolvedValueOnce({ ok: true, data: lookupResult({ neighbors: undefined }) })
      .mockResolvedValueOnce({ ok: true, data: lookupResult({ status: 'permission' }) })
      .mockReturnValueOnce(pending.promise)
    renderPanel({ initialMember: ' team ', db: 4 })
    fireEvent.click(screen.getByText('zsetQuery.lookupAction'))
    fireEvent.click(await screen.findByText('zsetQuery.expandNeighbors'))
    expect(lookupMock).toHaveBeenLastCalledWith('conn-1', 'phase2:zset', ' team ', { db: 4, neighborsRadius: 5 })
    expect(await screen.findByText('zsetQuery.statusPermission')).toBeTruthy()
    expect(document.querySelector('.zset-query-score')?.textContent).toBe('0')
    fireEvent.click(screen.getByText('zsetQuery.expandNeighbors'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'new' } })
    await act(async () => {
      pending.resolve({ ok: true, data: lookupResult() })
      await pending.promise
    })
    expect(document.querySelector('.zset-query-exact-result')).toBeNull()
  })

  it('时间范围必须显式选择秒/毫秒，切换单位清空旧结果且旧单位慢请求失效', async () => {
    const seconds = deferred<{ ok: true; data: ZsetRangeQueryResult }>()
    rangeMock.mockReturnValueOnce(seconds.promise)
    renderPanel({ mode: 'range' })

    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.rangeKindTime' }))
    const kindRow = document.querySelector('.zset-query-kind-row')
    expect(kindRow?.textContent).toContain('zsetQuery.rangeKindLabel')
    expect(kindRow?.textContent).toContain('zsetQuery.timeUnitLabel')
    const unitGroup = kindRow?.querySelector('.zset-query-unit-group') as HTMLElement | null
    expect(unitGroup?.parentElement).toBe(kindRow)
    expect(unitGroup?.classList.contains('zset-query-field')).toBe(true)
    expect(unitGroup?.querySelector('.zset-query-unit-btn')).toBeTruthy()
    const kindField = kindRow?.querySelector('.zset-query-kind-field')
    expect(kindField?.classList.contains('zset-query-field')).toBe(true)
    expect(kindField?.querySelector('.zset-query-seg-btn')).toBeTruthy()
    expect(unitGroup?.querySelector('.zset-query-label')?.textContent).toBe('zsetQuery.timeUnitLabel')
    const timeFields = document.querySelector('.zset-query-time-fields')
    const timePickers = timeFields?.querySelector('.zset-query-time-pickers')
    const timeFoot = timeFields?.querySelector('.zset-query-time-foot')
    expect(timePickers).toBeTruthy()
    expect(timeFoot).toBeTruthy()
    expect(
      (timePickers as HTMLElement).compareDocumentPosition(timeFoot as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(timeFoot?.querySelector('.zset-query-today')?.textContent).toContain('zsetQuery.today')
    expect(timePickers?.querySelector('.zset-query-today')).toBeNull()
    const submitBefore = screen.getByRole('button', { name: 'zsetQuery.rangeAction' }) as HTMLButtonElement
    expect(submitBefore.disabled).toBe(true)
    expect(screen.getByText('zsetQuery.timeUnitPrompt')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.timeUnitSeconds' }))
    const submit = screen.getByRole('button', { name: 'zsetQuery.rangeAction' }) as HTMLButtonElement
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    expect(rangeMock).toHaveBeenCalledTimes(1)
    const [connId, keyName, options] = rangeMock.mock.calls[0]
    expect(connId).toBe('conn-1')
    expect(keyName).toBe('phase2:zset')
    expect(options).toMatchObject({
      minInclusive: true,
      maxInclusive: false,
      order: 'desc',
      offset: 0,
      limit: 100,
    })
    // 默认“今天”：本地零点到次日零点，秒边界为 10 位整数且结束大于开始
    expect(String(options.min)).toMatch(/^\d{10}$/)
    expect(Number(options.max)).toBeGreaterThan(Number(options.min))

    // 请求未返回就切换毫秒单位：清理旧结果并让旧响应失效
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.timeUnitMilliseconds' }))
    expect(screen.getByText('zsetQuery.rangeIdle')).toBeTruthy()
    await act(async () => {
      seconds.resolve({
        ok: true,
        data: {
          status: 'ok',
          key: 'phase2:zset',
          total: 120,
          entries: [{ member: 'm:1', score: '5' }],
          order: 'desc',
          offset: 0,
          nextOffset: 100,
          readAt: Date.now(),
        },
      })
      await seconds.promise
    })
    expect(screen.queryByText('zsetQuery.rangeSummary')).toBeNull()
    expect(screen.getByText('zsetQuery.rangeIdle')).toBeTruthy()

    // 毫秒单位下重新查询并展示结果；分页按钮发起 offset=100 的下一页
    rangeMock.mockResolvedValueOnce({
      ok: true,
      data: {
        status: 'ok',
        key: 'phase2:zset',
        total: 120,
        entries: [{ member: 'm:2', score: '4' }],
        order: 'desc',
        offset: 0,
        nextOffset: 100,
        readAt: Date.now(),
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.rangeAction' }))
    await waitFor(() => expect(screen.getByText('zsetQuery.rangeSummary')).toBeTruthy())
    const rangeCard = document.querySelector('.zset-query-range-result')
    const rangeHead = rangeCard?.querySelector('.zset-query-result-head')
    const rangeSubtitle = rangeCard?.querySelector('.zset-query-result-subtitle')
    expect(rangeSubtitle?.textContent).toBe('zsetQuery.rangeDefaultNote')
    expect(rangeHead?.nextElementSibling).toBe(rangeSubtitle)
    expect(rangeCard?.querySelector('.zset-query-result-hint')?.textContent).toBe('zsetQuery.requeryHint')
    expect(
      [...(rangeCard?.querySelectorAll('.zset-query-facts dt') ?? [])].map((el) => el.textContent),
    ).toEqual(['zsetQuery.fieldQueryCriteria', 'zsetQuery.fieldMatchSummary', 'zsetQuery.fieldReadAt'])
    expect(rangeCard?.querySelector('.zset-query-facts dd.zset-query-read-time')).toBeTruthy()
    expect(rangeCard?.querySelector('.zset-query-subhead')?.textContent).toBe('zsetQuery.rangeOrderDesc')
    expect(rangeCard?.querySelector('.zset-query-meta')).toBeNull()
    expect(document.querySelector('.zset-query-actions .zset-query-note')).toBeNull()
    const msOptions = rangeMock.mock.calls[1][2]
    expect(String(msOptions.min)).toMatch(/^\d{13}$/)

    rangeMock.mockResolvedValueOnce({
      ok: true,
      data: {
        status: 'ok',
        key: 'phase2:zset',
        total: 120,
        entries: [{ member: 'm:3', score: '3' }],
        order: 'desc',
        offset: 100,
        nextOffset: null,
        readAt: Date.now(),
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.rangeLoadMore' }))
    await waitFor(() => expect(document.querySelectorAll('.zset-query-range-row')).toHaveLength(2))
    expect(rangeMock.mock.calls[2][2]).toMatchObject({ offset: 100, limit: 100 })
    expect(screen.getByText('zsetQuery.rangeLoadedAll')).toBeTruthy()
  })

  it('普通数值范围校验非法边界并禁用查询；包含/排除边界原样传给接口', async () => {
    rangeMock.mockResolvedValueOnce({
      ok: true,
      data: {
        status: 'ok',
        key: 'phase2:zset',
        total: 0,
        entries: [],
        order: 'desc',
        offset: 0,
        nextOffset: null,
        readAt: Date.now(),
      },
    })
    renderPanel({ mode: 'range' })
    const min = document.querySelector<HTMLInputElement>('.zset-query-numeric-min')!
    const max = document.querySelector<HTMLInputElement>('.zset-query-numeric-max')!
    const numericFields = document.querySelector('.zset-query-range-fields')
    const numericChecks = document.querySelector('.zset-query-range-checks')
    expect(numericFields?.querySelector('.zset-query-check')).toBeNull()
    expect(numericChecks?.querySelectorAll('.zset-query-check')).toHaveLength(2)
    expect(
      (numericFields as HTMLElement).compareDocumentPosition(numericChecks as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.change(min, { target: { value: '10' } })
    fireEvent.change(max, { target: { value: '2' } })
    expect(screen.getByText('zsetQuery.numericInvalid')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'zsetQuery.rangeAction' }) as HTMLButtonElement).disabled,
    ).toBe(true)

    fireEvent.change(min, { target: { value: '2' } })
    fireEvent.change(max, { target: { value: '5' } })
    const checks = document.querySelectorAll<HTMLInputElement>('.zset-query-check input')
    fireEvent.click(checks[0])
    fireEvent.click(checks[1])
    const submit = screen.getByRole('button', { name: 'zsetQuery.rangeAction' }) as HTMLButtonElement
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    await waitFor(() => expect(rangeMock).toHaveBeenCalled())
    expect(rangeMock.mock.calls[0][2]).toMatchObject({
      min: '2',
      max: '5',
      minInclusive: false,
      maxInclusive: false,
    })
    await waitFor(() => expect(screen.getByText('zsetQuery.rangeSummaryZero')).toBeTruthy())
    expect(screen.getByText('zsetQuery.rangeNoMatch')).toBeTruthy()
  })

  it('范围查询失败时沿用统一字段展示查询条件、失败状态和读取时间', async () => {
    rangeMock.mockResolvedValueOnce({
      ok: true,
      data: {
        status: 'key-missing',
        key: 'phase2:zset',
        total: 0,
        entries: [],
        order: 'desc',
        offset: 0,
        nextOffset: null,
        readAt: 1766276256000,
      },
    })
    renderPanel({ mode: 'range' })
    fireEvent.change(document.querySelector<HTMLInputElement>('.zset-query-numeric-min')!, { target: { value: '2' } })
    fireEvent.change(document.querySelector<HTMLInputElement>('.zset-query-numeric-max')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'zsetQuery.rangeAction' }))
    await waitFor(() => expect(document.querySelector('.zset-query-range-result')).toBeTruthy())
    const card = document.querySelector('.zset-query-range-result')!
    expect(card.querySelector('.zset-query-result-hint')?.textContent).toBe('zsetQuery.requeryHint')
    expect([...card.querySelectorAll('.zset-query-facts dt')].map((el) => el.textContent)).toEqual([
      'zsetQuery.fieldQueryCriteria',
      'zsetQuery.fieldMatchSummary',
      'zsetQuery.fieldReadAt',
    ])
    expect(card.querySelector('.zset-query-facts')?.textContent).toContain('zsetQuery.statusKeyMissing')
    expect(card.querySelector('.zset-query-facts dd.zset-query-read-time')).toBeTruthy()
    expect(card.querySelector('.zset-query-meta')).toBeNull()
  })
})
