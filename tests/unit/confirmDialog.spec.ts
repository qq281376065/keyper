import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { onActivity } from '@/utils/log'
import { fmtLocal } from '@/utils/timestamp'
import * as clipboard from '@/utils/clipboard'
import { DialogShell } from '@/components/DialogShell'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { settings } from '@/services/settings'
import { globalActions, globalState, type ConfirmRequest } from '@/store/global'
import { t } from '@/i18n'

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', 'test')
})

function open(scene: ConfirmRequest['scene'], options: Partial<ConfirmRequest> = {}, execute?: () => Promise<void>) {
  let result!: Promise<boolean>
  act(() => {
    result = globalActions.askConfirm({ scene, title: 'Keyper', message: 'Redis', force: true, ...options }, execute)
  })
  return result
}

const initialSettings = {
  confirmDelete: settings.confirmDelete,
  confirmDangerousCommands: settings.confirmDangerousCommands,
}

afterEach(async () => {
  cleanup()
  while (globalState.confirm && !globalState.confirm.executing) {
    await globalActions.resolveConfirm(false, globalState.confirm.requestId)
  }
  globalActions.clearToast()
  globalState.connections = []
  vi.restoreAllMocks()
  Object.assign(settings, initialSettings)
})

it.each(['delete', 'field', 'favorites', 'command', 'exit', 'export'] as const)(
  '按场景显示插画，关闭 %s 不执行操作',
  async (scene) => {
    render(createElement(ConfirmDialog))
    const result = open(scene)
    const dialog = screen.getByRole('dialog')
    expect(dialog.classList.contains('scene-' + scene)).toBe(true)
    expect(dialog.querySelector('.side-art .emblem .spark')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('common.close') }))
    await expect(result).resolves.toBe(false)
  },
)

it('截断预览、重复标签、键类型与风险提示同时可见', async () => {
  render(createElement(ConfirmDialog))
  const result = open('field', {
    details: [
      { label: 'DB', value: 'db0' },
      { label: 'DB', value: 'db1' },
      { label: 'Type', value: 'hash', keyType: true },
    ],
    preview: { label: 'Value', text: '<b>123…</b>', truncated: true },
    warning: 'Risk',
  })
  expect(screen.getAllByText('DB')).toHaveLength(2)
  expect(screen.getByText('hash').classList.contains('type-hash')).toBe(true)
  expect(screen.getByText('<b>123…</b>').tagName).toBe('PRE')
  expect(screen.getByText(t('common.truncated'))).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('Risk')
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  await expect(result).resolves.toBe(false)
})

it('短语不匹配时 Enter 无效，取消后重开清空，完整匹配才提交', async () => {
  render(createElement(ConfirmDialog))
  const request = { requirePhrase: 'FLUSHDB' }
  const first = open('command', request)
  const input = screen.getByRole('textbox')
  const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: t('common.ok') })
  expect(submit().disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'FLU' } })
  expect(screen.getByText('3 / 7')).toBeTruthy()
  fireEvent.change(input, { target: { value: 'flushdb' } })
  expect(screen.getByText(t('confirm.mismatch'))).toBeTruthy()
  fireEvent.keyUp(input, { key: 'Enter' })
  expect(submit().disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'FLUSHDB' } })
  expect(submit().disabled).toBe(false)
  fireEvent.keyDown(input, { key: 'Escape' })
  await expect(first).resolves.toBe(false)

  const second = open('command', request)
  const next = screen.getByRole<HTMLInputElement>('textbox')
  expect(next.value).toBe('')
  expect(submit().disabled).toBe(true)
  fireEvent.change(next, { target: { value: ' FLUSHDB ' } })
  expect(submit().disabled).toBe(false)
  fireEvent.keyUp(next, { key: 'Enter', isComposing: true })
  expect(screen.queryByRole('dialog')).not.toBeNull()
  fireEvent.keyUp(next, { key: 'Enter' })
  await expect(second).resolves.toBe(true)
})

it.each(['FLUSHDB', 'FLUSHALL', 'SHUTDOWN', 'SCRIPT FLUSH', 'TRIM'])(
  '关闭删键确认后，%s 仍需完整输入短语',
  async (requirePhrase) => {
    settings.confirmDelete = false
    settings.confirmDangerousCommands = true
    render(createElement(ConfirmDialog))
    const result = open('command', { force: false, requirePhrase })
    const input = screen.getByRole('textbox')
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: t('common.ok') })
    expect(submit.disabled).toBe(true)
    fireEvent.change(input, { target: { value: requirePhrase } })
    fireEvent.click(submit)
    await expect(result).resolves.toBe(true)
  },
)

