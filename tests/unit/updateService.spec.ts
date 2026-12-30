import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { transferPackage, withUpdateTransfer } from '@electron/services/update-transfer'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({
  check: vi.fn(), download: vi.fn(), install: vi.fn(), fallback: vi.fn(),
}))
const events = new EventEmitter()
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '1.2.15' } }))
vi.mock('electron-updater', () => ({
  autoUpdater: Object.assign(events, {
    checkForUpdates: bridge.check, downloadUpdate: bridge.download, quitAndInstall: bridge.install,
    autoDownload: true, autoInstallOnAppQuit: true,
  }),
}))
vi.mock('@electron/services/update-service', () => ({ checkForUpdate: bridge.fallback }))

const available = {
  isUpdateAvailable: true,
  updateInfo: { version: '1.2.16', files: [{ size: 1200 }], releaseNotes: 'new' },
}
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  events.removeAllListeners()
  vi.stubEnv('KEYPER_UPDATE_URL', '')
  vi.stubEnv('REDISDOCTER_UPDATE_URL', '')
  vi.stubEnv('KEYPER_DISABLE_AUTO_CHECK', '')
  bridge.check.mockResolvedValue(available)
  bridge.download.mockImplementation(async () => {
    events.emit('update-downloaded', available.updateInfo)
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('shares automatic and manual checks, never downloads or installs by default', async () => {
  const { runUpdateCheck, lastUpdateCheck } = await import('@electron/services/update-checker')
  const first = runUpdateCheck()
  expect(runUpdateCheck()).toBe(first)
  expect(await first).toMatchObject({ hasUpdate: true, canAutoUpdate: true, packageSize: 1200 })
  expect(lastUpdateCheck()).toBe(await first)
  expect(bridge.check).toHaveBeenCalledTimes(1)
  expect(events).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false })
  expect(bridge.download).not.toHaveBeenCalled()
  expect(bridge.install).not.toHaveBeenCalled()
})

it('blocks unapproved versions and does not add sizes of unrelated packages', async () => {
  const { runUpdateCheck } = await import('@electron/services/update-checker')
  const { downloadAutoUpdate } = await import('@electron/services/auto-update')
  bridge.check.mockResolvedValueOnce({
    isUpdateAvailable: false, updateInfo: { ...available.updateInfo, files: [{ size: 100 }, { size: 200 }] },
  })
  expect(await runUpdateCheck()).toMatchObject({ canAutoUpdate: false, packageSize: null })
  await expect(downloadAutoUpdate('1.2.16')).rejects.toThrow()
  expect(bridge.download).not.toHaveBeenCalled()
})

it('keeps the active target pinned and only installs after a matching explicit request', async () => {
  vi.useFakeTimers()
  const { runUpdateCheck } = await import('@electron/services/update-checker')
  const service = await import('@electron/services/auto-update')
  await runUpdateCheck()
  await expect(service.downloadAutoUpdate('1.2.17')).rejects.toThrow()
  await service.downloadAutoUpdate('1.2.16')
  await service.downloadAutoUpdate('1.2.16')
  expect(bridge.download).toHaveBeenCalledTimes(1)
  await runUpdateCheck()
  expect(bridge.check).toHaveBeenCalledTimes(1)
  expect(service.installAutoUpdate('1.2.17', true).ok).toBe(false)
  expect(service.installAutoUpdate('1.2.16', false).ok).toBe(true)
  expect(service.installAutoUpdate('1.2.16', true).ok).toBe(false)
  await vi.runAllTimersAsync()
  expect(bridge.install).toHaveBeenCalledExactlyOnceWith(true, false)
  events.emit('error', new Error('installer unavailable'))
  expect(service.getUpdateState()).toMatchObject({ phase: 'install-error', message: 'installer unavailable' })
})

it('rejects a mismatched downloaded package and broadcasts a reset on recheck', async () => {
  const service = await import('@electron/services/auto-update')
  const listener = vi.fn()
  service.onUpdateState(listener)
  await service.checkForAutoUpdate()
  bridge.download.mockImplementationOnce(async () => {
    events.emit('download-progress', { total: 0, transferred: 9, percent: Infinity })
    expect(service.getUpdateState().percent).toBeNull()
    events.emit('update-downloaded', { version: '1.2.17' })
  })
  expect((await service.downloadAutoUpdate('1.2.16')).phase).toBe('error')
  expect(service.installAutoUpdate('1.2.16', true).ok).toBe(false)
  await service.checkForAutoUpdate()
  expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'idle' }))
})

it('never silently switches a private update source to GitHub', async () => {
  vi.stubEnv('KEYPER_UPDATE_URL', 'https://updates.example.test')
  Object.assign(events, { setFeedURL: vi.fn() })
  bridge.check.mockRejectedValueOnce(new Error('offline'))
  const { runUpdateCheck } = await import('@electron/services/update-checker')
  await expect(runUpdateCheck()).rejects.toThrow('offline')
  expect(bridge.fallback).not.toHaveBeenCalled()
})

