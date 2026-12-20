import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DevGroup, DevSeg, DevSwitch } from '../dev/ui'
import { Field, InputCard, Output, Workbench } from './ui'
import { defaults, processLines } from './lists'

export default function Batch() {
  const { t } = useI18n()
  const [value, set] = useState('')
  const [o, update] = useState(defaults)
  const result = processLines(value, o)
  return (
    <Workbench
      id="batchtext"
      mark="Aa"
      caption="LINE EDITOR"
      settings={
        <>
          <DevGroup title={t('toolbox.optionsLabel')} icon="sliders">
            <DevSwitch
              label={t('toolbox.trimLine')}
              checked={o.trim}
              onChange={(trim) => update({ ...o, trim })}
            />
            <DevSwitch
              label={t('toolbox.blankLine')}
              checked={o.blanks}
              onChange={(blanks) => update({ ...o, blanks })}
            />
            <DevSwitch
              label={t('toolbox.uniqueLine')}
              checked={o.unique}
              onChange={(unique) => update({ ...o, unique })}
            />
          </DevGroup>
          <DevGroup title={t('toolbox.lineOrder')} icon="sort">
            <DevSeg
              options={[
                { value: 'keep', label: t('toolbox.asIs') },
                { value: 'up', label: t('toolbox.upOrder') },
                { value: 'down', label: t('toolbox.downOrder') },
              ]}
              value={o.order}
              onChange={(order) => update({ ...o, order })}
            />
          </DevGroup>
          <div className="tx-grid">
            <Field
              label={t('toolbox.beforeLine')}
              value={o.prefix}
              set={(prefix) => update({ ...o, prefix })}
            />
            <Field
              label={t('toolbox.afterLine')}
              value={o.suffix}
              set={(suffix) => update({ ...o, suffix })}
            />
            <Field label={t('toolbox.splitLine')} value={o.input} set={(input) => update({ ...o, input })} />
            <Field
              label={t('toolbox.joinLine')}
              value={o.output}
              set={(output) => update({ ...o, output })}
            />
          </div>
          <p className="tx-note">{t('toolbox.lineHint')}</p>
        </>
      }
    >
      <InputCard value={value} set={set} sample={'  user:42\nuser:2\n\nuser:42\nuser:7'} />
      <Output value={result ?? ''} error={result === null ? t('toolbox.limitMsg') : ''} />
    </Workbench>
  )
}
