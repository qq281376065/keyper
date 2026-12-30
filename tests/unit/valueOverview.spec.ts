import { createElement } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  filterOverview, memoryReading, overviewHitRate, useOverviewFields, useOverviewSummary, type OverviewGroup,
} from '@/components/overviewParts'
import * as clipboard from '@/utils/clipboard'

vi.hoisted(() => vi.stubGlobal('__APP_VERSION__', 'test'))
vi.mock('@/store/useRedis', () => ({ useRedis: () => ({ notify: vi.fn() }) }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const raw = ' <b>7.2.1</b> '
const groups: OverviewGroup[] = [
  { section: 'server', label: 'Server', icon: 'server', entries: [
    { key: 'redis_version', label: '版本', value: raw },
  ] },
  { section: 'memory', label: 'Memory', icon: 'memory', entries: [
    { key: 'used_memory', label: '已用内存', value: '123' },
    { key: 'used_memory_peak', label: '峰值', value: '456' },
  ] },
]

function Fields({ id }: { id: string }) {
  return useOverviewFields(groups, id, true)
}

it('distinguishes an idle instance from an instance with only cache misses', () => {
  expect(overviewHitRate('0', '0')).toBeUndefined()
  expect(overviewHitRate('0', '1')).toBe(0)
  expect(overviewHitRate('3', '1')).toBe(75)
  expect(overviewHitRate('1', undefined)).toBeUndefined()
  expect(overviewHitRate('invalid', '1')).toBeUndefined()
})

it('handles Redis INFO and Memcached units without synthesizing missing samples', () => {
  expect(memoryReading('184.62M')).toEqual({ value: '184.62', unit: 'MB', bytes: 184.62 * 1024 ** 2 })
  expect(memoryReading('1.5 GiB').bytes).toBe(1.5 * 1024 ** 3)
  expect(memoryReading('0 B').bytes).toBe(0)
  expect(memoryReading().bytes).toBeUndefined()
  expect(memoryReading('n/a').bytes).toBeUndefined()
})

it('searches labels, raw names and values across groups, with case-sensitive exact names', () => {
  expect(filterOverview(groups, ' USED_memory ', false)[0].entries).toHaveLength(2)
  expect(filterOverview(groups, '峰值', false)[0].entries[0].key).toBe('used_memory_peak')
  expect(filterOverview(groups, '7.2', false)[0].section).toBe('server')
  expect(filterOverview(groups, 'used_memory', true)[0].entries).toHaveLength(1)
  expect(filterOverview(groups, 'USED_MEMORY', true)).toEqual([])
  expect(filterOverview(groups, '123', true)).toEqual([])
})

it('restores the selected group after clearing search and resets filters on a new connection', () => {
  const { container, rerender } = render(createElement(Fields, { id: 'one' }))
  fireEvent.click(container.querySelectorAll('.ov-info-tab')[1])
  const input = screen.getByRole('textbox') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'redis_version' } })
  expect(screen.getByText('redis_version')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.getByText('used_memory')).toBeTruthy()
  expect(screen.queryByText('redis_version')).toBeNull()
  fireEvent.click(container.querySelector('.vh-exact')!)
  fireEvent.change(input, { target: { value: 'used' } })
  expect(container.querySelector('.vh-empty')).toBeTruthy()
  rerender(createElement(Fields, { id: 'two' }))
  expect(input.value).toBe('')
  expect(container.querySelector('.vh-exact')?.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByText('redis_version')).toBeTruthy()
})

it('copies unmodified text and collapses individual sections in the all view', async () => {
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  const { container } = render(createElement(Fields, { id: 'one' }))
  expect(container.querySelector('td b')).toBeNull()
  await act(async () => { fireEvent.click(container.querySelector('.vh-copy')!) })
  expect(copy).toHaveBeenCalledWith(raw)
  fireEvent.click(container.querySelector('.vh-all')!)
  expect(container.querySelectorAll('.ov-field')).toHaveLength(3)
  fireEvent.click(container.querySelector('.vh-group-title')!)
  expect(container.querySelectorAll('.ov-field')).toHaveLength(2)
  expect(screen.queryByText('redis_version')).toBeNull()
})

