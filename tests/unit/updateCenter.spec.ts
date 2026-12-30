import { globalActions } from '@/store/global'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hasUpdateBlocker, nextReminder, operationError, useUpdateCenter } from '@/hooks/useUpdateCenter'
import type { UpdateCheckResult, UpdateDownloadState } from '@shared/types'

const service = vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '1.2.15')
  return {
    state: vi.fn(), autoResult: vi.fn(), onStateChange: vi.fn(), onAutoChecked: vi.fn(),
    check: vi.fn(), download: vi.fn(), install: vi.fn(), openPage: vi.fn(),
  }
})
vi.mock('@/api', () => ({ api: { update: service }, isElectron: true }))
vi.mock('@/store/global', () => ({
  globalState: { tabs: [] }, globalActions: { notify: vi.fn() }, getSession: vi.fn(),
}))

const release: UpdateCheckResult = {
  currentVersion: '1.2.15', latestVersion: '1.2.16', checkedAt: new Date().toISOString(),
  hasUpdate: true, canAutoUpdate: true, packageSize: null, notes: null, pageUrl: '', notice: null,
}
const idle: UpdateDownloadState = {
  phase: 'idle', transferred: 0, total: null, version: null, message: null, bytesPerSecond: null, percent: null,
}
const downloaded = { ...idle, version: '1.2.16', phase: 'downloaded' } as const
let push: (task: UpdateDownloadState) => void

beforeEach(() => {
  vi.resetAllMocks()
  service.onStateChange.mockImplementation((listener) => { push = listener; return vi.fn() })
  service.onAutoChecked.mockReturnValue(vi.fn())
  service.state.mockResolvedValue({ ok: true, data: idle })
  service.check.mockResolvedValue({ ok: true, data: release })
  service.autoResult.mockResolvedValue({ ok: true, data: release })
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
})

it('ignores late snapshots and restores the same task after changing tabs', async () => {
  let resolve!: (value: unknown) => void
  service.state.mockReturnValue(new Promise((r) => { resolve = r }))
  const { result, rerender } = renderHook((id: string) => useUpdateCenter(id), { initialProps: 'home' })
  await act(async () => {
    push({ ...downloaded, phase: 'downloading', percent: 40 })
    resolve({ ok: true, data: idle })
  })
  expect(result.current.task?.percent).toBe(40)
  const button = document.createElement('button')
  act(() => result.current.toggle(button))
  rerender('redis')
  expect(result.current.anchor).toBeNull()
  act(() => result.current.toggle(button))
  expect(service.check).not.toHaveBeenCalled()
  expect(result.current.task?.percent).toBe(40)
  expect(service.onStateChange).toHaveBeenCalledOnce()
})

it('persists skips by version while manual checks still work', async () => {
  const { result, unmount } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.badge).toBe(true))
  act(() => result.current.reminder(0))
  expect(result.current.badge).toBe(false)
  unmount()
  const next = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(next.result.current.muted).toBe(true))
  service.check.mockResolvedValueOnce({ ok: true, data: { ...release, latestVersion: '1.2.17' } })
  await act(async () => next.result.current.toggle(document.createElement('button')))
  expect(next.result.current.badge).toBe(true)
})

it('does not schedule a restart when the reminder expires', async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useUpdateCenter(null))
  await act(async () => push(downloaded))
  act(() => result.current.reminder(nextReminder(0)))
  expect(result.current.muted).toBe(true)
  await act(async () => vi.advanceTimersByTimeAsync(30 * 60_000))
  expect(result.current.muted).toBe(false)
  expect(result.current.queued).toBe(false)
  expect(service.install).not.toHaveBeenCalled()
})

it('checks hidden edits, requires explicit exit installation and handles inner IPC failures', async () => {
  const { result } = renderHook(() => useUpdateCenter(null))
  await act(async () => push(downloaded))
  expect(result.current.queued).toBe(false)
  act(() => result.current.setOnExit('1.2.16'))
  expect(result.current.queued).toBe(true)
  const el = document.body.appendChild(document.createElement('div'))
  el.style.display = 'none'
  el.dataset.updateEdit = 'true'
  expect(hasUpdateBlocker()).toBe(true)
  await act(async () => result.current.install(false))
  expect(service.install).not.toHaveBeenCalled()
  el.remove()
  service.install.mockResolvedValue({ ok: true, data: { ok: false, message: 'missing file' } })
  await act(async () => result.current.install(false))
  expect(service.install).toHaveBeenCalledWith('1.2.16', false)
  expect(result.current.error).toBe('missing file')
  expect(localStorage.getItem('keyper.update.attempt')).toBeNull()
  expect(operationError({ ok: false, error: 'offline' })).toBe('offline')
})

