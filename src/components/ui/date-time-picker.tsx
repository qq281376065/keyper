import { useMemo, useState } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { pad } from '@/utils/timestamp'
import {
  datePartsFromDate,
  formatDateTimeDisplay,
  formatDateTimeValue,
  monthCells,
  parseDateTimeValue,
  shiftMonth,
  type DateTimeMode,
  type DateTimeParts,
  type MonthView,
} from '@/utils/dateTimePicker'

export interface DateTimePickerProps {
  /** date: YYYY-MM-DD；datetime: YYYY-MM-DDTHH:mm[:ss]（本地时间，不带时区） */
  value: string
  onChange: (value: string) => void
  mode?: DateTimeMode
  withSeconds?: boolean
  className?: string
  disabled?: boolean
  ariaLabel?: string
  placeholder?: string
  id?: string
}

type TimeField = 'hour' | 'minute' | 'second'
type TimeText = Record<TimeField, string>

interface PanelState {
  parts: DateTimeParts
  view: MonthView
  timeText: TimeText
}

const TIME_MAX: Record<TimeField, number> = { hour: 23, minute: 59, second: 59 }

function partsToTimeText(parts: DateTimeParts): TimeText {
  return {
    hour: pad(parts.hour),
    minute: pad(parts.minute),
    second: pad(parts.second),
  }
}

function panelStateFromParts(parts: DateTimeParts): PanelState {
  return {
    parts,
    view: { year: parts.year, month: parts.month },
    timeText: partsToTimeText(parts),
  }
}

function clampTimeText(raw: string, fallback: number, max: number): number {
  const numeric = raw === '' ? fallback : Number(raw)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(0, Math.trunc(numeric)))
}

/**
 * 公共日期时间选择器：日历 + 可选时分秒，外观走项目主题令牌。
 * 使用 Radix Popover 处理 portal、翻转、点击外部与 Esc 关闭；值仍保持
 * 原生 datetime-local 格式，调用方无需改解析逻辑。
 */
