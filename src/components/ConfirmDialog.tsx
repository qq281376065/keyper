import { useEffect, useId, useMemo, useState } from 'react'
import { parse, stringify } from 'lossless-json'
import { fmtLocal, isNonTimeField, localParts, offsetText, pad, unixMillis } from '@/utils/timestamp'
import { ConfirmIllustration } from '@/components/ConfirmIllustration'
import { ConnectionTarget } from '@/components/ConnectionEnvBadge'
import { tipProps } from '@/components/tip'
import { copyText } from '@/utils/clipboard'
import { DialogShell } from '@/components/DialogShell'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n, type MsgKey } from '@/i18n'
import { globalHolder } from '@/store/global'
import { useRedis, type ConfirmRequest } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'

const scenes = {
  delete: { label: 'common.delete', icon: 'trash' },
  field: { label: 'common.delete', icon: 'trash' },
  favorites: { label: 'favorites.title', icon: 'star' },
  command: { label: 'confirm.highRisk', icon: 'terminal' },
  exit: { label: 'app.quit', icon: 'power' },
  export: { label: 'confirm.sensitive', icon: 'export' },
} as const satisfies Record<ConfirmRequest['scene'], { label: MsgKey; icon: DialogIconName }>

// 只处理完整的小型容器，限制缩进引起的体积膨胀。解析异常保留原文。
function formatPreview(text: string) {
  if (text.length > 65536 || !/^\s*[\[{]/.test(text)) return
  if (text.split(/[\[{]/, 258).length > 257) return
  try {
    return stringify(parse(text), null, 2)
  } catch {
    return
  }
}

function LocalTime({ value }: { value: string }) {
  const { t } = useI18n()
  const ms = unixMillis(value)
  if (ms === null) return null
  const offset = offsetText(localParts(ms).offset)
  return (
    <span className="confirm-local-time mono" {...tipProps(t('toolbox.tsLocalTime') + ' · ' + offset)}>
      <DialogIcon name="clock" size={13} />
      {fmtLocal(ms)}{value.length === 13 && '.' + pad(ms % 1000, 3)} {offset}
    </span>
  )
}

function FriendlyTtl({ seconds }: { seconds: number }) {
  const { locale, t } = useI18n()
  if (seconds < 0) return t(seconds === -1 ? 'common.noExpiration' : 'ttl.expired')
  let rest = seconds
  const parts = []
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const) {
    const amount = Math.floor(rest / size)
    rest %= size
    if (!amount && (size > 1 || parts.length)) continue
    parts.push(new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(amount))
    if (parts.length === 2) break
  }
  return <span {...tipProps(t('session.seconds', { seconds }))}>{parts.join(locale.startsWith('zh') ? '' : ' ')}</span>
}

// 折叠仅影响显示。复制、展开和实际操作都保留完整原文，包括换行和首尾空白。
function ConfirmText({ text, member, plain, hashField }: {
  text: string; member?: string; plain?: boolean; hashField?: string
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState<boolean | null>(null)
  const id = useId()
  const [raw, setRaw] = useState(false)
  const formatted = useMemo(() => plain ? undefined : formatPreview(text), [text, plain])
  const display = raw || !formatted ? text : formatted
  useEffect(() => {
    if (copied === null) return
    const timer = window.setTimeout(() => setCopied(null), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])
  const short = display.slice(0, 120).replace(/[\uD800-\uDBFF]$/, '').split('\n', 4).join('\n')
  const long = display.length > short.length
  const Tag = member === undefined ? 'pre' : 'span'

  async function copyMember() {
    if (member === undefined) return
    setCopied(await copyText(member))
  }

  return (
    <div className={member === undefined ? 'confirm-text' : 'confirm-member'}>
      <Tag id={id} className={`preview-text mono${expanded ? ' expanded' : ''}`}>
        {long && !expanded ? short + '…' : display}
      </Tag>
      {!plain && !(hashField && isNonTimeField(hashField)) && <LocalTime value={text} />}
      {formatted && (
        <button type="button" className="confirm-link format-toggle" aria-controls={id}
          onClick={() => { setRaw(!raw); setExpanded(false) }}>
          {raw ? 'JSON' : t('valueFormats.raw')}
        </button>
      )}
      {long && (
        <button type="button" className="confirm-link" aria-controls={id}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <DialogIcon name="chevron-down" size={12} />
          {expanded ? t('connectionSidebar.collapse') : t('confirm.expand')}
        </button>
      )}
      {member !== undefined && (
        <button type="button" className="confirm-link copy-member" onClick={copyMember}
          aria-label={t('confirm.copyFull')} {...tipProps(t('confirm.copyFull'))}>
          <DialogIcon name={copied ? 'check' : 'copy'} size={13} />
          {long && t('confirm.copyFull')}
        </button>
      )}
      {copied !== null && (
        <span className="copy-result" role="status">
          {copied ? t('toolbox.copied') : t('common.copyFailedCheckClipboardPermissions')}
        </span>
      )}
    </div>
  )
}

function ConfirmPreview({ preview }: { preview: NonNullable<ConfirmRequest['preview']> }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const limit = 6
  const items = 'items' in preview ? preview.items : null
  const remaining = items ? items.length - limit : 0
  return (
    <div className="preview">
      <div className="preview-label">
        {preview.label}
        {items && <span className="mono">{items.length}</span>}
        {remaining > 0 && (
          <button type="button" className="confirm-link" aria-expanded={expanded}
            aria-controls={id} onClick={() => setExpanded(!expanded)}>
            <DialogIcon name="chevron-down" size={12} />
            {expanded ? t('connectionSidebar.collapse') : t('confirm.remaining', { count: remaining })}
          </button>
        )}
        {'truncated' in preview && preview.truncated && <span className="truncated">{t('common.truncated')}</span>}
      </div>
      {'items' in preview ? (
        <ol id={id} className={`preview-text mono${expanded ? ' expanded' : ''}`}>
          {(expanded ? preview.items : preview.items.slice(0, limit)).map((item, index) => (
            <li key={index}>{typeof item === 'string' ? item : (
              <><strong>{item.name}</strong><span className="confirm-endpoint">{item.detail}</span></>
            )}</li>
          ))}
        </ol>
      ) : <ConfirmText text={preview.text} hashField={preview.hashField} plain={preview.truncated} />}
    </div>
  )
}

function DetailValue({ item }: { item: NonNullable<ConfirmRequest['details']>[number] }) {
  if (item.member !== undefined) return <ConfirmText member={item.member} text={item.value} />
  if (item.copyable) return <ConfirmText member={item.value} text={item.value} plain />
  if (item.keyType) return <span className={`data-tag type-${item.value}`}>{item.value}</span>
  if (item.ttlSeconds !== undefined) return <FriendlyTtl seconds={item.ttlSeconds} />
  if (item.timestamp) return <>{item.value}<LocalTime value={item.value} /></>
  if (item.change) return (
    <span className="count-change">
      {item.change[0]}<DialogIcon name="arrow-right" size={14} /><b>{item.change[1]}</b>
    </span>
  )
  return item.value
}

export function ConfirmDialog() {
  const { state, resolveConfirm } = useRedis()
  useObservable(globalHolder)
  const { t } = useI18n()
  // 关闭时保留当前内容，直到 Radix 的退出过渡结束。
  const active = state.confirm
  const [leaving, setLeaving] = useState<typeof active>(null)
  const request = active ?? leaving
  // 将短语绑定到本次请求。即使两次请求连续到达，也不能复用上一次的输入。
  const [input, setInput] = useState<{ owner: number; value: string } | null>(null)
  useEffect(() => {
    if (!leaving || active) return
    const timer = window.setTimeout(() => {
      setLeaving(null)
      setInput((current) => current?.owner === leaving.requestId ? null : current)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [active, leaving])

  if (!request) return null

  const { requestId, scene, requirePhrase, preview, details } = request
  const { label, icon } = scenes[scene]
  const phrase = input?.owner === requestId ? input.value : ''
  const typed = Array.from(phrase.trim())
  const expected = Array.from(requirePhrase ?? '')
  const matched = !requirePhrase || phrase.trim() === requirePhrase
  const mismatch = !matched && !requirePhrase?.startsWith(phrase.trim())
  const [before, after] = t('confirm.phrase').split('{phrase}')

  function close(accepted: boolean) {
    if (!request || request !== state.confirm || request.executing || (accepted && !matched)) return
    setLeaving(request)
    void resolveConfirm(accepted, requestId, phrase)
  }

  return (
    <DialogShell
      key={requestId}
      open={!!active}
      busy={request.executing}
      icon={icon}
      title={request.title}
      description={request.description ?? t('common.reviewFollowingActionCannotUndone')}
      className={`confirm-dialog s-confirm-dialog scene-${scene}${request.compact ? ' compact' : ''}`}
      closeOnOverlay
      onClose={() => close(false)}
      notice={
        <div className="side-art" aria-hidden="true">
          <ConfirmIllustration scene={scene} />
          <span>{t(label)}</span>
          <DialogIcon className="brandmark" name="key" size={24} />
        </div>
      }
      footer={
        <>
          {request.warning && (
            <div className="confirm-warning" role="status">
              <DialogIcon name={scene === 'exit' ? 'info' : 'warning'} size={15} />
              <span>{request.warning}</span>
            </div>
          )}
          <Button type="button" variant="ghost" className="foot-btn foot-quiet" disabled={request.executing} onClick={() => close(false)}>
            <DialogIcon name="cancel" size={12} />
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            className={`foot-btn confirm-btn${request.danger ? ' is-danger' : ' foot-primary'}`}
            disabled={request.executing || !matched}
            onClick={() => close(true)}
          >
            {request.executing ? <span className="confirm-spinner" aria-hidden="true" /> : <DialogIcon name={icon} size={14} />}
            {request.executing ? t('confirm.executing') : request.confirmText ?? t('common.ok')}
          </Button>
        </>
      }
    >
      {request.connection && <ConnectionTarget connection={request.connection} db={request.target?.db} />}
      {!!request.productionCount && (
        <div className="s-connection-target is-production">
          <strong className="production-note">
            <DialogIcon name="shield" size={13} />{t('confirm.productionCount', { count: request.productionCount })}
          </strong>
        </div>
      )}
      {request.scope && (
        <div className="confirm-scope">
          <DialogIcon name="shield" size={14} />{t('confirm.scope')}<b>{request.scope}</b>
        </div>
      )}
      <p className="message">{request.message}</p>
      {details?.length ? (
        <dl className="details">
          {details.map((item, index) => (
            <div key={index}>
              <dt>{item.label}</dt>
              <dd className={`${item.mono ? 'mono ' : ''}${item.tone ?? 'normal'}`}>
                <DetailValue item={item} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {preview && <ConfirmPreview preview={preview} />}
      {requirePhrase && (
        <label className="phrase-box">
          <span className="phrase-hint">{before}<code>{expected.map((char, index) => (
            <span key={index} className={index === typed.length ? 'next' : index > typed.length ? undefined
              : typed[index] === char ? 'correct' : 'wrong'}>{char}</span>
          ))}</code>{after}</span>
          <span className={`phrase${matched ? ' matched' : ''}`}>
            <DialogIcon name="lock" size={14} />
            <Input
              disabled={request.executing}
              value={phrase}
              onChange={(event) => setInput({ owner: requestId, value: event.target.value })}
              className="mono phrase-input"
              placeholder={requirePhrase}
              aria-label={t('confirm.phrase', { phrase: requirePhrase })}
              aria-invalid={mismatch}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              onKeyUp={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) close(true)
              }}
            />
            <span className="phrase-progress" aria-live="polite">
              {matched ? <span role="img" aria-label={t('confirm.matched')}><DialogIcon name="check" size={15} /></span>
                : mismatch ? t('confirm.mismatch') : `${typed.length} / ${expected.length}`}
            </span>
          </span>
        </label>
      )}
    </DialogShell>
  )
}

export default ConfirmDialog
