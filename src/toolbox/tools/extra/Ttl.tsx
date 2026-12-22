import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '@/i18n'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { DevSeg, DevCard, DevStatus, DevCopyButton, DevField } from '../dev/ui'
import { Field, HistoryGroup, Rows, Workbench } from './ui'
import { expiry, localDate, parseZonedDateTime } from './calculations'
import { formatCountdown, formatZoned, localTimeZone, timeZoneOffsetLabel } from './schedule'
import { usePersistentState, useToolHistory } from '../useToolStorage'

const COMMON_ZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
]

interface TtlHistoryPayload {
  mode: string
  key: string
  duration: string
  unit: string
  date: string
  timeZone: string
}

export default function Ttl({ hidden }: { hidden?: boolean }) {
  const { t } = useI18n()
  const localZone = useMemo(() => localTimeZone(), [])
  const [now, tick] = useState(Date.now)
  const [mode, choose] = usePersistentState('ttl', 'mode', 'duration')
  const [key, setKey] = usePersistentState('ttl', 'key', 'user:42')
  const [duration, set] = usePersistentState('ttl', 'duration', '1')
  const [unit, setUnit] = usePersistentState('ttl', 'unit', '3600000')
  const [date, setDate] = usePersistentState('ttl', 'date', () => localDate(Date.now() + 3600000))
  const [timeZone, setTimeZone] = usePersistentState('ttl', 'timeZone', localZone)

  useEffect(() => {
    if (hidden) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hidden])

  const deadline =
    mode === 'duration' ? now + Math.round(Number(duration) * Number(unit)) : parseZonedDateTime(date, timeZone)
  const result = Number.isFinite(deadline) ? expiry(now, deadline, key) : null
  const zoneList = useMemo(() => {
    const list = [localZone, ...COMMON_ZONES]
    if (timeZone) list.push(timeZone)
    return Array.from(new Set(list))
  }, [localZone, timeZone])
  const deadlineText = result
    ? `${formatZoned(deadline, timeZone)}.${String(Math.abs(Math.trunc(deadline)) % 1000).padStart(3, '0')}`
    : ''
  const offset = timeZoneOffsetLabel(now, timeZone)
  const countdown = result ? formatCountdown(result.ms) : '—'
  const allCommands = result ? result.commands.map(([, command]) => command).join('\n') : ''

  const draft: TtlHistoryPayload = useMemo(
    () => ({ mode, key, duration, unit, date, timeZone }),
    [mode, key, duration, unit, date, timeZone],
  )
  const history = useToolHistory<TtlHistoryPayload>('ttl', draft, (item) => ({
    label: item.mode === 'duration' ? `${item.duration} × ${item.unit}` : item.timeZone,
    preview: `${item.key}${item.mode === 'target' ? ' · ' + item.date.replace('T', ' ') : ''}`,
  }))
  const restore = (item: TtlHistoryPayload) => {
    choose(item.mode)
    setKey(item.key)
    set(item.duration)
    setUnit(item.unit)
    setDate(item.date)
    setTimeZone(item.timeZone)
    tick(Date.now())
  }

  return (
    <Workbench
      id="ttl"
      mark="T"
      caption="REDIS EXPIRY"
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
      settings={
        <>
          <DevSeg
            options={[
              { value: 'duration', label: t('toolbox.ttlDuration') },
              { value: 'target', label: t('toolbox.ttlTarget') },
            ]}
            value={mode}
            onChange={choose}
          />
          <div className="tk-s2t-group tk-dt-group">
            <span className="tk-dt-field-label">{t('toolbox.ttlTimezone')}</span>
            <div className="tk-b64-select-wrap">
              <select
                className="tk-b64-select"
                value={timeZone}
                onChange={(e) => {
                  setTimeZone(e.target.value)
                  tick(Date.now())
                }}
                aria-label={t('toolbox.ttlTimezone')}
              >
                {zoneList.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone === localZone ? `${zone} · ${t('toolbox.cronLocalZone')}` : zone}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {mode === 'duration' ? (
            <>
              <Field
                label={t('toolbox.ttlDuration')}
                type="number"
                min="0"
                step="any"
                value={duration}
                set={set}
              />
              <DevSeg
                columns={3}
                options={[
                  { value: '86400000', label: t('toolbox.ttlDays') },
                  { value: '3600000', label: t('toolbox.ttlHours') },
                  { value: '60000', label: t('toolbox.ttlMins') },
                  { value: '1000', label: t('toolbox.ttlSecs') },
                  { value: '1', label: t('toolbox.ttlMs') },
                ]}
                value={unit}
                onChange={setUnit}
              />
            </>
          ) : (
            <DevField label={`${t('toolbox.ttlDeadline')} · ${timeZone}`}>
              <DateTimePicker
                mode="datetime"
                withSeconds
                className="tk-dt-input tk-dt-mono"
                ariaLabel={t('toolbox.ttlDeadline')}
                value={date}
                onChange={setDate}
              />
            </DevField>
          )}
          <Field label={t('toolbox.ttlKey')} value={key} set={setKey} />
          <p className="tx-note">{t('toolbox.ttlNotice')}</p>
          <p className="tx-note">{t('toolbox.ttlTimezoneNote')}</p>
        </>
      }
    >
      <DevCard
        icon="clock"
        title={t('toolbox.resultText')}
        sub={`${timeZone}${offset ? ` · ${offset}` : ''}`}
        className="is-auto"
      >
        {result ? (
          <>
            <div className="tx-countdown" role="timer" aria-live="off">
              <span className="tx-countdown-label">{t('toolbox.ttlCountdown')}</span>
              <b>{countdown}</b>
              <span className="tx-countdown-meta">{t('toolbox.ttlRemain', { n: result.seconds })}</span>
            </div>
            <Rows
              rows={[
                [t('toolbox.ttlDeadline'), deadlineText],
                [t('toolbox.ttlSecond'), String(result.seconds)],
                [t('toolbox.ttlMs'), String(result.ms)],
              ]}
            />
          </>
        ) : (
          <DevStatus kind="err">{key ? t('toolbox.ttlInvalid') : t('toolbox.ttlKey')}</DevStatus>
        )}
      </DevCard>
      <DevCard
        icon="terminal"
        title={t('toolbox.ttlCmd')}
        tone="out"
        tools={<DevCopyButton value={allCommands} label={t('toolbox.copyAll')} disabled={!result} />}
      >
        {result && <Rows rows={result.commands} />}
      </DevCard>
    </Workbench>
  )
}