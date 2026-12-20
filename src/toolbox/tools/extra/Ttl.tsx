import { useState, useEffect } from 'react'
import { useI18n } from '@/i18n'
import { DevSeg, DevCard, DevStatus } from '../dev/ui'
import { Field, Rows, Workbench } from './ui'
import { expiry, localDate } from './calculations'

export default function Ttl({ hidden }: { hidden?: boolean }) {
  const { t } = useI18n()
  const [now, tick] = useState(Date.now)
  const [mode, choose] = useState('duration'),
    [key, setKey] = useState('user:42')
  const [duration, set] = useState('1'),
    [unit, setUnit] = useState('3600000')
  const [date, setDate] = useState(() => localDate(Date.now() + 3600000))
  useEffect(() => {
    if (hidden) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hidden])
  const deadline = mode === 'duration' ? now + Math.round(Number(duration) * Number(unit)) : Date.parse(date)
  const result = expiry(now, deadline, key)
  return (
    <Workbench
      id="ttl"
      mark="T"
      caption="REDIS EXPIRY"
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
            <Field
              label={t('toolbox.ttlDeadline')}
              type="datetime-local"
              step="1"
              value={date}
              set={setDate}
            />
          )}
          <Field label={t('toolbox.ttlKey')} value={key} set={setKey} />
          <p className="tx-note">{t('toolbox.ttlNotice')}</p>
        </>
      }
    >
      <DevCard
        icon="clock"
        title={t('toolbox.resultText')}
        sub={Intl.DateTimeFormat().resolvedOptions().timeZone}
      >
        {result ? (
          <Rows
            rows={[
              [
                t('toolbox.ttlDeadline'),
                localDate(deadline).replace('T', ' ') + '.' + String(deadline % 1000).padStart(3, '0'),
              ],
              [t('toolbox.ttlSecond'), String(result.seconds)],
              [t('toolbox.ttlMs'), String(result.ms)],
            ]}
          />
        ) : (
          <DevStatus kind="err">{key ? t('toolbox.ttlInvalid') : t('toolbox.ttlKey')}</DevStatus>
        )}
      </DevCard>
      <DevCard icon="terminal" title={t('toolbox.ttlCmd')} tone="out">
        {result && <Rows rows={result.commands} />}
      </DevCard>
    </Workbench>
  )
}
