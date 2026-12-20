import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '@/i18n'
import { DevCopyButton, DevGroup, DevCard, DevSeg, DevStatus, DevStat } from '../dev/ui'
import { Field, HistoryGroup, Workbench } from './ui'
import {
  cronFieldErrorIndex,
  crontabLine,
  formatCountdown,
  formatZoned,
  localTimeZone,
  schedule,
  timeZoneOffsetLabel,
} from './schedule'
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

interface CronDraft {
  pattern: string
  command: string
  timeZone: string
  count: number
}

export default function Cron({ hidden }: { hidden?: boolean }) {
  const { t, locale } = useI18n()
  const localZone = useMemo(() => localTimeZone(), [])
  const [pattern, set] = usePersistentState('cron', 'pattern', '*/5 * * * *')
  const [command, setCommand] = usePersistentState('cron', 'command', '')
  const [timeZone, setTimeZone] = usePersistentState('cron', 'timeZone', localZone)
  const [count, setCount] = usePersistentState('cron', 'count', 10)
  const [now, tick] = useState(Date.now)

  const presets = [
    ['*/5 * * * *', t('toolbox.cronFive')],
    ['0 0 * * *', t('toolbox.cronDaily')],
    ['0 9 * * 1-5', t('toolbox.cronWeek')],
    ['0 0 1 * *', t('toolbox.cronMonth')],
  ]
  const parts = pattern.trim().split(/\s+/)
  const sec = parts.length === 6
  const fields = [
    t('toolbox.cronSec'),
    t('toolbox.cronMin'),
    t('toolbox.cronHr'),
    t('toolbox.cronDay'),
    t('toolbox.cronMon'),
    t('toolbox.cronDow'),
  ]
  const hints = ['0–59', '0–59', '0–23', '1–31', '1–12', '0–7']
  const result = useMemo(
    () => schedule(pattern, locale, new Date(now), timeZone, count),
    [now, pattern, locale, timeZone, count],
  )
  const fieldIssue = result ? null : cronFieldErrorIndex(pattern)
  const visibleParts = (canonicalIndex: number): string => {
    const rawIndex = canonicalIndex - (sec ? 0 : 1)
    return rawIndex >= 0 ? (parts[rawIndex] ?? '') : ''
  }
  const fieldCanon = [0, 1, 2, 3, 4, 5]

  useEffect(() => {
    if (hidden) return
    tick(Date.now())
    const interval = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [hidden])

  function change(canonicalIndex: number, value: string) {
    const values = Array.from({ length: 6 }, (_, i) => parts[i - (sec ? 0 : 1)] || (i ? '*' : ''))
    values[canonicalIndex] = value.trim() || (canonicalIndex === 0 && !sec ? '' : '*')
    let next = values.join(' ').trim()
    if (!next) next = '*/5 * * * *'
    set(next)
    tick(Date.now())
  }

  const zoneList = useMemo(() => {
    const list = [localZone, ...COMMON_ZONES]
    if (timeZone) list.push(timeZone)
    return Array.from(new Set(list))
  }, [localZone, timeZone])

  const zoneOffset = timeZoneOffsetLabel(now, timeZone)
  const nextDate = result?.dates[0] ?? null
  const countdownMs = nextDate ? Math.max(0, nextDate.getTime() - now) : 0
  const datesText = result
    ? result.dates
        .map((date, i) => `${String(i + 1).padStart(2, '0')}  ${formatZoned(date.getTime(), timeZone)} (${timeZone} ${timeZoneOffsetLabel(date.getTime(), timeZone)})`)
        .join('\n')
    : ''
  const cronLine = result ? crontabLine(pattern, command.trim() || '# command') : ''

  const draft: CronDraft = useMemo(() => ({ pattern, command, timeZone, count }), [pattern, command, timeZone, count])
  const history = useToolHistory<CronDraft>('cron', draft, (item) => ({
    label: `${item.count} · ${item.timeZone}`,
    preview: `${item.pattern}${item.command ? ' · ' + item.command : ''}`,
  }))

  return (
    <Workbench
      id="cron"
      mark="*/"
      caption="CRON PLANNER"
      history={
        <HistoryGroup
          items={history.items}
          onRestore={(item) => {
            set(item.pattern)
            setCommand(item.command)
            setTimeZone(item.timeZone)
            setCount(item.count)
            tick(Date.now())
          }}
          onClear={history.clear}
        />
      }
      settings={
        <>
          <DevGroup title={t('toolbox.cronPresets')} icon="clock">
            {presets.map(([p, label]) => (
              <button
                className="tx-option"
                key={p}
                aria-pressed={p === pattern}
                onClick={() => {
                  set(p)
                  tick(Date.now())
                }}
              >
                {label}
                <code>{p}</code>
              </button>
            ))}
          </DevGroup>
          <DevGroup title={t('toolbox.cronFields')} icon="sliders">
            <div className="tx-grid">
              {fields.map((label, i) => (
                <div key={i} className={`tx-cron-field${fieldIssue === fieldCanon[i] ? ' is-invalid' : ''}`}>
                  <Field
                    label={label}
                    hint={hints[i]}
                    value={visibleParts(fieldCanon[i])}
                    set={(s) => change(fieldCanon[i], s)}
                    placeholder="—"
                    aria-invalid={fieldIssue === fieldCanon[i]}
                  />
                </div>
              ))}
            </div>
          </DevGroup>
          <DevGroup title={t('toolbox.cronTimezone')} icon="globe">
            <div className="tk-b64-select-wrap">
              <select
                className="tk-b64-select"
                value={timeZone}
                onChange={(e) => {
                  setTimeZone(e.target.value)
                  tick(Date.now())
                }}
                aria-label={t('toolbox.cronTimezone')}
              >
                {zoneList.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone === localZone ? `${zone} · ${t('toolbox.cronLocalZone')}` : zone}
                  </option>
                ))}
              </select>
            </div>
          </DevGroup>
          <Field
            label={t('toolbox.cronCommand')}
            hint="COMMAND"
            value={command}
            set={setCommand}
            placeholder="/usr/local/bin/backup.sh"
          />
          <DevGroup title={t('toolbox.cronShowCount')} icon="list">
            <DevSeg
              options={[
                { value: '5', label: '5' },
                { value: '10', label: '10' },
                { value: '20', label: '20' },
              ]}
              value={String(count)}
              onChange={(value) => setCount(Number(value))}
            />
          </DevGroup>
          <p className="tx-note">{t('toolbox.cronFormat')}</p>
        </>
      }
    >
      <DevCard
        className="is-auto"
        title={t('toolbox.cronPattern')}
        icon="edit"
        tools={<DevCopyButton value={pattern} disabled={!result} />}
      >
        <input
          className="tk-dt-input tk-dt-mono tx-code"
          aria-label={t('toolbox.cronPattern')}
          value={pattern}
          onChange={(e) => {
            set(e.target.value)
            tick(Date.now())
          }}
          maxLength={200}
        />
        {result ? (
          <DevStatus kind="ok">{result.description}</DevStatus>
        ) : fieldIssue !== null ? (
          <DevStatus kind="err">
            {t('toolbox.cronFieldInvalid', { field: fields[fieldIssue] ?? '' })}
          </DevStatus>
        ) : (
          <DevStatus kind="err">{t('toolbox.cronInvalid')}</DevStatus>
        )}
      </DevCard>

      <DevCard
        title={t('toolbox.cronNext')}
        icon="clock"
        sub={`${timeZone}${zoneOffset ? ` · ${zoneOffset}` : ''}`}
        tone="out"
        tools={<DevCopyButton value={datesText} label={t('toolbox.copyAll')} disabled={!result} />}
      >
        {result ? (
          <>
            <div className="tx-countdown" role="timer" aria-live="off">
              <span className="tx-countdown-label">{t('toolbox.cronCountdown')}</span>
              <b>{formatCountdown(countdownMs)}</b>
              <span className="tx-countdown-meta">{t('toolbox.cronNextAt', { time: formatZoned(nextDate!.getTime(), timeZone) })}</span>
            </div>
            <div className="tx-rows">
              {result.dates.map((date, i) => {
                const formatted = formatZoned(date.getTime(), timeZone)
                const offset = timeZoneOffsetLabel(date.getTime(), timeZone)
                const relative = formatCountdown(Math.max(0, date.getTime() - now))
                return (
                  <div className="tx-row tx-cron-row" key={date.getTime() + '-' + i}>
                    <span>{String(i + 1).padStart(2, '0')} · {relative}</span>
                    <code>
                      {formatted}
                      <small>{offset}</small>
                    </code>
                    <DevCopyButton value={formatted} />
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <DevStatus kind="err">{t('toolbox.cronInvalid')}</DevStatus>
        )}
      </DevCard>

      <DevCard icon="terminal" title={t('toolbox.cronCrontab')} tone="out">
        <DevStat
          label={t('toolbox.cronCrontabPreview')}
          value={cronLine || '—'}
        />
        <div className="tx-rows">
          <div className="tx-row tx-cron-command">
            <span>{t('toolbox.cronCommand')}</span>
            <code>{cronLine || '—'}</code>
            <DevCopyButton value={cronLine} label={t('toolbox.copy')} />
          </div>
        </div>
        {sec && <p className="tx-note">{t('toolbox.cronSixNote')}</p>}
      </DevCard>
    </Workbench>
  )
}