it('backs off after a failed startup check, then schedules daily until disabled', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  bridge.check.mockRejectedValueOnce(new Error('offline'))
  bridge.fallback.mockRejectedValueOnce(new Error('offline'))
  const scheduler = await import('@electron/services/auto-check-service')
  scheduler.scheduleAutoUpdateCheck()
  scheduler.scheduleAutoUpdateCheck()
  await vi.advanceTimersByTimeAsync(3200)
  expect(bridge.check).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect(bridge.check).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(86400_000)
  expect(bridge.check).toHaveBeenCalledTimes(3)
  scheduler.cancelScheduledAutoCheck()
  await vi.advanceTimersByTimeAsync(86400_000)
  expect(bridge.check).toHaveBeenCalledTimes(3)
})

it('allows a retry after a download failure and surfaces a synchronous installer failure', async () => {
  vi.useFakeTimers()
  const service = await import('@electron/services/auto-update')
  await service.checkForAutoUpdate()
  bridge.download.mockRejectedValueOnce(new Error('timeout'))
  await expect(service.downloadAutoUpdate('1.2.16')).rejects.toThrow('timeout')
  expect(service.getUpdateState().phase).toBe('error')
  await service.downloadAutoUpdate('1.2.16')
  bridge.install.mockImplementation(() => { throw new Error('failed to start') })
  service.installAutoUpdate('1.2.16', true)
  await vi.runAllTimersAsync()
  expect(bridge.install).toHaveBeenCalledWith(true, true)
  expect(service.getUpdateState()).toMatchObject({ phase: 'install-error', message: 'failed to start' })
})

const content = '0123456789'
const digest = (text: string) => createHash('sha512').update(text).digest('base64')
const url = new URL('https://example.invalid/setup.exe')
const partial = (text: string, start = 4) =>
  new Response(text, { status: 206, headers: { 'Content-Range': 'bytes ' + start + '-9/10' } })

async function interrupted(prefix: string, check: (
  destination: string, options: Parameters<typeof transferPackage>[2],
) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'keyper-transfer-'))
  try {
    await mkdir(path.join(dir, 'pending'))
    const destination = path.join(dir, 'pending', 'temp-setup.exe')
    const token = Object.assign(new EventEmitter(), { cancelled: false })
    const options = { sha512: digest(content), cancellationToken: token, onProgress: vi.fn() }
    await expect(transferPackage(url, destination, options, 10, async () => new Response(prefix))).rejects.toThrow('Incomplete')
    await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' })
    await check(destination, options)
    expect(token.listenerCount('cancel')).toBe(0)
  } finally {
    await unlink(path.join(dir, 'pending', 'temp-setup.exe')).catch(() => {})
    await rmdir(path.join(dir, 'pending'))
    await rmdir(path.join(dir, 'keyper-transfer'))
    await rmdir(dir)
  }
}

it('reuses only verified installer bytes, reports the offset and restores the executor', async () => {
  await interrupted('0123', async (destination, options) => {
    const original = vi.fn()
    const updater = { httpExecutor: { download: original } }
    await withUpdateTransfer(updater, new Map([[digest(content), 10]]), async (_, init) => {
      expect(init.headers.Range).toBe('bytes=4-')
      return partial('456789')
    }, () => updater.httpExecutor.download(url, destination, options))
    expect(options.onProgress).toHaveBeenCalledWith(expect.objectContaining({ resumedFrom: 4, transferred: 4 }))
    expect(await readFile(destination, 'utf8')).toBe(content)
    expect(updater.httpExecutor.download).toBe(original)
    expect(original).not.toHaveBeenCalled()
  })
})

it.each(['ignored', 'wrong range', '416', 'corrupt'])('restarts safely on %s', async mode => {
  await interrupted(mode === 'corrupt' ? 'xxxx' : '0123', async (destination, options) => {
    const offsets: Array<string | undefined> = []
    await transferPackage(url, destination, options, 10, async (_, { headers }) => {
      offsets.push(headers.Range)
      if (!headers.Range || mode === 'ignored') return new Response(content)
      if (mode === '416') return new Response(null, { status: 416 })
      return partial('456789', mode === 'wrong range' ? 2 : 4)
    })
    expect(offsets).toEqual(mode === 'ignored' ? ['bytes=4-'] : ['bytes=4-', undefined])
    expect(await readFile(destination, 'utf8')).toBe(content)
  })
})

it('does not reuse changed releases and never promotes a mismatched package', async () => {
  await interrupted('0123', async (destination, options) => {
    const changed = { ...options, sha512: digest('abcdefghij') }
    const request = vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      expect(init.headers.Range).toBeUndefined()
      return new Response(content)
    })
    await expect(transferPackage(url, destination, changed, 10, request)).rejects.toMatchObject({ code: 'ERR_CHECKSUM_MISMATCH' })
    await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(request).toHaveBeenCalledTimes(1)
  })
})