it('leaves slash to the log drawer and other input fields', () => {
  const { container } = render(createElement(Fields, { id: 'one' }))
  const input = screen.getByRole('textbox')
  vi.spyOn(input, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
  const other = container.appendChild(document.createElement('input'))
  other.focus()
  fireEvent.keyDown(other, { key: '/' })
  expect(document.activeElement).toBe(other)
  other.className = 's-log-panel'
  fireEvent.keyDown(document.body, { key: '/' })
  expect(document.activeElement).toBe(other)
  other.remove()
  fireEvent.keyDown(document.body, { key: '/' })
  expect(document.activeElement).toBe(input)
})

it('keeps the full address for copying and the selected Redis DB next to the protected connection', async () => {
  const host = 'redis-production-node-001.internal.example.test'
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  const refresh = vi.fn(async () => {})
  const { result } = renderHook(() => useOverviewSummary({
    id: 'one', status: 'connected', engine: 'redis', name: 'primary', db: 0, host, port: 6379,
    environment: 'production', readOnlyProtected: true, latency: 0, sshEnabled: true, sshHost: 'gateway',
  }))
  const view = render(result.current.header(false, refresh, '2h', 12))
  const find = (selector: string) => view.container.querySelector(selector)
  expect(find('.vh-name-row .conn-env-lock')).toBeTruthy()
  expect(find('.vh-name-row .vh-db')?.textContent).toBe('db12')
  expect(find('.vh-address')?.textContent).toBe(host + ':6379')
  expect(find('.ov-ssh')?.textContent).toContain('gateway')
  expect(find('.vh-latency')?.textContent).toBe('0 ms')
  await act(async () => { fireEvent.click(find('.vh-copy')!) })
  expect(copy).toHaveBeenCalledWith(host + ':6379')
  fireEvent.click(find('.ov-refresh')!)
  act(() => result.current.recordRefresh())
  view.rerender(result.current.header(true, refresh, '2h', 12))
  expect(find('.vh-timing time')).toBeTruthy()
  expect(find('.ov-refresh')?.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(find('.ov-refresh')!)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('omits DB and unavailable telemetry for disconnected Memcached instances', () => {
  const { result } = renderHook(() => useOverviewSummary({
    id: 'two', status: 'disconnected', engine: 'memcached', name: 'cache', host: 'localhost', port: 11211, latency: 42,
  }))
  const { container } = render(result.current.header(false, vi.fn(), '1h', 4))
  expect(container.querySelector('.vh-engine')?.textContent).toBe('Memcached')
  expect(container.querySelector('.vh-status.disconnected')).toBeTruthy()
  expect(container.querySelector('.vh-db, .vh-uptime, .vh-latency')).toBeNull()
  expect(container.querySelector<HTMLButtonElement>('.ov-refresh')?.disabled).toBe(true)
})

it('only plots valid samples, bounds history and clears it between instances', () => {
  const { result, rerender } = renderHook((id: string) => useOverviewSummary({
    id, status: 'connected', engine: 'redis', name: id, db: 0, host: 'localhost', port: 6379,
  }), { initialProps: 'one' })
  const cards = () => result.current.cards([{ icon: 'memory', label: 'Memory', value: '0', rows: [] }])
  const view = render(cards())
  expect(view.container.querySelector('.vh-wave')).toBeNull()
  act(() => {
    result.current.recordRefresh(0)
    result.current.recordMemory(NaN)
    result.current.recordMemory(-1)
  })
  view.rerender(cards())
  expect(view.container.querySelector('.vh-wave circle')).toBeTruthy()
  expect(view.container.querySelector('.vh-plot')).toBeNull()
  act(() => {
    for (let i = 0; i < 35; i++) result.current.recordMemory(i)
  })
  view.rerender(cards())
  expect(view.container.querySelector('.vh-plot')?.getAttribute('d')?.match(/C/g)).toHaveLength(28)
  rerender('two')
  view.rerender(cards())
  expect(view.container.querySelector('.vh-wave')).toBeNull()
})