it('关闭删键确认只放行普通删除，强制确认仍需用户选择', async () => {
  settings.confirmDelete = false
  render(createElement(ConfirmDialog))
  const first = open('favorites')
  const normal = open('delete', { force: false, danger: true })
  await expect(normal).resolves.toBe(true)
  expect(screen.getByRole('dialog').classList.contains('scene-favorites')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  await expect(first).resolves.toBe(false)
})

it('重叠请求按先后顺序独立完成，重复短语不复用，取消也会推进队列', async () => {
  settings.confirmDelete = true
  render(createElement(ConfirmDialog))
  const first = open('delete', { title: 'A', force: false })
  const second = open('command', { title: 'B', requirePhrase: 'TRIM' })
  const third = open('command', { title: 'C', requirePhrase: 'TRIM' })
  const last = open('exit', { title: 'D' })
  const expectCurrent = (title: string) => {
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: title })).toBeTruthy()
  }
  expectCurrent('A')
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  expectCurrent('B')
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'TRIM' } })
  fireEvent.keyUp(input, { key: 'Enter' })
  expectCurrent('C')
  const next = screen.getByRole<HTMLInputElement>('textbox')
  expect(next.value).toBe('')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: t('common.ok') }).disabled).toBe(true)
  fireEvent.keyDown(next, { key: 'Escape' })
  expectCurrent('D')
  fireEvent.click(screen.getByRole('button', { name: t('common.ok') }))
  await expect(Promise.all([first, second, third, last])).resolves.toEqual([false, true, false, true])
  expect(globalState.confirm).toBeNull()
})

it('队首拒绝错误短语，上一条请求的延迟结果不影响新请求', async () => {
  const first = open('command', { requirePhrase: 'TRIM' })
  const firstId = globalState.confirm!.requestId
  const second = open('exit')

  globalActions.resolveConfirm(true, firstId)
  globalActions.resolveConfirm(true, firstId, 'trim')
  expect(globalState.confirm?.requestId).toBe(firstId)
  globalActions.resolveConfirm(true, firstId, 'TRIM')
  await expect(first).resolves.toBe(true)

  const secondId = globalState.confirm!.requestId
  expect(secondId).not.toBe(firstId)
  globalActions.resolveConfirm(true, firstId, 'TRIM')
  globalActions.resolveConfirm(false, firstId)
  expect(globalState.confirm?.requestId).toBe(secondId)
  globalActions.resolveConfirm(false, secondId)
  await expect(second).resolves.toBe(false)
  expect(globalState.confirm).toBeNull()
})

it('关闭普通删除确认后，脚本、消费组等未选择跟随开关的请求仍需确认', async () => {
  settings.confirmDelete = false
  render(createElement(ConfirmDialog))
  const result = open('delete', { title: 'Lua', force: undefined })
  fireEvent.click(await screen.findByRole('button', { name: t('common.cancel') }))
  await expect(result).resolves.toBe(false)
})

it('排队时锁定连接展示信息，使用请求库号且不携带密码，Memcached 不显示库号', async () => {
  globalState.connections = [
    { id: 'r', name: 'Stage', engine: 'redis', db: 0, host: 'localhost', port: 6379,
      status: 'connected', environment: 'staging', password: 'fixture' },
    { id: 'm', name: 'Cache', engine: 'memcached', host: 'localhost', port: 11211, status: 'connected' },
  ]
  render(createElement(ConfirmDialog))
  const first = open('exit')
  const second = open('delete', { target: { connectionId: 'r', db: 7 } })
  const third = open('delete', { target: { connectionId: 'm', db: 0 } })
  act(() => { globalState.connections[0]!.name = 'Changed' })
  const cancel = () => fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  cancel()
  expect(screen.getByText('Stage')).toBeTruthy()
  expect(screen.getByText('db7')).toBeTruthy()
  expect(screen.getByText(t('connectionEnv.staging'))).toBeTruthy()
  expect(globalState.confirm?.connection).not.toHaveProperty('password')
  cancel()
  expect(screen.getByText('Memcached')).toBeTruthy()
  expect(screen.queryByText('db0')).toBeNull()
  cancel()
  await expect(Promise.all([first, second, third])).resolves.toEqual([false, false, false])
})

