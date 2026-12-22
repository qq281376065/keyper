// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DateTimePicker } from '@/components/ui/date-time-picker'

vi.mock('@/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}))

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function openPicker(): HTMLElement {
  const trigger = screen.getByRole('button', { name: '测试时间' })
  fireEvent.click(trigger)
  const panel = document.querySelector('.dtp-popover') as HTMLElement | null
  expect(panel).toBeTruthy()
  return panel as HTMLElement
}

describe('DateTimePicker', () => {
  it('datetime 模式展示当前值，支持改日期、改时分秒并确认输出原格式', () => {
    const onChange = vi.fn()
    render(
      createElement(DateTimePicker, {
        value: '2026-12-22T09:30:45',
        onChange,
        ariaLabel: '测试时间',
      }),
    )
    const trigger = screen.getByRole('button', { name: '测试时间' })
    expect(trigger.textContent).toContain('2026-12-22 09:30:45')

    const panel = openPicker()
    const selected = panel.querySelector('.dtp-day.is-selected')
    expect(selected?.textContent).toBe('22')
    expect(selected?.getAttribute('aria-pressed')).toBe('true')

    const day15 = [...panel.querySelectorAll<HTMLButtonElement>('.dtp-day')].find(
      (button) => button.textContent === '15' && !button.classList.contains('is-outside'),
    )
    expect(day15).toBeTruthy()
    fireEvent.click(day15 as HTMLButtonElement)

    const hour = screen.getByLabelText('datePicker.hour') as HTMLInputElement
    const minute = screen.getByLabelText('datePicker.minute') as HTMLInputElement
    const second = screen.getByLabelText('datePicker.second') as HTMLInputElement
    fireEvent.change(hour, { target: { value: '07' } })
    fireEvent.change(minute, { target: { value: '5' } })
    fireEvent.change(second, { target: { value: '09' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.ok' }))

    expect(onChange).toHaveBeenCalledWith('2026-12-15T07:05:09')
    expect(document.querySelector('.dtp-popover')).toBeNull()
  })

  it('date 模式隐藏时间区，可切到下个月并选中对应日期', () => {
    const onChange = vi.fn()
    render(
      createElement(DateTimePicker, {
        mode: 'date',
        value: '2026-12-22',
        onChange,
        ariaLabel: '测试时间',
      }),
    )
    const trigger = screen.getByRole('button', { name: '测试时间' })
    expect(trigger.textContent).toContain('2026-12-22')

    const panel = openPicker()
    expect(panel.querySelector('.dtp-time-row')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'datePicker.nextMonth' }))
    expect(panel.querySelector('.dtp-title')?.textContent).toContain('2027')

    const day5 = [...panel.querySelectorAll<HTMLButtonElement>('.dtp-day')].find(
      (button) => button.textContent === '5' && !button.classList.contains('is-outside'),
    )
    expect(day5).toBeTruthy()
    fireEvent.click(day5 as HTMLButtonElement)
    fireEvent.click(screen.getByRole('button', { name: 'common.ok' }))

    expect(onChange).toHaveBeenCalledWith('2027-01-05')
  })

  it('非法时间输入在确认时收敛到合法范围，取消不触发 onChange', () => {
    const onChange = vi.fn()
    render(
      createElement(DateTimePicker, {
        value: '2026-12-22T09:30:45',
        onChange,
        ariaLabel: '测试时间',
      }),
    )
    openPicker()
    const hour = screen.getByLabelText('datePicker.hour') as HTMLInputElement
    fireEvent.change(hour, { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(document.querySelector('.dtp-popover')).toBeNull()

    openPicker()
    const hourAgain = screen.getByLabelText('datePicker.hour') as HTMLInputElement
    fireEvent.change(hourAgain, { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.ok' }))
    expect(onChange).toHaveBeenCalledWith('2026-12-22T23:30:45')
  })
})