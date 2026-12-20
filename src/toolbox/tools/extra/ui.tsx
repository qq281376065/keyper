import { type ReactNode, type InputHTMLAttributes } from 'react'
import { useI18n } from '@/i18n'
import { TOOLBOX_TOOLS } from '../../tools'
import {
  DevApp,
  DevCard,
  DevClearButton,
  DevCopyButton,
  DevField,
  DevSampleButton,
  DevSide,
  DevStatus,
} from '../dev/ui'
import './extra.css'

export function Workbench({
  id,
  mark,
  caption,
  settings,
  children,
  foot,
}: {
  id: string
  mark: string
  caption: string
  settings: ReactNode
  children: ReactNode
  foot?: ReactNode
}) {
  const { t } = useI18n()
  const tool = TOOLBOX_TOOLS.find((tool) => tool.id === id)!
  return (
    <DevApp className="tk-extra">
      <DevSide mark={mark} kicker={caption} title={t(tool.label)} foot={foot}>
        <p className="tx-note">{t(tool.desc)}</p>
        {settings}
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
}: {
  value: string
  set: (text: string) => void
  sample?: string
  title?: string
  placeholder?: string
  tools?: ReactNode
}) {
  const { t } = useI18n()
  const name = title ?? t('toolbox.inputText')
  return (
    <DevCard
      icon="edit"
      title={name}
      tools={
        <>
          {tools}
          {sample && <DevSampleButton onClick={() => set(sample)} />}
          <DevClearButton disabled={!value} onClick={() => set('')} />
        </>
      }
    >
      <textarea
        className="tx-editor"
        aria-label={name}
        value={value}
        placeholder={placeholder ?? t('toolbox.inputHint')}
        onChange={(e) => set(e.target.value)}
        spellCheck={false}
      />
    </DevCard>
  )
}

export function Output({
  value,
  error,
  title,
  sub,
  tools,
}: {
  value: string
  error?: string
  title?: string
  sub?: string
  tools?: ReactNode
}) {
  const { t } = useI18n()
  const name = title ?? t('toolbox.resultText')
  return (
    <DevCard
      icon="document"
      title={name}
      sub={sub}
      tone="out"
      tools={
        <>
          {tools}
          <DevCopyButton value={error ? '' : value} />
        </>
      }
    >
      {error ? (
        <DevStatus kind="err">{error}</DevStatus>
      ) : (
        <textarea aria-label={name} className="tx-editor" value={value} readOnly spellCheck={false} />
      )}
    </DevCard>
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
  const a = lists ? 'A' : t('toolbox.beforeText'),
    b = lists ? 'B' : t('toolbox.afterText')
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
        {[a, b].map((name, i) => (
          <label key={name}>
            {name}
            <textarea
              className="tx-editor"
              value={i ? right : left}
              placeholder={samples[i]}
              onChange={(e) => (i ? setRight : setLeft)(e.target.value)}
              spellCheck={false}
            />
          </label>
        ))}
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
