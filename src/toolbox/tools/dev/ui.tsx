import { useCallback, useRef } from 'react'
import type { ReactNode } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from '../common'
import { TEXT_FILE_ACCEPT, TEXT_FILE_MAX_BYTES, downloadText, readTextFile } from '../common'
import { sendToTool, type ToolTargetId } from '../bridge'

export function DevApp({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className="tk-scroll">
      <div className={`tk-wrap tk-s2t-app tk-dt-app ${className}`}>{children}</div>
    </div>
  )
}

export function DevSide({
  mark,
  kicker,
  title,
  children,
  foot,
}: {
  mark: string
  kicker: string
  title: string
  children: ReactNode
  foot?: ReactNode
}) {
  return (
    <aside className="tk-s2t-shell tk-s2t-side tk-dt-side">
      <div className="tk-s2t-face tk-s2t-side-face tk-dt-side-face">
        <div className="tk-s2t-brand">
          <span className="tk-s2t-mark">{mark}</span>
          <div className="tk-s2t-brand-text">
            <span className="tk-s2t-kicker">{kicker}</span>
            <h1>{title}</h1>
          </div>
        </div>
        <div className="tk-dt-side-body">{children}</div>
        {foot ? <div className="tk-s2t-side-foot">{foot}</div> : null}
      </div>
    </aside>
  )
}

export function DevGroup({
  title,
  icon,
  em,
  children,
}: {
  title: string
  icon?: DialogIconName
  em?: string
  children: ReactNode
}) {
  return (
    <section className="tk-s2t-group tk-dt-group">
      <div className="tk-s2t-glabel">
        {icon ? <DialogIcon name={icon} size={12} /> : null}
        <span>{title}</span>
        {em ? <em>{em}</em> : null}
      </div>
      {children}
    </section>
  )
}

export function DevCard({
  icon,
  title,
  sub,
  tools,
  children,
  foot,
  className = '',
  tone = '',
}: {
  icon: DialogIconName
  title: string
  sub?: string
  tools?: ReactNode
  children: ReactNode
  foot?: ReactNode
  className?: string
  tone?: 'out' | ''
}) {
  return (
    <section className={`tk-s2t-shell tk-s2t-card tk-dt-card ${className}`}>
      <div className="tk-s2t-face tk-s2t-card-face">
        <header className="tk-s2t-card-head tk-dt-card-head">
          <span className={`tk-s2t-card-ic${tone === 'out' ? ' is-out' : ''}`}>
            <DialogIcon name={icon} size={14} />
          </span>
          <div className="tk-dt-card-titles">
            <h3>{title}</h3>
            {sub ? <p>{sub}</p> : null}
          </div>
          <span className="tk-s2t-grow" />
          {tools ? <div className="tk-dt-card-tools">{tools}</div> : null}
        </header>
        <div className="tk-dt-card-body">{children}</div>
        {foot ? <footer className="tk-s2t-card-foot tk-dt-card-foot">{foot}</footer> : null}
      </div>
    </section>
  )
}

export function DevSeg<T extends string>({
  options,
  value,
  onChange,
  columns,
  ariaLabel,
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  columns?: number
  ariaLabel?: string
}) {
  return (
    <div
      className="tk-dt-seg"
      role="group"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'on' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function DevSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}) {
  return (
    <label className="tk-s2t-check tk-dt-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="tk-s2t-switch" />
      <span className="tk-s2t-check-text">{label}</span>
    </label>
  )
}

export function DevField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="tk-dt-field">
      <span className="tk-dt-field-label">
        <span>{label}</span>
        {hint ? <em>{hint}</em> : null}
      </span>
      {children}
    </label>
  )
}

export function DevHaloButton({
  label,
  onClick,
  icon = 'bolt',
  arrow = 'arrow-right',
  disabled = false,
}: {
  label: string
  onClick: () => void
  icon?: DialogIconName
  arrow?: DialogIconName | null
  disabled?: boolean
}) {
  return (
    <button type="button" className="tk-halo" onClick={onClick} disabled={disabled}>
      <span className="tk-halo-layer" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="tk-halo-face">
        <DialogIcon name={icon} size={14} />
        <span>{label}</span>
        {arrow ? <DialogIcon name={arrow} size={14} /> : null}
      </span>
    </button>
  )
}

export function DevCopyButton({
  value,
  label,
  disabled = false,
  className = '',
}: {
  value: string
  label?: string
  disabled?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const copy = useToastCopy()
  const onCopy = useCallback(() => {
    void copy(value)
  }, [copy, value])
  const text = label ?? t('toolbox.copy')
  return (
    <button
      type="button"
      className={`tk-card-mini ${className}`}
      disabled={disabled || !value}
      onClick={onCopy}
    >
      <DialogIcon name="copy" size={12} />
      {label !== '' ? <span>{text}</span> : null}
    </button>
  )
}

export function DevClearButton({
  onClick,
  label,
  disabled = false,
}: {
  onClick: () => void
  label?: string
  disabled?: boolean
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="tk-card-mini is-danger"
      onClick={onClick}
      disabled={disabled}
    >
      <DialogIcon name="trash" size={12} />
      <span>{label ?? t('toolbox.clear')}</span>
    </button>
  )
}

export function DevSampleButton({ onClick, label }: { onClick: () => void; label?: string }) {
  const { t } = useI18n()
  return (
    <button type="button" className="tk-card-mini" onClick={onClick}>
      <DialogIcon name="bolt" size={12} />
      <span>{label ?? t('toolbox.devSample')}</span>
    </button>
  )
}

export function DevPasteButton({
  onText,
  label,
  disabled = false,
}: {
  onText: (text: string) => void
  label?: string
  disabled?: boolean
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="tk-card-mini"
      disabled={disabled}
      onClick={() => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
        if (!clipboard?.readText) {
          globalActions.notify('err', t('toolbox.pasteFailed'))
          return
        }
        void clipboard
          .readText()
          .then((text) => onText(text || ''))
          .catch(() => {
            globalActions.notify('err', t('toolbox.pasteFailed'))
          })
      }}
    >
      <DialogIcon name="import" size={12} />
      <span>{label ?? t('toolbox.paste')}</span>
    </button>
  )
}

