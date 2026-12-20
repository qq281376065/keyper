import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DevGroup, DevSeg, DevHaloButton } from '../dev/ui'
import { InputCard, Output, Workbench } from './ui'
import { convertFormat } from './conversion'

export default function Yaml() {
  const { t } = useI18n()
  const [from, setFrom] = useState('YAML'),
    [indent, setIndent] = useState('2')
  const [text, set] = useState('')
  const yaml = from === 'YAML',
    to = yaml ? 'JSON' : 'YAML'
  let result = '',
    error = ''
  try {
    if (text.length > 500000) error = t('toolbox.limitMsg')
    else result = convertFormat(text, yaml, +indent)
  } catch (e) {
    error = t('toolbox.badInput') + ' · ' + String(e)
  }
  return (
    <Workbench
      id="yamljson"
      mark="⇄"
      caption="YAML / JSON"
      settings={
        <>
          <DevGroup title={t('toolbox.yamlMode')} icon="convert">
            <DevSeg
              options={[
                { value: 'YAML', label: 'YAML → JSON' },
                { value: 'JSON', label: 'JSON → YAML' },
              ]}
              value={from}
              onChange={setFrom}
            />
          </DevGroup>
          <DevGroup title={t('toolbox.yamlIndent')} icon="sliders">
            <DevSeg
              options={['2', '4', '8'].map((value) => ({ value, label: value }))}
              value={indent}
              onChange={setIndent}
            />
          </DevGroup>
        </>
      }
      foot={
        <DevHaloButton
          label={t('toolbox.yamlSwap')}
          disabled={!result}
          icon="transfer"
          onClick={() => {
            set(result)
            setFrom(to)
          }}
        />
      }
    >
      <InputCard
        title={from}
        value={text}
        set={set}
        sample={
          yaml
            ? 'cache:\n  enabled: true\n  nodes:\n    - localhost\n  ttl: 300'
            : '{"cache":{"enabled":true,"nodes":["localhost"],"ttl":300}}'
        }
      />
      <Output title={to} value={result} error={error} />
    </Workbench>
  )
}
