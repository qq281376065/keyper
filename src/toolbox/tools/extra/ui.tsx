import { useRef, type InputHTMLAttributes, type ReactNode, type RefObject } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { TOOLBOX_TOOLS } from '../../tools'
import type { ToolTargetId } from '../bridge'
import {
  TEXT_FILE_ACCEPT,
  TEXT_FILE_MAX_BYTES,
  readTextFile,
  useTextDrop,
} from '../common'
import type { HistoryItem } from '../useToolStorage'
import {
  DevApp,
  DevCard,
  DevClearButton,
  DevCopyButton,
  DevDownloadButton,
  DevField,
  DevFileButton,
  DevPasteButton,
  DevSampleButton,
  DevSendMenu,
  DevSide,
  DevStatus,
} from '../dev/ui'
import './extra.css'

export type SendTarget = { id: ToolTargetId; label: string }

export function Workbench({
  id,
  mark,
  caption,
  settings,
  children,
  foot,
  history,
}: {
  id: string
  mark: string
  caption: string
  settings: ReactNode
  children: ReactNode
  foot?: ReactNode
  history?: ReactNode
}) {
  const { t } = useI18n()
  const tool = TOOLBOX_TOOLS.find((tool) => tool.id === id)!
  return (
    <DevApp className="tk-extra">
      <DevSide mark={mark} kicker={caption} title={t(tool.label)} foot={foot}>
        <p className="tx-note">{t(tool.desc)}</p>
        {settings}
        {history}
      </DevSide>
      <main className="tk-dt-main">{children}</main>
    </DevApp>
  )
}

export function Field({
  label,
  value,
  set,
  hint,
  ...props
}: {
  label: string
  value: string
  set: (text: string) => void
  hint?: string
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <DevField label={label} hint={hint}>
      <input
        className="tk-dt-input tk-dt-mono"
        value={value}
        onChange={(e) => set(e.target.value)}
        spellCheck={false}
        {...props}
      />
    </DevField>
  )
}

export function InputCard({
  value,
  set,
  sample,
  title,
  placeholder,
  tools,
  textareaRef,
  onSample,
  fileName,
}: {
  value: string
  set: (text: string) => void
  sample?: string
  title?: string
  placeholder?: string
  tools?: ReactNode
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  onSample?: () => void
  fileName?: string
}) {
  const { t } = useI18n()
  const name = title ?? t('toolbox.inputText')
  const drop = useTextDrop(
    (text, file) => {
      set(text)
      globalActions.notify('ok', t('toolbox.fileImported', { name: file.name }))
    },
    {
      onError: (kind) => {
        if (kind === 'tooLarge')
          globalActions.notify('err', t('toolbox.fileTooLarge', { n: Math.round(TEXT_FILE_MAX_BYTES / 1024 / 1024) }))
        else if (kind === 'empty') globalActions.notify('err', t('toolbox.fileEmpty'))
        else globalActions.notify('err', t('toolbox.fileReadFailed'))
      },
    },
  )
  return (
    <DevCard
      icon="edit"
      title={name}
      sub={fileName}
      tools={
        <>
          {tools}
          <DevPasteButton onText={(text) => set(text)} />
          <DevFileButton
            onText={(text, file) => {
              set(text)
              globalActions.notify('ok', t('toolbox.fileImported', { name: file.name }))
            }}
          />
          {sample !== undefined && (
            <DevSampleButton
              onClick={() => {
                set(sample)
                onSample?.()
              }}
            />
          )}
          <DevClearButton disabled={!value} onClick={() => set('')} />
        </>
      }
    >
      <div className={`tx-dropwrap${drop.dragging ? ' is-dragging' : ''}`} {...drop.bind}>
        <textarea
          ref={textareaRef}
          className="tx-editor"
          aria-label={name}
          value={value}
          placeholder={placeholder ?? t('toolbox.dropOrTypeHint')}
          onChange={(e) => set(e.target.value)}
          spellCheck={false}
        />
        {drop.dragging && (
          <div className="tx-dropmask" aria-hidden="true">
            <DialogIcon name="import" size={16} />
            <span>{t('toolbox.dropFileHere')}</span>
          </div>
        )}
      </div>
    </DevCard>
  )
}

export function Output({
  value,
  error,
  title,
  sub,
  tools,
  filename,
  mime,
  sendTargets,
  errorNode,
}: {
  value: string
  error?: string
  title?: string
  sub?: string
  tools?: ReactNode
  filename?: string
  mime?: string
  sendTargets?: SendTarget[]
  errorNode?: ReactNode
}) {
  const { t } = useI18n()
  const name = title ?? t('toolbox.resultText')
  const downloadName = filename ?? 'keyper-output.txt'
  return (
    <DevCard
      icon="document"
      title={name}
      sub={sub}
      tone="out"
      tools={
        <>
          {tools}
          {sendTargets && sendTargets.length > 0 && (
            <DevSendMenu value={error ? '' : value} targets={sendTargets} disabled={!!error} />
          )}
          <DevDownloadButton value={error ? '' : value} filename={downloadName} mime={mime} />
          <DevCopyButton value={error ? '' : value} />
        </>
      }
    >
      {error ? (
        <>
          <DevStatus kind="err">{error}</DevStatus>
          {errorNode}
        </>
      ) : (
        <textarea aria-label={name} className="tx-editor" value={value} readOnly spellCheck={false} />
      )}
    </DevCard>
  )
}

