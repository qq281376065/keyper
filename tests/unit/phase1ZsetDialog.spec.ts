// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StreamAddEntryDialog } from '@/components/StreamAddEntryDialog'
import { EditListElementDialog } from '@/components/EditListElementDialog'
import { EditZsetMemberDialog } from '@/components/EditZsetMemberDialog'

vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('第一阶段 R01 · ZSet 成员编辑弹窗', () => {
  it('新增模式允许空成员提交，score 原样传回不做数值舍入', () => {
    const onConfirm = vi.fn()
    render(
      createElement(EditZsetMemberDialog, {
        mode: 'add',
        keyName: 'phase1:key',
        total: 3,
        onConfirm,
        onCancel: () => {},
      }),
    )
    const score = document.querySelector<HTMLInputElement>('#ezm-score')!
    fireEvent.change(score, { target: { value: '7.123456789012345' } })
    const save = screen.getByRole('button', { name: /add|添加/i }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onConfirm).toHaveBeenCalledWith('', '7.123456789012345')
  })

  it('编辑模式保留成员首尾空白与引号，只改了 score 也能提交', () => {
    const onConfirm = vi.fn()
    render(
      createElement(EditZsetMemberDialog, {
        mode: 'edit',
        keyName: 'phase1:key',
        total: 3,
        initialMember: ' team "x"\n2 ',
        initialScore: '1.2345678901234567',
        onConfirm,
        onCancel: () => {},
      }),
    )
    const member = document.querySelector<HTMLInputElement>('#ezm-member')!
    const score = document.querySelector<HTMLInputElement>('#ezm-score')!
    expect(member.value).toBe(' team "x"\n2 ')
    expect(score.value).toBe('1.2345678901234567')

    fireEvent.change(score, { target: { value: '8.123456789012345' } })
    fireEvent.click(screen.getByRole('button', { name: /save|保存/i }))
    expect(onConfirm).toHaveBeenCalledWith(' team "x"\n2 ', '8.123456789012345')

    fireEvent.change(member, { target: { value: ' renamed "m"\n3 ' } })
    fireEvent.change(score, { target: { value: '9.123456789012345' } })
    fireEvent.click(screen.getByRole('button', { name: /save|保存/i }))
    expect(onConfirm).toHaveBeenLastCalledWith(' renamed "m"\n3 ', '9.123456789012345')
  })
})
it.each(['stream', 'list'])('%s 提交中阻止重复点击、快捷键、改写及关闭，结束后可继续编辑', async type => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let finish!: () => void
  const onConfirm = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
  const onCancel = vi.fn()
  const common = { keyName: 'pending', total: 1, onConfirm, onCancel }
  render(type === 'stream'
    ? createElement(StreamAddEntryDialog, common)
    : createElement(EditListElementDialog, { ...common, mode: 'insert', index: 0 }))
  const field = document.querySelector<HTMLInputElement>(type === 'stream' ? '#sae-field-0' : 'textarea')!
  fireEvent.change(field, { target: { value: 'original' } })
  const button = document.querySelector<HTMLButtonElement>('.foot-primary')!
  fireEvent.click(button)
  fireEvent.click(button)
  fireEvent.keyDown(document.querySelector('textarea')!, { key: 'Enter', ctrlKey: true })
  fireEvent.click(document.querySelector('.foot-quiet')!)
  expect(field.readOnly).toBe(true)
  expect(button.disabled).toBe(true)
  expect(onConfirm).toHaveBeenCalledTimes(1)
  expect(onCancel).not.toHaveBeenCalled()
  await act(async () => finish())
  expect(field.readOnly).toBe(false)
  expect(field.value).toBe('original')
  expect(button.disabled).toBe(false)
})
