import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DevGroup, DevSeg, DevCard, DevStatus } from '../dev/ui'
import { Field, Rows, Workbench } from './ui'
import { capacity, decimalUnits, binaryUnits } from './calculations'

export default function Capacity() {
  const { t } = useI18n()
  const [value, set] = useState('1'),
    [unit, choose] = useState('GiB')
  const groups = [decimalUnits, binaryUnits]
  return (
    <Workbench
      id="capacity"
      mark="B"
      caption="DATA SIZE"
      settings={
        <>
          <Field label={t('toolbox.sizeValue')} inputMode="decimal" value={value} set={set} />
          <DevGroup title={t('toolbox.sizeUnit')} icon="memory">
            <DevSeg
              columns={3}
              options={[...decimalUnits, ...binaryUnits.slice(1)].map((value) => ({ value, label: value }))}
              value={unit}
              onChange={choose}
            />
          </DevGroup>
          <p className="tx-note">1 KB = 1000 B · 1 KiB = 1024 B</p>
        </>
      }
    >
      {groups.map((units, i) => (
        <DevCard
          key={i}
          icon="memory"
          tone={i ? 'out' : ''}
          title={t(i ? 'toolbox.sizeBin' : 'toolbox.sizeDec')}
          sub={i ? '1024' : '1000'}
        >
          {capacity(value, unit, 'B') === null ? (
            <DevStatus kind="err">{t('toolbox.sizeInvalid')}</DevStatus>
          ) : (
            <Rows rows={units.map((u) => [u, capacity(value, unit, u)!])} />
          )}
        </DevCard>
      ))}
    </Workbench>
  )
}
