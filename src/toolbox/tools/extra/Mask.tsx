import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DevGroup, DevSeg, DevSwitch } from '../dev/ui'
import { Field, InputCard, Output, Workbench } from './ui'
import { redact, rules } from './redact'

export default function Mask() {
  const { t } = useI18n()
  const [text, set] = useState(''),
    [mode, choose] = useState('text')
  const [options, update] = useState(rules),
    [fields, edit] = useState('password, token, secret, authorization')
  const json = mode === 'JSON'
  const labels = {
    phone: t('toolbox.maskPhone'),
    email: t('toolbox.maskEmail'),
    identity: t('toolbox.maskId'),
    bank: t('toolbox.maskBank'),
  }
  let output = '',
    error = ''
  try {
    if (text.length > 1000000) error = t('toolbox.limitMsg')
    else output = redact(text, options, json, fields)
  } catch {
    error = t('toolbox.badInput') + ' · JSON'
  }
  return (
    <Workbench
      id="mask"
      mark="**"
      caption="DATA MASKING"
      settings={
        <>
          <DevSeg
            options={[
              { value: 'text', label: t('toolbox.maskText') },
              { value: 'JSON', label: 'JSON' },
            ]}
            value={mode}
            onChange={choose}
          />
          <DevGroup title={t('toolbox.optionsLabel')} icon="eye-off">
            {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
              <DevSwitch
                key={k}
                label={labels[k]}
                checked={options[k]}
                onChange={(v) => update({ ...options, [k]: v })}
              />
            ))}
          </DevGroup>
          {json && <Field label={t('toolbox.maskFields')} value={fields} set={edit} />}
          <p className="tx-note">{t('toolbox.maskNotice')}</p>
        </>
      }
    >
      <InputCard
        value={text}
        set={set}
        sample={
          json
            ? '{"user":{"phone":"13800000000","email":"demo@example.com","token":"example"}}'
            : '13800000000\ndemo@example.com\n11010119900101000X\n6222 0000 0000 1234'
        }
      />
      <Output value={output} error={error} />
    </Workbench>
  )
}
