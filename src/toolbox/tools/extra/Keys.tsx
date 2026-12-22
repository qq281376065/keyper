import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { DevField, DevGroup } from '../dev/ui'
import { Field, Output, Workbench } from './ui'
import { makeKeys, type KeySpec } from './lists'
import { localDate } from './calculations'

export default function Keys() {
  const { t } = useI18n()
  const [o, update] = useState<KeySpec>(() => {
    const today = localDate(Date.now()).slice(0, 10)
    return {
      template: 'user:{i}:profile',
      start: '1',
      end: '10',
      pad: '3',
      first: today,
      last: today,
      ids: '1001\n1002\n1003',
    }
  })
  const keys = makeKeys(o)
  const edit = (key: keyof KeySpec) => (s: string) => update({ ...o, [key]: s })
  return (
    <Workbench
      id="keygen"
      mark="K"
      caption="KEY TEMPLATES"
      settings={
        <>
          <Field label={t('toolbox.keyTemplate')} value={o.template} set={edit('template')} maxLength={500} />
          <p className="tx-note">{t('toolbox.keyHint')}</p>
          {o.template.includes('{i}') && (
            <>
              <div className="tx-grid">
                <Field
                  label={t('toolbox.keyStart')}
                  inputMode="numeric"
                  value={o.start}
                  set={edit('start')}
                />
                <Field label={t('toolbox.keyEnd')} inputMode="numeric" value={o.end} set={edit('end')} />
              </div>
              <Field
                label={t('toolbox.keyPad')}
                type="number"
                min="0"
                max="30"
                value={o.pad}
                set={edit('pad')}
              />
            </>
          )}
          {o.template.includes('{date}') && (
            <>
              <DevField label={t('toolbox.keyFirst')}>
                <DateTimePicker
                  mode="date"
                  className="tk-dt-input tk-dt-mono"
                  ariaLabel={t('toolbox.keyFirst')}
                  value={o.first}
                  onChange={edit('first')}
                />
              </DevField>
              <DevField label={t('toolbox.keyLast')}>
                <DateTimePicker
                  mode="date"
                  className="tk-dt-input tk-dt-mono"
                  ariaLabel={t('toolbox.keyLast')}
                  value={o.last}
                  onChange={edit('last')}
                />
              </DevField>
            </>
          )}
          {o.template.includes('{id}') && (
            <DevField label={t('toolbox.keyIds')}>
              <textarea className="tk-dt-ta-sm" value={o.ids} onChange={(e) => edit('ids')(e.target.value)} />
            </DevField>
          )}
          <DevGroup title={t('toolbox.keyExample')} icon="key">
            {['user:{i}:profile', 'stats:{date}:visits', 'session:{id}'].map((s) => (
              <button
                key={s}
                className="tx-option"
                aria-pressed={o.template === s}
                onClick={() => edit('template')(s)}
              >
                <code>{s}</code>
              </button>
            ))}
          </DevGroup>
        </>
      }
    >
      <Output
        title={t('toolbox.resultText')}
        sub={keys ? t('toolbox.itemsTotal', { n: keys.length }) : ''}
        value={keys?.join('\n') ?? ''}
        error={keys ? '' : t('toolbox.keyRange')}
      />
    </Workbench>
  )
}
