import { useCallback, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useIncomingText } from '../bridge'
import { DevGroup, DevSeg, DevHaloButton } from '../dev/ui'
import { HistoryGroup, InputCard, Output, Workbench } from './ui'
import { ToolFormatError, convertFormatDetailed, type MultiDocMode } from './conversion'
import { usePersistentState, useToolHistory } from '../useToolStorage'

interface YamlHistoryPayload {
  from: string
  indent: string
  text: string
  multiDoc: MultiDocMode
}

const SAMPLE_YAML = 'cache:\n  enabled: true\n  nodes:\n    - localhost\n  ttl: 300'
const SAMPLE_YAML_MULTI = 'name: primary\nport: 6379\n---\nname: replica\nport: 6380'
const SAMPLE_JSON = '{"cache":{"enabled":true,"nodes":["localhost"],"ttl":300}}'

export default function Yaml() {
  const { t } = useI18n()
  const [from, setFrom] = usePersistentState('yamljson', 'from', 'YAML')
  const [indent, setIndent] = usePersistentState('yamljson', 'indent', '2')
  const [multiDoc, setMultiDoc] = usePersistentState<MultiDocMode>('yamljson', 'multiDoc', 'merge')
  const [text, set] = usePersistentState('yamljson', 'text', '')
  const [sampleVariant, setSampleVariant] = useState<'single' | 'multi'>('single')
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  const yaml = from === 'YAML'
  const to = yaml ? 'JSON' : 'YAML'

  const run = useMemo(() => {
    if (text.length > 500000) return { error: t('toolbox.limitMsg') }
    try {
      return { result: convertFormatDetailed(text, yaml, +indent, { multiDoc }) }
    } catch (e) {
      if (e instanceof ToolFormatError) {
        return { formatError: e }
      }
      return { error: t('toolbox.badInput') + ' · ' + String(e) }
    }
  }, [indent, multiDoc, t, text, yaml])

  const result = run.result?.text ?? ''
  const resultMeta = run.result
  const formatError = run.formatError
  const outputError = formatError
    ? formatError.line
      ? t('toolbox.yamlErrorAt', {
          line: formatError.line,
          col: formatError.col ?? 1,
          msg: formatError.message,
        })
      : formatError.message
    : run.error ?? ''

  const draftPayload: YamlHistoryPayload = useMemo(
    () => ({ from, indent, text, multiDoc }),
    [from, indent, text, multiDoc],
  )
  const history = useToolHistory<YamlHistoryPayload>('yamljson', draftPayload, (item) => ({
    label: `${item.from} → ${item.from === 'YAML' ? 'JSON' : 'YAML'} · ${item.indent}`,
    preview: item.text.split(/\r?\n/)[0] ?? '',
  }))
  const restore = useCallback(
    (item: YamlHistoryPayload) => {
      set(item.text)
      setFrom(item.from)
      setIndent(item.indent)
      setMultiDoc(item.multiDoc)
    },
    [setFrom, setIndent, setMultiDoc],
  )

  useIncomingText(
    'yamljson',
    useCallback(
      (incoming: string) => {
        set(incoming)
        const trimmed = incoming.trim()
        setFrom(trimmed.startsWith('{') || trimmed.startsWith('[') ? 'JSON' : 'YAML')
        globalActions.notify('ok', t('toolbox.receivedText', { name: t('toolbox.yamljsonTitle') }))
      },
      [set, setFrom, t],
    ),
  )

  const locateError = useCallback(() => {
    const el = inputRef.current
    if (!el || !formatError?.line) return
    const lines = text.split(/\r?\n/)
    const lineIndex = Math.max(0, Math.min(lines.length - 1, formatError.line - 1))
    let start = 0
    for (let i = 0; i < lineIndex; i++) start += lines[i].length + 1
    const end = start + lines[lineIndex].length
    el.focus()
    el.setSelectionRange(start, end)
    el.scrollTop = Math.max(0, (lineIndex - 2) * 24)
    globalActions.notify('ok', t('toolbox.yamlLocated', { line: lineIndex + 1 }))
  }, [formatError, t, text])

  const errorNode = formatError?.line ? (
    <div className="tx-yaml-error" role="group" aria-label={t('toolbox.yamlErrorTitle')}>
      <div className="tx-yaml-error-head">
        <span className="tx-yaml-error-badge">
          <DialogIcon name="warning" size={12} />
          {t(formatError.docIndex !== null ? 'toolbox.yamlErrorAtLineDoc' : 'toolbox.yamlErrorAtLine', {
            line: formatError.line,
            col: formatError.col ?? 1,
            doc: (formatError.docIndex ?? 0) + 1,
          })}
        </span>
        <button type="button" className="tk-card-mini" onClick={locateError}>
          <DialogIcon name="arrow-right" size={12} />
          <span>{t('toolbox.yamlLocate')}</span>
        </button>
      </div>
      {formatError.lineText && (
        <pre className="tx-yaml-code" aria-label={t('toolbox.yamlErrorTitle')}>
          <span className="tx-yaml-gutter">{formatError.line}</span>
          {formatError.lineText}
          {'\n'}
          <span className="tx-yaml-gutter">{' '}</span>
          {' '.repeat(Math.max(0, (formatError.col ?? 1) - 1))}^
        </pre>
      )}
      <p className="tx-yaml-msg">{formatError.message}</p>
    </div>
  ) : undefined

  const sendTargets = useMemo(() => {
    const list: { id: 'json' | 'base64' | 'md5' | 'encoding'; label: string; value?: string }[] = []
    if (resultMeta?.outputKind === 'json') {
      const docList = resultMeta.jsonDocs
      list.push({
        id: 'json',
        label: t('toolbox.jsonFormat'),
        value: docList && docList.length > 1 ? `[${docList.join(',\n')}]` : undefined,
      })
    }
    list.push(
      { id: 'base64', label: t('toolbox.base64') },
      { id: 'md5', label: t('toolbox.md5') },
      { id: 'encoding', label: t('toolbox.encoding') },
    )
    return list
  }, [resultMeta, t])

  const inputLines = text ? text.split(/\r?\n/).length : 0
  const resultLines = result ? result.split(/\r?\n/).length : 0

  return (
    <Workbench
      id="yamljson"
      mark="⇄"
      caption="YAML / JSON"
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
      settings={
        <>
          <DevGroup title={t('toolbox.yamlMode')} icon="convert">
            <DevSeg
              options={[
                { value: 'YAML', label: 'YAML → JSON' },
                { value: 'JSON', label: 'JSON → YAML' },
              ]}
              value={from}
              onChange={(value) => {
                setFrom(value)
              }}
            />
          </DevGroup>
          <DevGroup title={t('toolbox.yamlIndent')} icon="sliders">
            <DevSeg
              options={['2', '4', '8'].map((value) => ({ value, label: value }))}
              value={indent}
              onChange={setIndent}
            />
          </DevGroup>
          {yaml && (
            <DevGroup title={t('toolbox.yamlMultiDoc')} icon="document">
              <DevSeg
                options={[
                  { value: 'merge', label: t('toolbox.yamlMultiMerge') },
                  { value: 'first', label: t('toolbox.yamlMultiFirst') },
                  { value: 'all', label: t('toolbox.yamlMultiAll') },
                ]}
                value={multiDoc}
                onChange={setMultiDoc}
              />
              <p className="tx-note">{t('toolbox.yamlMultiHint')}</p>
            </DevGroup>
          )}
          <div className="tx-yaml-meta">
            <span>{t('toolbox.yamlMetaIn', { lines: inputLines, chars: text.length })}</span>
            <span>
              {resultMeta && resultMeta.docCount > 1
                ? t('toolbox.yamlMetaDocs', { n: resultMeta.docCount })
                : ''}
            </span>
            {result && <span>{t('toolbox.yamlMetaOut', { lines: resultLines, chars: result.length })}</span>}
          </div>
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
        textareaRef={inputRef}
        sample={
          yaml
            ? sampleVariant === 'multi'
              ? SAMPLE_YAML_MULTI
              : SAMPLE_YAML
            : SAMPLE_JSON
        }
        onSample={() => {
          if (!yaml) return
          // 交替加载单文档 / 多文档示例，方便体验多文档处理
          const next = sampleVariant === 'single' ? 'multi' : 'single'
          setSampleVariant(next)
          globalActions.notify('ok', t(next === 'multi' ? 'toolbox.yamlMultiSampleBtn' : 'toolbox.dcToastSample'))
        }}
        tools={
          yaml ? (
            <button
              type="button"
              className="tk-card-mini"
              onClick={() => {
                const next = sampleVariant === 'single' ? 'multi' : 'single'
                setSampleVariant(next)
                set(next === 'multi' ? SAMPLE_YAML_MULTI : SAMPLE_YAML)
              }}
            >
              <DialogIcon name="document" size={12} />
              <span>{t('toolbox.yamlMultiSampleBtn')}</span>
            </button>
          ) : undefined
        }
      />
      <Output
        title={to}
        value={result}
        error={outputError}
        errorNode={errorNode}
        sub={
          resultMeta && resultMeta.docCount > 1
            ? t('toolbox.yamlOutSubDocs', { docs: resultMeta.docCount, kind: to })
            : undefined
        }
        filename={yaml ? 'keyper-data.json' : 'keyper-data.yaml'}
        mime={yaml ? 'application/json;charset=utf-8' : 'application/yaml;charset=utf-8'}
        sendTargets={sendTargets}
      />
    </Workbench>
  )
}