export function DevFileButton({
  onText,
  label,
  disabled = false,
  accept = TEXT_FILE_ACCEPT,
  maxBytes = TEXT_FILE_MAX_BYTES,
}: {
  onText: (text: string, file: File) => void
  label?: string
  disabled?: boolean
  accept?: string
  maxBytes?: number
}) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const pick = useCallback(() => inputRef.current?.click(), [])
  return (
    <>
      <button type="button" className="tk-card-mini" disabled={disabled} onClick={pick}>
        <DialogIcon name="export" size={12} />
        <span>{label ?? t('toolbox.importFile')}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          void readTextFile(file, maxBytes).then((result) => {
            if (result.ok) onText(result.text, file)
            else if (result.error === 'tooLarge')
              globalActions.notify('err', t('toolbox.fileTooLarge', { n: Math.round(maxBytes / 1024 / 1024) }))
            else if (result.error === 'empty') globalActions.notify('err', t('toolbox.fileEmpty'))
            else globalActions.notify('err', t('toolbox.fileReadFailed'))
          })
        }}
      />
    </>
  )
}

export function DevDownloadButton({
  value,
  filename,
  mime = 'text/plain;charset=utf-8',
  label,
  disabled = false,
  className = '',
}: {
  value: string
  filename: string
  mime?: string
  label?: string
  disabled?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const text = label ?? t('toolbox.exportFile')
  return (
    <button
      type="button"
      className={`tk-card-mini ${className}`}
      disabled={disabled || !value}
      onClick={() => {
        const ok = downloadText(filename, value, mime)
        if (ok) globalActions.notify('ok', t('toolbox.downloaded', { name: filename }))
        else globalActions.notify('err', t('toolbox.downloadFailed'))
      }}
    >
      <DialogIcon name="export" size={12} />
      <span>{text}</span>
    </button>
  )
}

export function DevSendMenu({
  value,
  targets,
  disabled = false,
  label,
}: {
  value: string
  targets: { id: ToolTargetId; label: string; value?: string }[]
  disabled?: boolean
  label?: string
}) {
  const { t } = useI18n()
  const detailsRef = useRef<HTMLDetailsElement | null>(null)
  const placeMenu = (details: HTMLDetailsElement) => {
    const menu = details.querySelector<HTMLElement>('.tk-sendto-menu')
    if (!menu) return
    const rect = details.getBoundingClientRect()
    const scroller = details.closest('.tk-scroll')?.getBoundingClientRect()
    const menuHeight = menu.offsetHeight || 108
    const below = Math.min(window.innerHeight, scroller?.bottom ?? window.innerHeight) - rect.bottom
    const above = rect.top - (scroller?.top ?? 0)
    details.classList.toggle('is-up', below < menuHeight + 12 && above > below)
  }
  return (
    <details
      ref={detailsRef}
      className="tk-sendto"
      onToggle={(e) => {
        const details = e.currentTarget
        if (details.open) placeMenu(details)
        else details.classList.remove('is-up')
      }}
    >
      <summary className="tk-card-mini" aria-disabled={disabled || !value}>
        <DialogIcon name="transfer" size={12} />
        <span>{label ?? t('toolbox.sendTo')}</span>
        <DialogIcon name="chevron-down" size={10} />
      </summary>
      <div className="tk-sendto-menu" role="menu">
        {targets.map((target) => {
          const sendValue = target.value ?? value
          return (
            <button
              key={target.id}
              type="button"
              role="menuitem"
              disabled={disabled || !sendValue}
              onClick={() => {
                if (!sendValue) return
                if (sendToTool(target.id, sendValue)) {
                  globalActions.notify('ok', t('toolbox.sentTo', { name: target.label }))
                }
                detailsRef.current?.removeAttribute('open')
              }}
            >
              <span>{target.label}</span>
              <DialogIcon name="arrow-right" size={11} />
            </button>
          )
        })}
      </div>
    </details>
  )
}

export function DevStatus({
  kind = 'info',
  children,
}: {
  kind?: 'ok' | 'err' | 'info'
  children: ReactNode
}) {
  return (
    <span className={`tk-dt-status is-${kind}`} role={kind === 'err' ? 'alert' : 'status'}>
      <i aria-hidden="true" />
      <span>{children}</span>
    </span>
  )
}

export function DevStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="tk-dt-stat">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  )
}