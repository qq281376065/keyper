import { useState } from 'react'
import { v4, v7 } from 'uuid'
import { ulid } from 'ulid'
import { useI18n } from '@/i18n'
import { DevGroup, DevSeg, DevSwitch, DevHaloButton } from '../dev/ui'
import { Field, Output, Workbench } from './ui'

const types = ['UUID v4', 'UUID v7', 'ULID']
function generate(type: string, n: number) {
  const make = type === 'ULID' ? ulid : type === 'UUID v7' ? v7 : v4
  return Array.from({ length: n }, () => make())
}
export default function Ids() {
  const { t } = useI18n()
  const [type, setType] = useState(types[0]),
    [count, setCount] = useState('10')
  const [upper, setUpper] = useState(false),
    [compact, setCompact] = useState(false)
  const [ids, setIds] = useState(() => generate(type, 10))
  const n = Number(count),
    valid = Number.isInteger(n) && n >= 1 && n <= 10000
  function regenerate(format: string, size: string) {
    if (Number.isInteger(+size) && +size >= 1 && +size <= 10000) setIds(generate(format, +size))
  }
  let output = valid ? ids.join('\n') : ''
  if (compact) output = output.replaceAll('-', '')
  output = upper ? output.toUpperCase() : output.toLowerCase()
  return (
    <Workbench
      id="uuid"
      mark="#"
      caption="IDENTIFIERS"
      settings={
        <>
          <DevGroup title={t('toolbox.idType')} icon="dice">
            <DevSeg
              options={types.map((value) => ({ value, label: value }))}
              value={type}
              onChange={(v) => {
                setType(v)
                setUpper(v === 'ULID')
                regenerate(v, count)
              }}
            />
          </DevGroup>
          <Field
            label={t('toolbox.batchCount')}
            hint="1 – 10000"
            type="number"
            min="1"
            max="10000"
            value={count}
            set={(v) => {
              setCount(v)
              regenerate(type, v)
            }}
          />
          <DevSwitch checked={upper} onChange={setUpper} label={t('toolbox.uppercaseOn')} />
          {type !== 'ULID' && (
            <DevSwitch checked={compact} onChange={setCompact} label={t('toolbox.noDash')} />
          )}
        </>
      }
      foot={
        <DevHaloButton
          label={t('toolbox.generateNow')}
          icon="refresh"
          disabled={!valid}
          onClick={() => regenerate(type, count)}
        />
      }
    >
      <Output
        title={type}
        sub={valid ? t('toolbox.itemsTotal', { n }) : ''}
        value={output}
        error={valid ? '' : t('toolbox.batchLimit')}
      />
    </Workbench>
  )
}
