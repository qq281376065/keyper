import { useState } from 'react'
import { useI18n } from '@/i18n'
import { DevSwitch } from '../dev/ui'
import { Pair, Output, Workbench } from './ui'
import { setResults } from './lists'

export default function Sets() {
  const { t } = useI18n()
  const [a, setA] = useState(''),
    [b, setB] = useState('')
  const [trim, setTrim] = useState(true),
    [fold, setFold] = useState(false)
  const large = a.length + b.length > 2000000
  const results = setResults(large ? '' : a, large ? '' : b, trim, fold)
  const [mode, choose] = useState<keyof typeof results>('both')
  const options = [
    ['both', 'A ∩ B', t('toolbox.setIntersect')],
    ['all', 'A ∪ B', t('toolbox.setUnion')],
    ['onlyA', 'A − B', t('toolbox.setLeft')],
    ['onlyB', 'B − A', t('toolbox.setRight')],
    ['xor', 'A △ B', t('toolbox.setXor')],
  ] as const
  return (
    <Workbench
      id="sets"
      mark="∩"
      caption="SET OPERATIONS"
      settings={
        <>
          {options.map(([key, sign, label]) => (
            <button className="tx-option" key={key} aria-pressed={mode === key} onClick={() => choose(key)}>
              <code>{sign}</code>
              {label}
              <b>{results[key].length}</b>
            </button>
          ))}
          <DevSwitch label={t('toolbox.trimLine')} checked={trim} onChange={setTrim} />
          <DevSwitch label={t('toolbox.caseFold')} checked={fold} onChange={setFold} />
          <p className="tx-note">{t('toolbox.setHint')}</p>
        </>
      }
    >
      <Pair
        lists
        left={a}
        right={b}
        setLeft={setA}
        setRight={setB}
        samples={['user:1\nuser:2\nuser:3', 'user:2\nuser:3\nuser:4']}
      />
      <Output
        title={options.find(([k]) => k === mode)?.[2]}
        sub={t('toolbox.itemsTotal', { n: results[mode].length })}
        value={results[mode].join('\n')}
        error={large ? t('toolbox.limitMsg') : ''}
      />
    </Workbench>
  )
}
