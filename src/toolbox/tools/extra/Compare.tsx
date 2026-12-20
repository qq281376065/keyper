import { useState, useMemo } from 'react'
import { useI18n } from '@/i18n'
import { DevCard, DevGroup, DevStatus, DevSwitch } from '../dev/ui'
import { Pair, Workbench } from './ui'
import { compareLines, compareJson, type ChangeRow } from './difference'

function Cell({ row, side }: { row: ChangeRow; side: 'a' | 'b' }) {
  const left = side === 'a'
  if (row[side] === undefined) return <td className="tx-missing">—</td>
  return (
    <td className={row.kind === 'equal' ? '' : left ? 'tx-drop' : 'tx-add'}>
      {!row.path && <small>{left ? row.lineA : row.lineB}</small>}
      {row.parts
        ? row.parts.map((p, i) =>
            left ? (
              p.added ? null : p.removed ? (
                <mark key={i}>{p.value}</mark>
              ) : (
                p.value
              )
            ) : p.removed ? null : p.added ? (
              <mark key={i}>{p.value}</mark>
            ) : (
              p.value
            ),
          )
        : row[side]}
    </td>
  )
}

export default function Compare({ id }: { id: string }) {
  const { t } = useI18n()
  const json = id === 'jsondiff'
  const [a, setA] = useState(''),
    [b, setB] = useState('')
  const [ignore, setIgnore] = useState(false),
    [only, setOnly] = useState(false)
  const result = useMemo(() => {
    if (a.length + b.length > 1000000) return { error: t('toolbox.limitMsg') }
    if (!a && !b) return { rows: [] }
    try {
      const rows = json ? compareJson(a, b) : compareLines(a, b, ignore)
      return rows && rows.length <= 10000 ? { rows } : { error: t('toolbox.limitMsg') }
    } catch (e) {
      return { error: t('toolbox.badInput') + ' · ' + String(e) }
    }
  }, [a, b, json, ignore, t])
  const rows = result.rows ?? []
  const visible = only ? rows.filter((r) => r.kind !== 'equal') : rows
  const counts = { a: 0, b: 0, c: 0 }
  for (const row of rows) {
    if (row.kind === 'add') counts.a++
    if (row.kind === 'drop') counts.b++
    if (row.kind === 'change') counts.c++
  }
  const labels = {
    add: t('toolbox.diffAdd'),
    drop: t('toolbox.diffDrop'),
    change: t('toolbox.diffChange'),
    equal: '',
  }
  const [page, setPage] = useState(0)
  const limit = 250,
    pages = Math.ceil(visible.length / limit),
    current = Math.min(page, Math.max(0, pages - 1))
  return (
    <Workbench
      id={id}
      mark={json ? '{}' : '±'}
      caption={json ? 'JSON DIFF' : 'TEXT DIFF'}
      settings={
        <>
          <DevGroup title={t('toolbox.diffResult')} icon="list">
            {(['add', 'drop', 'change'] as const).map((kind, i) => (
              <div key={kind} className={'tx-metric tx-' + kind}>
                {labels[kind]}
                <b>{Object.values(counts)[i]}</b>
              </div>
            ))}
          </DevGroup>
          {json ? (
            <p className="tx-note">{t('toolbox.jsonNote')}</p>
          ) : (
            <>
              <DevSwitch
                checked={ignore}
                onChange={(v) => {
                  setIgnore(v)
                  setPage(0)
                }}
                label={t('toolbox.ignoreSpace')}
              />
              <DevSwitch
                checked={only}
                onChange={(v) => {
                  setOnly(v)
                  setPage(0)
                }}
                label={t('toolbox.onlyChanges')}
              />
            </>
          )}
        </>
      }
    >
      <Pair
        left={a}
        right={b}
        setLeft={(v) => {
          setA(v)
          setPage(0)
        }}
        setRight={(v) => {
          setB(v)
          setPage(0)
        }}
        samples={
          json
            ? [
                '{\n  "id": 42,\n  "ttl": 60,\n  "old": true\n}',
                '{\n  "ttl": 90,\n  "id": 42,\n  "active": true\n}',
              ]
            : ['cache:user:42\nTTL 3600\nregion:cn', 'cache:user:42\nTTL 7200\nregion:cn\nstatus:active']
        }
      />
      <DevCard
        title={t('toolbox.diffResult')}
        icon="clone"
        tone="out"
        sub={t('toolbox.diffSummary', counts)}
        tools={
          pages > 1 ? (
            <>
              <button className="tk-card-mini" disabled={!current} onClick={() => setPage(current - 1)}>
                ‹
              </button>
              {current + 1}/{pages}
              <button
                className="tk-card-mini"
                disabled={current + 1 === pages}
                onClick={() => setPage(current + 1)}
              >
                ›
              </button>
            </>
          ) : null
        }
      >
        {result.error ? (
          <DevStatus kind="err">{result.error}</DevStatus>
        ) : !a && !b ? (
          <DevStatus>{t('toolbox.inputHint')}</DevStatus>
        ) : (
          <>
            {!counts.a && !counts.b && !counts.c && <DevStatus kind="ok">{t('toolbox.matchText')}</DevStatus>}
            {!!visible.length && (
              <div className="tx-table" key={current}>
                <table>
                  <thead>
                    <tr>
                      {json && <th>{t('toolbox.diffPath')}</th>}
                      <th>{t('toolbox.beforeText')}</th>
                      <th>{t('toolbox.afterText')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.slice(current * limit, (current + 1) * limit).map((row, i) => (
                      <tr key={i}>
                        {json && (
                          <td>
                            <small>{labels[row.kind]}</small>
                            {row.path}
                          </td>
                        )}
                        <Cell side="a" row={row} />
                        <Cell side="b" row={row} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </DevCard>
    </Workbench>
  )
}