it.each([['1.2.15', 'done'], ['1.2.16', 'install-error']])('verifies the attempted version %s on next start', async (version, stage) => {
  localStorage.setItem('keyper.update.attempt', JSON.stringify({ version }))
  const { result } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.stage).toBe(stage))
  expect(localStorage.getItem('keyper.update.attempt')).toBeNull()
})

it('keeps missing metadata and manual releases separate from a verified latest version', async () => {
  const { result } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.stage).toBe('available'))
  for (const [patch, stage] of [
    [{ hasUpdate: false, notice: 'no tags' }, 'unknown'],
    [{ hasUpdate: false, notice: null }, 'latest'],
    [{ hasUpdate: true, canAutoUpdate: false }, 'manual'],
  ] as const) {
    service.check.mockResolvedValueOnce({ ok: true, data: { ...release, ...patch } })
    await act(async () => result.current.check())
    expect(result.current.stage).toBe(stage)
  }
  await act(async () => result.current.download())
  expect(service.download).not.toHaveBeenCalled()
})

it('retains the failed installation target until the result is acknowledged', async () => {
  localStorage.setItem('keyper.update.attempt', JSON.stringify({ version: '1.2.16' }))
  service.autoResult.mockResolvedValue({ ok: true, data: { ...release, latestVersion: '1.2.17' } })
  const { result } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.stage).toBe('install-error'))
  expect(result.current.target).toBe('1.2.16')
  act(() => result.current.close())
  expect(result.current.stage).toBe('available')
  expect(result.current.target).toBe('1.2.17')
})

it('recovers an interrupted download on restart only after rechecking the same version', async () => {
  const first = renderHook(() => useUpdateCenter(null))
  await act(async () => push({ ...downloaded, phase: 'downloading', percent: 53 }))
  expect(localStorage.getItem('keyper.update.download')).toBe(JSON.stringify('1.2.16'))
  first.unmount()
  service.autoResult.mockResolvedValue({ ok: true, data: null })
  const { result } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.interrupted).toBe('1.2.16'))
  expect(result.current.stage).toBe('error')
  expect(service.download).not.toHaveBeenCalled()
  service.download.mockResolvedValue({ ok: true, data: downloaded })
  await act(async () => result.current.download())
  expect(service.check).toHaveBeenCalledOnce()
  expect(service.download).toHaveBeenCalledWith('1.2.16')
  expect(result.current.stage).toBe('downloaded')
  expect(localStorage.getItem('keyper.update.download')).toBeNull()
  expect(service.install).not.toHaveBeenCalled()
})

it('never silently switches release on retry, even without a main-process idle event', async () => {
  const { result } = renderHook(() => useUpdateCenter(null))
  await act(async () => push({ ...downloaded, phase: 'error', message: 'offline' }))
  service.check.mockResolvedValueOnce({ ok: true, data: { ...release, latestVersion: '1.2.17' } })
  await act(async () => result.current.download())
  expect(service.download).not.toHaveBeenCalled()
  expect(result.current.target).toBe('1.2.17')
  expect(result.current.stage).toBe('available')
  expect(localStorage.getItem('keyper.update.download')).toBeNull()
})

it('ignores malformed storage and already installed downloads', async () => {
  localStorage.setItem('keyper.update.download', JSON.stringify('1.2.15'))
  localStorage.setItem('keyper.update.reminder', JSON.stringify({ version: '1.2.16', until: '0' }))
  const { result } = renderHook(() => useUpdateCenter(null))
  await waitFor(() => expect(result.current.stage).toBe('available'))
  expect(result.current.muted).toBe(false)
  expect(result.current.interrupted).toBeNull()
  expect(localStorage.getItem('keyper.update.download')).toBeNull()
})

it('notifies once when waking with a past reminder before the first check', async () => {
  vi.useFakeTimers()
  localStorage.setItem('keyper.update.reminder', JSON.stringify({ version: '1.2.16', until: Date.now() - 1 }))
  service.autoResult.mockResolvedValue({ ok: true, data: null })
  const { result } = renderHook(() => useUpdateCenter(null))
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  act(() => window.dispatchEvent(new Event('focus')))
  expect(result.current.muted).toBe(false)
  expect(globalActions.notify).toHaveBeenCalledOnce()
  expect(localStorage.getItem('keyper.update.reminder')).toBeNull()
  expect(service.install).not.toHaveBeenCalled()
})
