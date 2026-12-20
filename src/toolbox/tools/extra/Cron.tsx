import { useState, useEffect, useMemo } from 'react'
import { useI18n } from '@/i18n'
import { DevGroup, DevCard, DevStatus, DevCopyButton } from '../dev/ui'
import { Field, Rows, Workbench } from './ui'
import { localDate } from './calculations'
import { schedule } from './schedule'

export default function Cron({ hidden }: { hidden?: boolean }) {
  const { t, locale } = useI18n()
  const [pattern, set] = useState('*/5 * * * *')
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
  const result = useMemo(() => schedule(pattern, locale, new Date(now)), [now, pattern, locale])
  useEffect(() => {
    if (hidden) return
    tick(Date.now())
    const interval = setInterval(() => tick(Date.now()), sec ? 1000 : 10000)
    return () => clearInterval(interval)
  }, [hidden, sec])
  function change(index: number, value: string) {
    const values = Array.from({ length: 6 }, (_, i) => parts[i - (sec ? 0 : 1)] || (i ? '*' : ''))
    values[index] = value.trim() || (index === 0 ? '' : '*')
    set(values.join(' ').trim())
    tick(Date.now())
  }
  return (
    <Workbench
      id="cron"
      mark="*/"
      caption="CRON PLANNER"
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
                <Field
                  key={i}
                  label={label}
                  hint={hints[i]}
                  value={parts[i - (sec ? 0 : 1)] ?? ''}
                  set={(s) => change(i, s)}
                  placeholder="—"
                />
              ))}
            </div>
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
        ) : (
          <DevStatus kind="err">{t('toolbox.cronInvalid')}</DevStatus>
        )}
      </DevCard>
      <DevCard
        title={t('toolbox.cronNext')}
        icon="clock"
        sub={Intl.DateTimeFormat().resolvedOptions().timeZone}
        tone="out"
      >
        {result && (
          <Rows
            rows={result.dates.map((date, i) => [
              String(i + 1).padStart(2, '0'),
              localDate(date.getTime()).replace('T', ' '),
            ])}
          />
        )}
      </DevCard>
    </Workbench>
  )
}