function PairField({
  name,
  value,
  placeholder,
  onChange,
}: {
  name: string
  value: string
  placeholder: string
  onChange: (text: string) => void
}) {
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const drop = useTextDrop((text) => onChange(text), {
    onError: (kind) => {
      if (kind === 'tooLarge')
        globalActions.notify('err', t('toolbox.fileTooLarge', { n: Math.round(TEXT_FILE_MAX_BYTES / 1024 / 1024) }))
      else if (kind === 'empty') globalActions.notify('err', t('toolbox.fileEmpty'))
      else globalActions.notify('err', t('toolbox.fileReadFailed'))
    },
  })
  return (
    <label className="tx-pair-field">
      <span className="tx-pair-head">
        <span>{name}</span>
        <span className="tx-pair-acts">
          <button
            type="button"
            className="tk-pair-mini"
            aria-label={t('toolbox.paste')}
            onClick={(event) => {
              event.preventDefault()
              const clipboard = navigator.clipboard
              if (!clipboard?.readText) {
                globalActions.notify('err', t('toolbox.pasteFailed'))
                return
              }
              void clipboard
                .readText()
                .then((text) => onChange(text || ''))
                .catch(() => globalActions.notify('err', t('toolbox.pasteFailed')))
            }}
          >
            <DialogIcon name="import" size={11} />
          </button>
          <button
            type="button"
            className="tk-pair-mini"
            aria-label={t('toolbox.importFile')}
            onClick={(event) => {
              event.preventDefault()
              fileRef.current?.click()
            }}
          >
            <DialogIcon name="export" size={11} />
          </button>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept={TEXT_FILE_ACCEPT}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              void readTextFile(file).then((result) => {
                if (result.ok) onChange(result.text)
                else if (result.error === 'tooLarge')
                  globalActions.notify('err', t('toolbox.fileTooLarge', { n: Math.round(TEXT_FILE_MAX_BYTES / 1024 / 1024) }))
                else globalActions.notify('err', t('toolbox.fileReadFailed'))
              })
            }}
          />
        </span>
      </span>
      <span className={`tx-pair-area${drop.dragging ? ' is-dragging' : ''}`} {...drop.bind}>
        <textarea
          className="tx-editor"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
        {drop.dragging && (
          <span className="tx-dropmask" aria-hidden="true">
            <DialogIcon name="import" size={14} />
            <span>{t('toolbox.dropFileHere')}</span>
          </span>
        )}
      </span>
    </label>
  )
}

export function Pair({
  left,
  right,
  setLeft,
  setRight,
  samples,
  lists = false,
}: {
  left: string
  right: string
  setLeft: (s: string) => void
  setRight: (s: string) => void
  samples: [string, string]
  lists?: boolean
}) {
  const { t } = useI18n()
  const a = lists ? 'A' : t('toolbox.beforeText')
  const b = lists ? 'B' : t('toolbox.afterText')
  return (
    <DevCard
      icon="edit"
      title={t('toolbox.inputText')}
      tools={
        <>
          <DevSampleButton
            onClick={() => {
              setLeft(samples[0])
              setRight(samples[1])
            }}
          />
          <button
            type="button"
            className="tk-card-mini"
            onClick={() => {
              setLeft(right)
              setRight(left)
            }}
          >
            {t('toolbox.swapPair')}
          </button>
          <DevClearButton
            onClick={() => {
              setLeft('')
              setRight('')
            }}
            disabled={!left && !right}
          />
        </>
      }
    >
      <div className="tx-pair">
        <PairField name={a} value={left} placeholder={samples[0]} onChange={setLeft} />
        <PairField name={b} value={right} placeholder={samples[1]} onChange={setRight} />
      </div>
    </DevCard>
  )
}

export function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <div className="tx-rows">
      {rows.map(([label, value]) => (
        <div className="tx-row" key={label}>
          <span>{label}</span>
          <code>{value}</code>
          <DevCopyButton value={value} />
        </div>
      ))}
    </div>
  )
}

export function HistoryGroup<T>({
  items,
  onRestore,
  onClear,
}: {
  items: HistoryItem<T>[]
  onRestore: (payload: T) => void
  onClear: () => void
}) {
  const { t, locale } = useI18n()
  if (!items.length) return null
  return (
    <section className="tk-s2t-group tk-dt-group tx-history">
      <div className="tk-s2t-glabel">
        <DialogIcon name="clock" size={12} />
        <span>{t('toolbox.recentHistory')}</span>
        <em>{items.length}</em>
      </div>
      <div className="tx-history-list">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="tx-history-item"
            onClick={() => onRestore(item.payload)}
          >
            <span className="tx-history-preview">{item.preview || item.label}</span>
            <span className="tx-history-meta">
              <span>{item.label}</span>
              <time>
                {new Date(item.at).toLocaleString(locale, {
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="tx-history-clear" onClick={onClear}>
        <DialogIcon name="trash" size={11} />
        <span>{t('toolbox.clearHistory')}</span>
      </button>
    </section>
  )
}

export function makeHistoryPreview(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 64)
}