it('长成员可展开并复制未截断原文，风险提示与按钮同处固定页脚', async () => {
  const member = '  ' + 'x'.repeat(117) + '🐈' + '\nend  '
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  render(createElement(ConfirmDialog))
  const result = open('delete', {
    details: [{ label: 'Member', value: member, member, mono: true }],
    warning: 'Last member',
  })
  const dialog = screen.getByRole('dialog')
  const preview = dialog.querySelector('.confirm-member .preview-text')!
  expect(preview.textContent).toBe(member.slice(0, 119) + '…')
  expect(screen.getByText('Last member').closest('.dlg-foot')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('confirm.copyFull') }))
  expect(copy).toHaveBeenCalledWith(member)
  expect(await screen.findByText(t('toolbox.copied'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('confirm.expand') }))
  expect(preview.textContent).toBe(member)
  fireEvent.click(screen.getByRole('button', { name: t('connectionSidebar.collapse') }))
  expect(preview.textContent).not.toContain('end')
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  await expect(result).resolves.toBe(false)
})

it('批量清单显示剩余项数，展开不丢失重名项目，关闭后恢复折叠', () => {
  const items = Array.from({ length: 40 }, (_, index) => index < 2 ? 'same' : 'key-' + index)
  render(createElement(ConfirmDialog))
  const show = () => open('delete', { preview: { label: 'Keys', items } })
  void show()
  expect(screen.getAllByRole('listitem')).toHaveLength(6)
  fireEvent.click(screen.getByRole('button', { name: t('confirm.remaining', { count: 34 }) }))
  expect(screen.getAllByRole('listitem')).toHaveLength(40)
  expect(screen.getAllByText('same')).toHaveLength(2)
  expect(screen.getByText('key-39')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  void show()
  expect(screen.getAllByRole('listitem')).toHaveLength(6)
})

it('嵌套确认框只关联自己的无障碍描述', () => {
  render(createElement(DialogShell, {
    title: 'Parent', description: 'Parent description', icon: 'key',
    onClose: vi.fn(), children: null, footer: null,
  }, createElement(ConfirmDialog)))
  void open('delete', { description: 'Child description' })
  const descriptions = [...document.querySelectorAll('[role="dialog"]')].map((dialog) => {
    const id = dialog.getAttribute('aria-describedby')!
    return document.getElementById(id)?.textContent
  })
  expect(descriptions).toEqual(['Parent description', 'Child description'])
})

it('生产环境显示范围，执行期间锁住队首，连按和取消不重复提交，完成后只发连接级日志通知', async () => {
  globalState.connections = [
    { id: 'r', name: 'Primary', engine: 'redis', db: 0, host: 'localhost', port: 6379,
      status: 'connected', environment: 'production' },
  ]
  const listener = vi.fn()
  const stop = onActivity(listener)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const execute = vi.fn(() => gate)
  render(createElement(ConfirmDialog))
  const first = open('command', {
    target: { connectionId: 'r', db: 3 }, scope: 'db3 only', requirePhrase: 'TRIM',
    details: [{ label: 'Key', value: 'private:data' }],
  }, execute)
  const id = globalState.confirm!.requestId
  const next = open('exit', { title: 'Next' })
  try {
    expect(screen.getByText(t('confirm.production'))).toBeTruthy()
    expect(screen.getByText('db3 only')).toBeTruthy()
    const input = screen.getByRole<HTMLInputElement>('textbox')
    fireEvent.change(input, { target: { value: 'TXI' } })
    expect(document.querySelectorAll('.phrase-hint .correct')).toHaveLength(2)
    expect(document.querySelector('.phrase-hint .wrong')?.textContent).toBe('R')
    fireEvent.change(input, { target: { value: 'TRIM' } })
    fireEvent.keyUp(input, { key: 'Enter' })
    await globalActions.resolveConfirm(true, id, 'TRIM')
    await globalActions.resolveConfirm(false, id)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(input.disabled).toBe(true)
    expect(input.value).toBe('TRIM')
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true')
    for (const name of [t('common.close'), t('common.cancel'), t('confirm.executing')]) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
    }
    expect(listener).not.toHaveBeenCalled()
  } finally {
    await act(async () => { release(); await first })
    stop()
  }
  expect(listener.mock.calls).toEqual([[{ connection: 'Primary', engine: 'redis' }]])
  expect(screen.getByRole('dialog', { name: 'Next' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  await expect(next).resolves.toBe(false)
})

it.each([[true, true], [true, false], [false, true], [false, false]])(
  '普通删除只取决于删键开关，关闭时仍执行一次，删键 %s，命令 %s',
  async (confirmDelete, confirmDangerousCommands) => {
    Object.assign(settings, { confirmDelete, confirmDangerousCommands })
    const execute = vi.fn(async () => {})
    render(createElement(ConfirmDialog))
    const result = open('delete', { force: false }, execute)
    if (confirmDelete) {
      expect(execute).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
    }
    await expect(result).resolves.toBe(!confirmDelete)
    expect(execute).toHaveBeenCalledTimes(confirmDelete ? 0 : 1)
  },
)

it('执行异常提示失败并解锁后续请求', async () => {
  render(createElement(ConfirmDialog))
  const result = open('delete', {}, async () => { throw new Error('test failure') })
  open('exit', { title: 'After' })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('common.ok') }))
    await result
  })
  expect(globalState.toast?.kind).toBe('err')
  expect(screen.getByRole('dialog', { name: 'After' })).toBeTruthy()
})