export function DateTimePicker({
  value,
  onChange,
  mode = 'datetime',
  withSeconds = true,
  className,
  disabled,
  ariaLabel,
  placeholder,
  id,
}: DateTimePickerProps) {
  const { t, locale } = useI18n()
  const safeLocale = locale || undefined
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<PanelState>(() =>
    panelStateFromParts(parseDateTimeValue(value, mode) ?? datePartsFromDate(new Date())),
  )

  const parsedValue = useMemo(() => parseDateTimeValue(value, mode), [value, mode])
  const displayText = parsedValue
    ? formatDateTimeDisplay(parsedValue, mode, withSeconds)
    : value.trim() || placeholder || ''

  const weekdays = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(safeLocale, { weekday: 'short' })
    return Array.from({ length: 7 }, (_, index) =>
      formatter.format(new Date(2024, 0, 1 + index)),
    )
  }, [safeLocale])

  const monthTitle = useMemo(
    () =>
      new Intl.DateTimeFormat(safeLocale, { year: 'numeric', month: 'long' }).format(
        new Date(panel.view.year, panel.view.month - 1, 1),
      ),
    [safeLocale, panel.view.year, panel.view.month],
  )

  const dayFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(safeLocale, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    [safeLocale],
  )

  const cells = useMemo(
    () => monthCells(panel.view.year, panel.view.month),
    [panel.view.year, panel.view.month],
  )
  const today = datePartsFromDate(new Date())
  const timeFields: Array<{ field: TimeField; label: string }> = withSeconds
    ? [
        { field: 'hour', label: t('datePicker.hour') },
        { field: 'minute', label: t('datePicker.minute') },
        { field: 'second', label: t('datePicker.second') },
      ]
    : [
        { field: 'hour', label: t('datePicker.hour') },
        { field: 'minute', label: t('datePicker.minute') },
      ]

  function handleOpenChange(nextOpen: boolean): void {
    setOpen(nextOpen)
    if (!nextOpen) return
    const nextParts = parseDateTimeValue(value, mode) ?? datePartsFromDate(new Date())
    setPanel(panelStateFromParts(nextParts))
  }

  function selectDay(cellYear: number, cellMonth: number, cellDay: number, outside: boolean): void {
    setPanel((prev) => ({
      ...prev,
      parts: { ...prev.parts, year: cellYear, month: cellMonth, day: cellDay },
      view: outside ? { year: cellYear, month: cellMonth } : prev.view,
    }))
  }

  function changeTimeText(field: TimeField, raw: string): void {
    const cleaned = raw.replace(/\D/g, '').slice(0, 2)
    setPanel((prev) => {
      const nextText = { ...prev.timeText, [field]: cleaned }
      let nextParts = prev.parts
      if (cleaned !== '') {
        const numeric = Number(cleaned)
        if (numeric <= TIME_MAX[field]) nextParts = { ...prev.parts, [field]: numeric }
      }
      return { ...prev, parts: nextParts, timeText: nextText }
    })
  }

  function normalizeTimeText(field: TimeField): void {
    setPanel((prev) => {
      const numeric = clampTimeText(prev.timeText[field], 0, TIME_MAX[field])
      return {
        ...prev,
        parts: { ...prev.parts, [field]: numeric },
        timeText: { ...prev.timeText, [field]: pad(numeric) },
      }
    })
  }

  function stepTimeField(field: TimeField, delta: number): void {
    setPanel((prev) => {
      const current = clampTimeText(prev.timeText[field], prev.parts[field], TIME_MAX[field])
      const numeric = clampTimeText(String(current + delta), current, TIME_MAX[field])
      return {
        ...prev,
        parts: { ...prev.parts, [field]: numeric },
        timeText: { ...prev.timeText, [field]: pad(numeric) },
      }
    })
  }

  function applyNow(): void {
    setPanel(panelStateFromParts(datePartsFromDate(new Date())))
  }

  function commit(): void {
    const normalized: DateTimeParts = {
      ...panel.parts,
      hour: clampTimeText(panel.timeText.hour, panel.parts.hour, TIME_MAX.hour),
      minute: clampTimeText(panel.timeText.minute, panel.parts.minute, TIME_MAX.minute),
      second: clampTimeText(panel.timeText.second, panel.parts.second, TIME_MAX.second),
    }
    onChange(formatDateTimeValue(normalized, mode, withSeconds))
    setOpen(false)
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          className={`dtp-trigger${className ? ` ${className}` : ''}`}
          disabled={disabled}
          aria-label={ariaLabel}
        >
          <span className={`dtp-value${displayText ? '' : ' is-empty'}`}>{displayText || '—'}</span>
          <DialogIcon name="calendar" size={12} className="dtp-icon" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className="dtp-popover"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label={ariaLabel ?? monthTitle}
        >
          <div className="dtp-head">
            <button
              type="button"
              className="dtp-nav"
              aria-label={t('datePicker.previousMonth')}
              onClick={() => setPanel((prev) => ({ ...prev, view: shiftMonth(prev.view, -1) }))}
            >
              <DialogIcon name="chevron-left" size={12} />
            </button>
            <div className="dtp-title">{monthTitle}</div>
            <button
              type="button"
              className="dtp-nav"
              aria-label={t('datePicker.nextMonth')}
              onClick={() => setPanel((prev) => ({ ...prev, view: shiftMonth(prev.view, 1) }))}
            >
              <DialogIcon name="chevron-right" size={12} />
            </button>
          </div>

          <div className="dtp-weekdays" aria-hidden="true">
            {weekdays.map((label, index) => (
              <span className="dtp-weekday" key={`${label}-${index}`}>
                {label}
              </span>
            ))}
          </div>

          <div className="dtp-days" role="group" aria-label={monthTitle}>
            {cells.map((cell) => {
              const selected =
                panel.parts.year === cell.year &&
                panel.parts.month === cell.month &&
                panel.parts.day === cell.day
              const isToday =
                today.year === cell.year && today.month === cell.month && today.day === cell.day
              const label = dayFormatter.format(new Date(cell.year, cell.month - 1, cell.day))
              return (
                <button
                  key={`${cell.year}-${cell.month}-${cell.day}`}
                  type="button"
                  className={`dtp-day${cell.outside ? ' is-outside' : ''}${
                    selected ? ' is-selected' : ''
                  }${isToday ? ' is-today' : ''}`}
                  aria-label={label}
                  aria-pressed={selected}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => selectDay(cell.year, cell.month, cell.day, cell.outside)}
                >
                  {cell.day}
                </button>
              )
            })}
          </div>

          {mode === 'datetime' ? (
            <div className="dtp-time-row">
              <DialogIcon name="clock" size={12} className="dtp-time-icon" />
              <div className="dtp-time-fields">
                {timeFields.map((item, index) => (
                  <span className="dtp-time-part" key={item.field}>
                    {index > 0 ? <span className="dtp-time-sep">:</span> : null}
                    <input
                      className="dtp-time-input mono"
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={item.label}
                      value={panel.timeText[item.field]}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => changeTimeText(item.field, event.target.value)}
                      onBlur={() => normalizeTimeText(item.field)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          commit()
                        } else if (event.key === 'ArrowUp') {
                          event.preventDefault()
                          stepTimeField(item.field, 1)
                        } else if (event.key === 'ArrowDown') {
                          event.preventDefault()
                          stepTimeField(item.field, -1)
                        }
                      }}
                    />
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="dtp-actions">
            <button type="button" className="dtp-shortcut" onClick={applyNow}>
              <DialogIcon name={mode === 'date' ? 'calendar' : 'clock'} size={11} />
              <span>{mode === 'date' ? t('datePicker.today') : t('datePicker.now')}</span>
            </button>
            <span className="dtp-spacer" />
            <button type="button" className="dtp-action" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="dtp-action is-primary" onClick={commit}>
              {t('common.ok')}
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

export default DateTimePicker