// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditZsetMemberDialog } from '@/components/EditZsetMemberDialog'

vi.hoisted(() => {
  ;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'
})

afterEach(cleanup)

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