it('JSON 切换原文不舍入大整数，复制值保留原始空白，键名不做数据解析', async () => {
  const raw = '  {"id":900719925474099312345,"x":"<b>"}  '
  const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true)
  render(createElement(ConfirmDialog))
  open('delete', { details: [
    { label: 'Key', value: raw, copyable: true },
    { label: 'Member', value: raw, member: raw },
  ] })
  const values = document.querySelectorAll('.confirm-member .preview-text')
  expect(values[0].textContent).toBe(raw)
  expect(values[1].textContent).toContain('\n  "id": 900719925474099312345')
  expect(values[1].querySelector('b')).toBeNull()
  const buttons = screen.getAllByRole('button', { name: t('confirm.copyFull') })
  for (const button of buttons) await act(async () => { fireEvent.click(button) })
  expect(copy.mock.calls).toEqual([[raw], [raw]])
  fireEvent.click(screen.getByRole('button', { name: t('valueFormats.raw') }))
  expect(values[1].textContent).toBe(raw)
  fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
  expect(values[1].textContent).toContain('\n  "id": 900719925474099312345')
})

it('仅时间值显示本地时间，键名和编号字段不转换，TTL 与数量变化独立展示', () => {
  const stamp = '1797436800123'
  render(createElement(ConfirmDialog))
  open('field', { details: [
    { label: 'key', value: stamp, copyable: true },
    { label: 'score', value: stamp, timestamp: true },
    { label: 'count', value: '27 → 26', change: [27, 26] },
    { label: 'TTL', value: '183600s', ttlSeconds: 183600 },
    { label: 'TTL2', value: '-1', ttlSeconds: -1 },
  ], preview: { label: 'Value', hashField: 'userId', text: stamp } })
  expect(document.querySelectorAll('.confirm-local-time')).toHaveLength(1)
  expect(document.querySelector('.confirm-local-time')?.textContent).toContain(fmtLocal(Number(stamp)) + '.123')
  expect(document.querySelector('.count-change b')?.textContent).toBe('26')
  expect(document.querySelectorAll('dd')[3].textContent).toMatch(/2\D+3/)
  expect(screen.getByText(t('common.noExpiration'))).toBeTruthy()
})

it('大值、截断值、异常 JSON 跳过格式化，正常时间字段显示本地时间', () => {
  render(createElement(ConfirmDialog))
  for (const preview of [
    { label: 'large', text: '["' + 'a'.repeat(70000) + '"]' },
    { label: 'truncated', text: '{"x":1}', truncated: true },
    { label: 'invalid', text: '{bad}' },
    { label: 'deep', text: '['.repeat(500) + ']'.repeat(500) },
  ]) {
    open('field', { preview })
    expect(document.querySelector('.format-toggle')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  }
  open('field', { preview: { label: 'Value', hashField: 'endTime', text: '1797436800' } })
  expect(document.querySelector('.confirm-local-time')?.textContent).toContain(fmtLocal(1797436800000))
})

it('批量目标中仅有生产连接时才显示相应的数量提醒', () => {
  render(createElement(ConfirmDialog))
  open('export', { productionCount: 0 })
  expect(document.querySelector('.production-note')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }))
  open('delete', { productionCount: 2 })
  expect(screen.getByText(t('confirm.productionCount', { count: 2 }))).toBeTruthy()
})

it('同名连接的确认保留实际目标库、环境与 IPv6 端点，不展示凭据', async () => {
  globalState.connections = [
    { id: 'a', engine: 'redis', name: 'cache', host: '::1', port: 6379, db: 0, status: 'connected',
      environment: 'production', password: 'hidden-credential' },
    { id: 'b', engine: 'memcached', name: 'cache', host: 'other', port: 11211, status: 'connected' },
  ]
  render(createElement(ConfirmDialog))
  const result = open('field', { target: { connectionId: 'a', db: 4 } })
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain('[::1]:6379')
  expect(dialog.textContent).toContain('db4')
  expect(dialog.textContent).not.toContain('hidden-credential')
  expect(dialog.querySelector('.is-production')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('common.close') }))
  await expect(result).resolves.toBe(false)
})
