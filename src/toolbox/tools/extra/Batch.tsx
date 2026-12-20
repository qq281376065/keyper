import { useCallback, useMemo, useState } from 'react'
import { useI18n } from '@/i18n'
import {
  DevCard,
  DevCopyButton,
  DevDownloadButton,
  DevGroup,
  DevSeg,
  DevSendMenu,
  DevStatus,
  DevSwitch,
} from '../dev/ui'
import { Field, HistoryGroup, InputCard, Workbench } from './ui'
import { defaults, processLinesDetailed } from './lists'
import { compareLines, diffCounts, type ChangeRow } from './difference'
import { usePersistentState, useToolHistory } from '../useToolStorage'

type BatchOptions = typeof defaults

interface BatchHistoryPayload {
  value: string
  options: BatchOptions
}

function BatchDiff({ rows }: { rows: ChangeRow[] }) {
  const { t } = useI18n()
  const preview = rows.slice(0, 300)
  return (
    <div className="tx-table tx-batch-diff">
      <table className="tx-diff-table">
        <thead>
          <tr>
            <th>{t('toolbox.diffOldLine')}</th>
            <th>{t('toolbox.diffNewLine')}</th>
            <th>{t('toolbox.diffSign')}</th>
            <th>{t('toolbox.batchDiffContent')}</th>
          </tr>
        </thead>
        <tbody>
          {preview.map((row, i) => {
            if (row.kind === 'equal') {
              return (
                <tr key={i}>
                  <td className="tx-diff-no">{row.lineA ?? ''}</td>
                  <td className="tx-diff-no">{row.lineB ?? ''}</td>
                  <td className="tx-diff-sign"> </td>
                  <td className="tx-diff-code">{row.a ?? ''}</td>
                </tr>
              )
            }
            if (row.kind === 'add') {
              return (
                <tr key={i} className="tx-add">
                  <td className="tx-diff-no">—</td>
                  <td className="tx-diff-no">{row.lineB ?? ''}</td>
                  <td className="tx-diff-sign">+</td>
                  <td className="tx-diff-code">{row.b ?? ''}</td>
                </tr>
              )
            }
            if (row.kind === 'drop') {
              return (
                <tr key={i} className="tx-drop">
                  <td className="tx-diff-no">{row.lineA ?? ''}</td>
                  <td className="tx-diff-no">—</td>
                  <td className="tx-diff-sign">−</td>
                  <td className="tx-diff-code">{row.a ?? ''}</td>
                </tr>
              )
            }
            return (
              <tr key={i} className="tx-change">
                <td className="tx-diff-no">{row.lineA ?? ''}</td>
                <td className="tx-diff-no">{row.lineB ?? ''}</td>
                <td className="tx-diff-sign">~</td>
                <td className="tx-diff-code">
                  <del>{row.a ?? ''}</del>
                  <ins>{row.b ?? ''}</ins>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length > preview.length && <p className="tx-note">{t('toolbox.batchDiffLimit', { n: preview.length })}</p>}
    </div>
  )
}

export default function Batch() {
  const { t } = useI18n()
  const [value, set] = usePersistentState('batchtext', 'value', '')
  const [o, update] = usePersistentState<BatchOptions>('batchtext', 'options', defaults)
  const [showDiff, setShowDiff] = useState(false)
  const options: BatchOptions = useMemo(() => ({ ...defaults, ...o }), [o])

  const outcome = useMemo(() => processLinesDetailed(value, options), [value, options])
  const output = outcome.ok ? outcome.text : ''
  const stats = outcome.ok ? outcome.stats : null
  const error = outcome.ok
    ? ''
    : outcome.error === 'regex'
      ? t('toolbox.batchBadRegex', { msg: outcome.message ?? '' })
      : t('toolbox.limitMsg')

  const diffRows = useMemo(() => {
    if (!showDiff || !output || value.length + output.length > 400000) return null
    return compareLines(value, output, false)
  }, [output, showDiff, value])
  const diffSummary = useMemo(
    () => (diffRows ? diffCounts(diffRows) : { add: 0, drop: 0, change: 0 }),
    [diffRows],
  )

  const draftPayload: BatchHistoryPayload = useMemo(() => ({ value, options }), [value, options])
  const history = useToolHistory<BatchHistoryPayload>('batchtext', value ? draftPayload : null, (item) => ({
    label: `${item.options.order === 'keep' ? '—' : item.options.order} · ${item.options.unique ? 'unique' : 'raw'}`,
    preview: item.value.replace(/\s+/g, ' ').slice(0, 60),
  }))
  const restore = useCallback(
    (item: BatchHistoryPayload) => {
      set(item.value)
      update({ ...defaults, ...item.options })
    },
    [set, update],
  )

  const sendTargets = useMemo(
    () => [
      { id: 'encoding' as const, label: t('toolbox.encoding') },
      { id: 'base64' as const, label: t('toolbox.base64') },
      { id: 'md5' as const, label: t('toolbox.md5') },
    ],
    [t],
  )

  return (
    <Workbench
      id="batchtext"
      mark="Aa"
      caption="LINE EDITOR"
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
      settings={
        <>
          <DevGroup title={t('toolbox.optionsLabel')} icon="sliders">
            <DevSwitch
              label={t('toolbox.trimLine')}
              checked={options.trim}
              onChange={(trim) => update({ ...options, trim })}
            />
            <DevSwitch
              label={t('toolbox.blankLine')}
              checked={options.blanks}
              onChange={(blanks) => update({ ...options, blanks })}
            />
            <DevSwitch
              label={t('toolbox.uniqueLine')}
              checked={options.unique}
              onChange={(unique) => update({ ...options, unique })}
            />
          </DevGroup>
          <DevGroup title={t('toolbox.batchRegexGroup')} icon="code">
            <Field
              label={t('toolbox.batchReplacePattern')}
              hint="REGEX"
              value={options.replacePattern}
              set={(replacePattern) => update({ ...options, replacePattern })}
              placeholder="(\w+):(\d+)"
            />
            <Field
              label={t('toolbox.batchReplaceWith')}
              value={options.replaceWith}
              set={(replaceWith) => update({ ...options, replaceWith })}
              placeholder="$1 = $2"
            />
            <Field
              label={t('toolbox.batchFilterPattern')}
              hint="REGEX"
              value={options.filterPattern}
              set={(filterPattern) => update({ ...options, filterPattern })}
              placeholder="^user:"
            />
            <DevSwitch
              label={t('toolbox.batchFilterInvert')}
              checked={options.filterInvert}
              onChange={(filterInvert) => update({ ...options, filterInvert })}
            />
            <DevSwitch
              label={t('toolbox.batchRegexIgnoreCase')}
              checked={options.regexIgnoreCase}
              onChange={(regexIgnoreCase) => update({ ...options, regexIgnoreCase })}
            />
          </DevGroup>
          <DevGroup title={t('toolbox.lineOrder')} icon="sort">
            <DevSeg
              options={[
                { value: 'keep', label: t('toolbox.asIs') },
                { value: 'up', label: t('toolbox.upOrder') },
                { value: 'down', label: t('toolbox.downOrder') },
              ]}
              value={options.order}
              onChange={(order) => update({ ...options, order })}
            />
          </DevGroup>
          <div className="tx-grid">
            <Field
              label={t('toolbox.beforeLine')}
              value={options.prefix}
              set={(prefix) => update({ ...options, prefix })}
            />
            <Field
              label={t('toolbox.afterLine')}
              value={options.suffix}
              set={(suffix) => update({ ...options, suffix })}
            />
            <Field
              label={t('toolbox.splitLine')}
              value={options.input}
              set={(input) => update({ ...options, input })}
            />
            <Field
              label={t('toolbox.joinLine')}
              value={options.output}
              set={(output) => update({ ...options, output })}
            />
          </div>
          <p className="tx-note">{t('toolbox.lineHint')}</p>
          {stats && (
            <div className="tx-batch-stats" role="group" aria-label={t('toolbox.batchStats')}>
              <span>
                <small>{t('toolbox.batchStatIn')}</small>
                <b>{stats.inputLines}</b>
              </span>
              <span>
                <small>{t('toolbox.batchStatOut')}</small>
                <b>{stats.outputLines}</b>
              </span>
              <span>
                <small>{t('toolbox.batchStatFiltered')}</small>
                <b>{stats.filteredLines}</b>
              </span>
              <span>
                <small>{t('toolbox.batchStatReplaced')}</small>
                <b>{stats.replacedLines}</b>
              </span>
            </div>
          )}
        </>
      }
    >
      <InputCard value={value} set={set} sample={'  user:42\nuser:2\n\nuser:42\nuser:7'} />
      <DevCard
        icon="document"
        title={t('toolbox.resultText')}
        sub={
          stats
            ? t('toolbox.batchResultSub', {
                inN: stats.inputLines,
                outN: stats.outputLines,
                replaced: stats.replacedLines,
              })
            : undefined
        }
        tone="out"
        tools={
          <>
            <button
              type="button"
              className={`tk-card-mini${showDiff ? ' is-active' : ''}`}
              aria-pressed={showDiff}
              disabled={!output}
              onClick={() => setShowDiff((v) => !v)}
            >
              {t('toolbox.batchDiffToggle')}
            </button>
            <DevSendMenu value={output} targets={sendTargets} disabled={!!error || !output} />
            <DevDownloadButton value={output} filename="keyper-batch-text.txt" disabled={!!error || !output} />
            <DevCopyButton value={error ? '' : output} />
          </>
        }
      >
        {error ? (
          <DevStatus kind="err">{error}</DevStatus>
        ) : showDiff ? (
          diffRows === null ? (
            <DevStatus>{t('toolbox.batchDiffTooLarge')}</DevStatus>
          ) : diffRows.length === 0 ? (
            <DevStatus kind="ok">{t('toolbox.matchText')}</DevStatus>
          ) : (
            <>
              <DevStatus>{t('toolbox.diffSummary', diffSummary)}</DevStatus>
              <BatchDiff rows={diffRows} />
            </>
          )
        ) : (
          <textarea
            aria-label={t('toolbox.resultText')}
            className="tx-editor"
            value={output}
            readOnly
            spellCheck={false}
          />
        )}
      </DevCard>
    </Workbench>
  )
}