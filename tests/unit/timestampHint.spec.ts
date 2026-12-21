// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppTooltip } from '@/components/AppTooltip'
import { tipProps, tipState, hideTip } from '@/components/tip'
import { timestampHint } from '@/components/valueViewer/TimestampHint'
import { fmtLocal, offsetText, unixMillis } from '@/utils/timestamp'
import { t } from '@/i18n'

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', 'test')
})

afterEach(() => {
  cleanup()
  hideTip(true)
})

describe('时间戳识别', () => {
  it('只接受完整的秒和毫秒整数，拒绝越界值', () => {
    expect(unixMillis('1000000000')).toBe(1000000000000)
    expect(unixMillis('1797640205')).toBe(1797640205000)
    expect(unixMillis('1797732823028')).toBe(1797732823028)
    expect(unixMillis('4102444799999')).toBe(Date.UTC(2100, 0, 1) - 1)
    for (const text of [
      '', '0', '0000000000', '0123456789123', '4102444800', '4102444800000',
      ' 1797640205', '1797640205 ', '1797640205.0', '1.797640205e9', '-1797640205',
      '17976402050', '179764020500', '1797640205000000', '{"ts":1797640205}', '2026-12-20',
    ]) expect(unixMillis(text), text).toBeNull()
  })

  it('ZSet 分数、成员和普通 Hash 字段不要求名称包含时间关键词', () => {
    for (const raw of ['1797640205', '1797732823028']) {
      expect(timestampHint(raw)).not.toBeNull()
      for (const name of ['value', 'lastSeen', '1001', 'created_at', 'lastLoginTime', 'updatedAt', 'ts', '过期时间', '建立時間']) {
        expect(timestampHint(raw, name), name).not.toBeNull()
      }
    }
    for (const score of ['42', '15.5', '1797640205.05', '4102444800']) expect(timestampHint(score)).toBeNull()
  })

  it('Hash 中明确表示编号、金额、计数和 TTL 的字段保持原状', () => {
    for (const name of ['id', 'order_id', 'orderId', 'timestamp_id', 'loginTimeCount', 'amount',
      'event:ttl', '价格', '订单号', '数量', 'time:price']) {
      expect(timestampHint('1797640205', name), name).toBeNull()
    }
    expect(timestampHint('2024-03-11', 'createdAt')).toBeNull()
  })

  it('按本地时区转换，偏移含正负号与非整点时区的分钟数', () => {
    expect(fmtLocal(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe('2026-01-02 03:04:05')
    expect(offsetText(345)).toBe('UTC+05:45')
    expect(offsetText(-210)).toBe('UTC-03:30')
  })
})

describe('时间戳时钟', () => {
  it('不改变单元格文本，鼠标和键盘均能查看，点击不触发行选择或编辑', () => {
    const select = vi.fn()
    const edit = vi.fn()
    const raw = '1797732823028'
    const view = render(createElement('div', { onClick: select, onDoubleClick: edit },
      raw, timestampHint(raw, 'updatedAt'), createElement(AppTooltip)))
    const clock = view.getByRole('button')
    expect(clock.className).toContain('op')
    expect(clock.className).toContain('timestamp-hint')
    expect(view.container.textContent).toBe(raw)
    fireEvent.mouseEnter(clock)
    expect(view.getByRole('tooltip').textContent).toContain(fmtLocal(Number(raw)) + '.028')
    expect(tipState.context?.detail).toBe(offsetText(-new Date(Number(raw)).getTimezoneOffset()) + ' · Unix ' + t('toolbox.tsMs'))
    fireEvent.mouseLeave(clock)
    expect(tipState.visible).toBe(false)
    fireEvent.focus(clock)
    expect(tipState.visible).toBe(true)
    fireEvent.keyDown(clock, { key: 'Escape' })
    expect(tipState.visible).toBe(false)
    fireEvent.click(clock)
    fireEvent.doubleClick(clock)
    expect(tipState.visible).toBe(true)
    expect(select).not.toHaveBeenCalled()
    expect(edit).not.toHaveBeenCalled()
    fireEvent.blur(clock)
    expect(tipState.visible).toBe(false)
  })

  it('还原父级的原始分数提示，刷新和卸载后清理气泡', () => {
    const row = (raw: string) => createElement('pre', tipProps(raw), timestampHint(raw), raw)
    const view = render(row('1797640205'))
    const el = view.getByRole('button')
    fireEvent.mouseEnter(el)
    expect(tipState.text).toBe(fmtLocal(1797640205000))
    expect(tipState.context?.detail).toContain(t('toolbox.tsSec'))
    fireEvent.mouseOut(el, { relatedTarget: el.parentElement })
    expect(tipState.text).toBe('1797640205')
    expect(tipState.context).toBeUndefined()
    fireEvent.focus(el)
    view.rerender(row('1797640206'))
    expect(tipState.visible).toBe(false)
    fireEvent.focus(view.getByRole('button'))
    view.unmount()
    expect(tipState.anchor).toBeNull()
  })
})
