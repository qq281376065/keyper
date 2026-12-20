import { useCallback, useEffect, useMemo } from 'react'
import { useI18n, type MsgKey } from '@/i18n'
import { DevGroup, DevSeg, DevSwitch } from '../dev/ui'
import { Field, HistoryGroup, InputCard, Output, Workbench, type SendTarget } from './ui'
import {
  RedactPatternError,
  redactWithStats,
  rules,
  type RedactConfig,
  type RedactHitKey,
} from './redact'
import { clearToolDraft, clearToolHistory, usePersistentState, useToolHistory } from '../useToolStorage'

interface MaskOptions extends RedactConfig {
  customEnabled: boolean
  customPattern: string
  customReplacement: string
  customIgnoreCase: boolean
}

interface MaskHistoryPayload {
  text: string
  mode: string
  options: MaskOptions
  fields: string
}

const INITIAL_OPTIONS: MaskOptions = {
  ...rules,
  customEnabled: false,
  customPattern: '',
  customReplacement: '***',
  customIgnoreCase: false,
}

export default function Mask() {
  const { t } = useI18n()
  const [mode, choose] = usePersistentState('mask', 'mode', 'text')
  const [options, update] = usePersistentState<MaskOptions>('mask', 'options', INITIAL_OPTIONS)
  const [fields, edit] = usePersistentState('mask', 'fields', 'password, token, secret, authorization')
  const [keepDraft, setKeepDraft] = usePersistentState('mask', 'keepDraft', false)
  const [text, setText] = usePersistentState('mask', 'text', '', keepDraft)
  const json = mode === 'JSON'

  useEffect(() => {
    if (!keepDraft) {
      clearToolDraft('mask', 'text')
      clearToolHistory('mask')
    }
  }, [keepDraft])

  const resolvedOptions: MaskOptions = useMemo(
    () => ({ ...INITIAL_OPTIONS, ...options }),
    [options],
  )

  const run = useMemo(() => {
    if (text.length > 1000000) return { error: t('toolbox.limitMsg') }
    try {
      const res = redactWithStats(text, resolvedOptions, json, fields)
      return { res }
    } catch (e) {
      if (e instanceof RedactPatternError) {
        return { error: t('toolbox.maskBadRegex', { msg: e.message }) }
      }
      return { error: t('toolbox.badInput') + ' · JSON' }
    }
  }, [text, resolvedOptions, json, fields, t])

  const output = run.res?.text ?? ''
  const hits = run.res?.hits
  const labels: Record<'phone' | 'email' | 'identity' | 'bank', MsgKey> = {
    phone: 'toolbox.maskPhone',
    email: 'toolbox.maskEmail',
    identity: 'toolbox.maskId',
    bank: 'toolbox.maskBank',
  }
  const hitLabels: Record<RedactHitKey, string> = {
    phone: t('toolbox.maskPhone'),
    email: t('toolbox.maskEmail'),
    identity: t('toolbox.maskId'),
    bank: t('toolbox.maskBank'),
    field: t('toolbox.maskFieldHits'),
    custom: t('toolbox.maskCustomHits'),
  }
  const hitEntries = hits
    ? (Object.keys(hitLabels) as RedactHitKey[]).filter((key) => hits[key] > 0)
    : []

  const draftPayload: MaskHistoryPayload | null = useMemo(
    () => (keepDraft && text ? { text, mode, options: resolvedOptions, fields } : null),
    [fields, keepDraft, mode, resolvedOptions, text],
  )
  const history = useToolHistory<MaskHistoryPayload>(
    'mask',
    draftPayload,
    (item) => ({
      label: `${item.mode} · ${item.text.split(/\r?\n/).length} 行`,
      preview: item.text.replace(/\s+/g, ' ').slice(0, 60),
    }),
    { enabled: keepDraft },
  )
  const restore = useCallback(
    (item: MaskHistoryPayload) => {
      setText(item.text)
      choose(item.mode)
      update({ ...INITIAL_OPTIONS, ...item.options })
      edit(item.fields)
    },
    [choose, edit, setText, update],
  )

  const sendTargets = useMemo<SendTarget[]>(() => {
    const targets: SendTarget[] = [
      { id: 'encoding', label: t('toolbox.encoding') },
      { id: 'base64', label: t('toolbox.base64') },
    ]
    if (json) targets.unshift({ id: 'json', label: t('toolbox.jsonFormat') })
    return targets
  }, [json, t])

  return (
    <Workbench
      id="mask"
      mark="**"
      caption="DATA MASKING"
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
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
                label={t(labels[k])}
                checked={resolvedOptions[k]}
                onChange={(v) => update({ ...resolvedOptions, [k]: v })}
              />
            ))}
          </DevGroup>
          {json && <Field label={t('toolbox.maskFields')} value={fields} set={edit} />}
          <DevGroup title={t('toolbox.maskCustomRule')} icon="code">
            <DevSwitch
              label={t('toolbox.maskCustomEnable')}
              checked={!!resolvedOptions.customEnabled}
              onChange={(customEnabled) => update({ ...resolvedOptions, customEnabled })}
            />
            {resolvedOptions.customEnabled && (
              <>
                <Field
                  label={t('toolbox.maskCustomPattern')}
                  hint="REGEX"
                  value={resolvedOptions.customPattern ?? ''}
                  set={(customPattern) => update({ ...resolvedOptions, customPattern })}
                  placeholder="EMP-\\d{4}"
                />
                <Field
                  label={t('toolbox.maskCustomReplacement')}
                  value={resolvedOptions.customReplacement ?? ''}
                  set={(customReplacement) => update({ ...resolvedOptions, customReplacement })}
                  placeholder="***"
                />
                <DevSwitch
                  label={t('toolbox.maskCustomIgnoreCase')}
                  checked={!!resolvedOptions.customIgnoreCase}
                  onChange={(customIgnoreCase) => update({ ...resolvedOptions, customIgnoreCase })}
                />
              </>
            )}
          </DevGroup>
          <DevSwitch
            label={t('toolbox.maskKeepDraft')}
            checked={keepDraft}
            onChange={setKeepDraft}
          />
          <p className="tx-note">{t('toolbox.maskNotice')}</p>
          {hits && (
            <DevGroup title={t('toolbox.maskHitStats')} icon="activity">
              <div className="tx-mask-hits">
                <span className="tx-mask-hit is-total">
                  <small>{t('toolbox.maskHitTotal')}</small>
                  <b>{hits ? Object.values(hits).reduce((a, b) => a + b, 0) : 0}</b>
                </span>
                {hitEntries.length === 0 ? (
                  <span className="tx-mask-hit-empty">{t('toolbox.maskNoHits')}</span>
                ) : (
                  hitEntries.map((key) => (
                    <span key={key} className="tx-mask-hit">
                      <small>{hitLabels[key]}</small>
                      <b>{hits[key]}</b>
                    </span>
                  ))
                )}
              </div>
            </DevGroup>
          )}
        </>
      }
    >
      <InputCard
        value={text}
        set={setText}
        sample={
          json
            ? '{"user":{"phone":"13800000000","email":"demo@example.com","token":"example","emp":"EMP-1024"}}'
            : '13800000000\ndemo@example.com\n11010119900101000X\n6222 0000 0000 1234\n工号 EMP-1024'
        }
      />
      <Output
        value={output}
        error={run.error}
        sub={hits ? t('toolbox.maskHitSummary', { n: Object.values(hits).reduce((a, b) => a + b, 0) }) : undefined}
        filename={json ? 'keyper-masked.json' : 'keyper-masked.txt'}
        mime={json ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8'}
        sendTargets={sendTargets}
      />
    </Workbench>
  )
}