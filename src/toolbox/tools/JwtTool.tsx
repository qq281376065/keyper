import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { formatDateTime, highlightJsonHtml, parseJwt } from './dev/utils'

type SampleKind = 'valid' | 'expired'
type CopyKind = 'header' | 'payload' | 'signature'

const SIGNATURES: Record<SampleKind, string> = {
  valid: 'q8Z1mN3xR7tV2kL9pW4sY6bC0dF5gH1jK8nP2rT7vX9zA3e',
  expired: 'm2Q7xP9tK4vR1sN6yB8cD3fG0hJ5kW2pL7uM1nX4zT9aE6q',
}

function b64urlEncode(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj))
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function makeToken(kind: SampleKind): string {
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'RS256', typ: 'JWT', kid: 'keyper-2026-12' }
  const payload =
    kind === 'expired'
      ? {
          sub: 'usr_8f3a91',
          name: 'Keyper Demo',
          role: 'admin',
          org: 'Keyper Lab',
          iat: now - 7500,
          exp: now - 1800,
          jti: 'tok_4d9b2e',
        }
      : {
          sub: 'usr_8f3a91',
          name: 'Keyper Demo',
          role: 'admin',
          org: 'Keyper Lab',
          iat: now - 600,
          nbf: now - 600,
          exp: now + 3540,
          scopes: ['read', 'write'],
          jti: 'tok_7c1e',
        }
  return `${b64urlEncode(header)}.${b64urlEncode(payload)}.${SIGNATURES[kind]}`
}

function duration(sec: number): string {
  const s = Math.max(0, Math.floor(Math.abs(sec)))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`
}

function segFlex(len: number, min: number, max: number): string {
  const weight = Math.min(Math.max(len || 0, min), max)
  return `${weight} 1 0`
}

export function JwtTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [input, setInput] = useState('')
  const [copied, setCopied] = useState<CopyKind | null>(null)

  const parsed = useMemo(() => parseJwt(input), [input])
  const isEmpty = !!parsed.empty
  const now = Date.now() / 1000

  const headerObj =
    !parsed.headerErr &&
    parsed.header &&
    typeof parsed.header === 'object' &&
    !Array.isArray(parsed.header)
      ? (parsed.header as Record<string, unknown>)
      : null
  const payloadObj = !parsed.payloadErr && parsed.payload ? parsed.payload : null
  const hasHeader = !!headerObj
  const hasPayload = !!payloadObj

  const alg = typeof headerObj?.alg === 'string' ? headerObj.alg : ''
  const typ = typeof headerObj?.typ === 'string' ? headerObj.typ : ''
  const sub = payloadObj && payloadObj.sub != null ? String(payloadObj.sub) : ''

  const exp = payloadObj && typeof payloadObj.exp === 'number' ? payloadObj.exp : null
  const nbf = payloadObj && typeof payloadObj.nbf === 'number' ? payloadObj.nbf : null
  const iat = payloadObj && typeof payloadObj.iat === 'number' ? payloadObj.iat : null
  const expired = exp !== null && now > exp
  const notYet = nbf !== null && now < nbf
  const valid = hasHeader && hasPayload && !expired && !notYet

  const errorText = isEmpty
    ? ''
    : parsed.invalid === 'short'
      ? t('toolbox.jwtErrShort')
      : parsed.invalid === 'many'
        ? t('toolbox.jwtErrMany')
        : parsed.headerErr
          ? t('toolbox.jwtErrHeader')
          : parsed.payloadErr
            ? t('toolbox.jwtErrPayload')
            : ''

  let statusTone = ''
  let statusBadge = ''
  let statusTitle = ''
  let statusSub = ''
  let statusIcon: DialogIconName = 'key'
  let statusCard = ''

  if (isEmpty) {
    statusTone = ' is-idle'
    statusBadge = t('toolbox.jwtBadgeIdle')
    statusTitle = t('toolbox.jwtWait')
    statusSub = t('toolbox.jwtEmpty')
    statusIcon = 'key'
    statusCard = ' is-idle'
  } else if (parsed.invalid || parsed.headerErr || parsed.payloadErr) {
    statusTone = ' is-error'
    statusBadge = t('toolbox.jwtBadgeInvalid')
    statusTitle = t('toolbox.jwtInvalid')
    statusSub = errorText
    statusIcon = 'warning'
    statusCard = ' is-error'
  } else if (expired) {
    statusTone = ' is-error'
    statusBadge = t('toolbox.jwtExpired')
    statusTitle = t('toolbox.jwtStatusExpired')
    statusSub = `${t('toolbox.jwtExpiredAgo')} ${duration(now - (exp ?? now))}`
    statusIcon = 'warning'
    statusCard = ' is-error'
  } else if (notYet) {
    statusTone = ' is-warn'
    statusBadge = t('toolbox.jwtNotYet')
    statusTitle = t('toolbox.jwtStatusNotYet')
    statusSub = t('toolbox.jwtTimeNbfPending', { d: duration((nbf ?? now) - now) })
    statusIcon = 'clock'
    statusCard = ' is-warn'
  } else if (valid) {
    statusBadge = t('toolbox.jwtBadgeValid')
    statusTitle = t('toolbox.jwtValid')
    statusSub = t('toolbox.jwtStatusValidSub')
    statusIcon = 'shield'
  }

  const claims: { key: 'iat' | 'nbf' | 'exp'; relative: string; tone: string; date: string }[] = []
  if (iat !== null) {
    claims.push({
      key: 'iat',
      relative: t('toolbox.jwtTimeIat', { d: duration(now - iat) }),
      tone: 'is-muted',
      date: formatDateTime(iat * 1000),
    })
  }
  if (nbf !== null) {
    const pending = now < nbf
    claims.push({
      key: 'nbf',
      relative: pending
        ? t('toolbox.jwtTimeNbfPending', { d: duration(nbf - now) })
        : t('toolbox.jwtTimeNbfOk'),
      tone: pending ? 'is-warn' : 'is-muted',
      date: formatDateTime(nbf * 1000),
    })
  }
  if (exp !== null) {
    const gone = now > exp
    claims.push({
      key: 'exp',
      relative: gone
        ? `${t('toolbox.jwtExpiredAgo')} ${duration(now - exp)}`
        : `${t('toolbox.jwtExpireIn')} ${duration(exp - now)}`,
      tone: gone ? 'is-error' : 'is-ok',
      date: formatDateTime(exp * 1000),
    })
  }

  const partH = parsed.parts?.[0] ?? ''
  const partP = parsed.parts?.[1] ?? ''
  const partS = parsed.parts?.[2] ?? ''
  const anatomyEmpty = !partH && !partP && !partS ? ' is-empty' : ''

  const headerText = headerObj ? JSON.stringify(headerObj, null, 2) : ''
  const payloadText = payloadObj ? JSON.stringify(payloadObj, null, 2) : ''

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const applyInput = useCallback((value: string) => {
    setInput(value)
    setCopied(null)
  }, [])

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const fillSample = useCallback(
    (kind: SampleKind) => {
      applyInput(makeToken(kind))
      focusInput()
    },
    [applyInput, focusInput],
  )

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const pasteToken = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        globalActions.notify('err', t('toolbox.pasteFailed'))
        return
      }
      applyInput(text)
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const copyOut = useCallback(
    async (kind: CopyKind, text: string) => {
      if (!text) return
      const ok = await copy(text)
      if (!ok) return
      setCopied(kind)
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(null), 1600)
    },
    [copy],
  )

  const renderPanel = (kind: 'header' | 'payload') => {
    const err = kind === 'header' ? !!parsed.headerErr : !!parsed.payloadErr
    if (isEmpty) {
      return (
        <div className="tk-jwt-empty-panel">
          <DialogIcon name="key" size={22} />
          <span>
            {kind === 'header' ? t('toolbox.jwtWaitHeader') : t('toolbox.jwtWaitPayload')}
          </span>
        </div>
      )
    }
    if (parsed.invalid || err) {
      return (
        <div className="tk-jwt-empty-panel is-err" role="alert">
          <DialogIcon name="warning" size={22} />
          <span>{errorText}</span>
        </div>
      )
    }
    const json = kind === 'header' ? headerText : payloadText
    return (
      <pre
        className="tk-jwt-code"
        dangerouslySetInnerHTML={{ __html: highlightJsonHtml(json) }}
      />
    )
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-jwt-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-jwt-side" aria-label={t('toolbox.jwt')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-jwt-side-face">
            <div className="tk-s2t-brand tk-jwt-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                <DialogIcon name="key" size={20} />
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">JWT · DECODE</span>
                <h1>{t('toolbox.jwt')}</h1>
              </div>
              <span className={`tk-jwt-badge${statusTone}`}>{statusBadge}</span>
            </div>

            <div className="tk-jwt-side-body">
              <section className="tk-jwt-side-group">
                <div className="tk-jwt-side-title">
                  <DialogIcon name="shield" size={13} />
                  <span>{t('toolbox.jwtGroupStatus')}</span>
                </div>
                <div className={`tk-jwt-status-card${statusCard}`}>
                  <span className="tk-jwt-status-ic" aria-hidden="true">
                    <DialogIcon name={statusIcon} size={17} />
                  </span>
                  <span className="tk-jwt-status-txt">
                    <strong>{statusTitle}</strong>
                    <span {...tipProps(statusSub)}>{statusSub}</span>
                  </span>
                </div>
                <div className="tk-jwt-meta-grid">
                  <span className="tk-jwt-meta-cell">
                    <small>alg</small>
                    <b {...tipProps(alg || '—')}>{alg || '—'}</b>
                  </span>
                  <span className="tk-jwt-meta-cell">
                    <small>typ</small>
                    <b {...tipProps(typ || '—')}>{typ || '—'}</b>
                  </span>
                  <span className="tk-jwt-meta-cell">
                    <small>{t('toolbox.jwtSub')}</small>
                    <b {...tipProps(sub || '—')}>{sub || '—'}</b>
                  </span>
                </div>
              </section>

              <section className="tk-jwt-side-group">
                <div className="tk-jwt-side-title">
                  <DialogIcon name="clock" size={13} />
                  <span>{t('toolbox.jwtGroupTime')}</span>
                </div>
                {claims.length ? (
                  <div className="tk-jwt-timeline">
                    {claims.map((claim) => (
                      <div key={claim.key} className={`tk-jwt-tl-item is-${claim.key}`}>
                        <span className="tk-jwt-tl-dot" aria-hidden="true" />
                        <span className="tk-jwt-tl-main">
                          <span className="tk-jwt-tl-row">
                            <code>{claim.key}</code>
                            <b className={claim.tone}>{claim.relative}</b>
                          </span>
                          <span className="tk-jwt-tl-date">{claim.date}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="tk-jwt-no-time">{t('toolbox.jwtNoTime')}</p>
                )}
              </section>

              <section className="tk-jwt-side-group">
                <div className="tk-jwt-side-title">
                  <DialogIcon name="code" size={13} />
                  <span>{t('toolbox.jwtLocalDecode')}</span>
                </div>
                <p className="tk-jwt-side-note">{t('toolbox.jwtNote')}</p>
              </section>
            </div>

            <div className="tk-s2t-side-foot tk-jwt-side-foot">
              <button type="button" className="tk-halo" onClick={() => void pasteToken()}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="import" size={14} />
                  <span>{t('toolbox.jwtPasteParse')}</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-jwt-main">
          <section className="tk-s2t-shell tk-s2t-card tk-jwt-card tk-jwt-input-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-jwt-card-face">
              <header className="tk-s2t-card-head tk-jwt-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="key" size={15} />
                </span>
                <div className="tk-jwt-card-titles">
                  <h3>{t('toolbox.jwtInputTitle')}</h3>
                  <p>{t('toolbox.jwtInputSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-jwt-actions">
                  <button
                    type="button"
                    className="tk-card-mini"
                    onClick={() => fillSample('valid')}
                  >
                    <DialogIcon name="shield" size={12} />
                    <span>{t('toolbox.jwtSampleValid')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini is-expired"
                    onClick={() => fillSample('expired')}
                  >
                    <DialogIcon name="hourglass" size={12} />
                    <span>{t('toolbox.jwtSampleExpired')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini tk-jwt-icon-btn is-danger"
                    aria-label={t('toolbox.clear')}
                    {...tipProps(t('toolbox.clear'))}
                    onClick={clearInput}
                  >
                    <DialogIcon name="trash" size={12} />
                  </button>
                </div>
              </header>

              <div className="tk-jwt-input-body">
                <textarea
                  ref={inputRef}
                  className="tk-jwt-textarea"
                  value={input}
                  onChange={(e) => applyInput(e.target.value)}
                  placeholder={t('toolbox.jwtInputPh')}
                  aria-label={t('toolbox.jwtInputTitle')}
                  spellCheck={false}
                  wrap="soft"
                  rows={3}
                />

                <div
                  className="tk-jwt-anatomy"
                  role="group"
                  aria-label={t('toolbox.jwtParts', {
                    h: partH.length,
                    p: partP.length,
                    s: partS.length,
                  })}
                >
                  <span
                    className={`tk-jwt-an-item is-header${anatomyEmpty}`}
                    style={{ flex: segFlex(partH.length, 18, 86) }}
                    {...tipProps(t('toolbox.jwtSegTitle', { name: 'Header', n: partH.length }))}
                  >
                    <span className="tk-jwt-an-dot" aria-hidden="true" />
                    <span className="tk-jwt-an-name">Header</span>
                    <span className="tk-jwt-an-val">{partH.length} chars</span>
                  </span>
                  <span
                    className={`tk-jwt-an-item is-payload${anatomyEmpty}`}
                    style={{ flex: segFlex(partP.length, 30, 168) }}
                    {...tipProps(t('toolbox.jwtSegTitle', { name: 'Payload', n: partP.length }))}
                  >
                    <span className="tk-jwt-an-dot" aria-hidden="true" />
                    <span className="tk-jwt-an-name">Payload</span>
                    <span className="tk-jwt-an-val">{partP.length} chars</span>
                  </span>
                  <span
                    className={`tk-jwt-an-item is-signature${anatomyEmpty}`}
                    style={{ flex: segFlex(partS.length, 18, 74) }}
                    {...tipProps(t('toolbox.jwtSegTitle', { name: 'Signature', n: partS.length }))}
                  >
                    <span className="tk-jwt-an-dot" aria-hidden="true" />
                    <span className="tk-jwt-an-name">Signature</span>
                    <span className="tk-jwt-an-val">{partS.length} chars</span>
                  </span>
                </div>

                <div
                  className="tk-jwt-sig-strip"
                  {...tipProps({ text: t('toolbox.jwtSigNote'), placement: 'bottom' })}
                >
                  <span className="tk-jwt-sig-label">
                    <DialogIcon name="key" size={12} />
                    <span>{t('toolbox.jwtTabSignature')}</span>
                  </span>
                  <code className="tk-jwt-sig-value" {...tipProps(partS || '—')}>
                    {partS || '—'}
                  </code>
                  <button
                    type="button"
                    className={`tk-card-mini tk-jwt-sig-copy${copied === 'signature' ? ' is-copied' : ''}`}
                    disabled={!partS}
                    onClick={() => void copyOut('signature', partS)}
                  >
                    <DialogIcon name={copied === 'signature' ? 'check' : 'copy'} size={12} />
                    <span>
                      {copied === 'signature' ? t('toolbox.copied') : t('toolbox.copy')}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <div
            className="tk-jwt-json"
            role="region"
            aria-label={t('toolbox.jwtOutputTitle')}
          >
            <section className="tk-s2t-shell tk-s2t-card tk-jwt-card tk-jwt-json-card">
              <div className="tk-s2t-face tk-s2t-card-face tk-jwt-card-face">
                <header className="tk-s2t-card-head tk-jwt-card-head">
                  <span className="tk-s2t-card-ic is-blue">
                    <DialogIcon name="code" size={15} />
                  </span>
                  <div className="tk-jwt-card-titles">
                    <h3>{t('toolbox.jwtTabHeader')}</h3>
                    <p>{t('toolbox.jwtHeaderSub')}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <button
                    type="button"
                    className={`tk-jwt-copy${copied === 'header' ? ' is-copied' : ''}`}
                    disabled={!hasHeader}
                    onClick={() => void copyOut('header', headerText)}
                  >
                    <DialogIcon name={copied === 'header' ? 'check' : 'copy'} size={13} />
                    <span>{copied === 'header' ? t('toolbox.copied') : t('toolbox.copy')}</span>
                  </button>
                </header>
                {renderPanel('header')}
                <footer className="tk-s2t-card-foot tk-jwt-card-foot">
                  <span className="tk-jwt-foot-note">
                    {hasHeader
                      ? t('toolbox.jwtHeaderMeta', { alg: alg || '—', typ: typ || '—' })
                      : t('toolbox.jwtWaitParse')}
                  </span>
                  <span className="tk-jwt-foot-note">
                    {hasHeader ? t('toolbox.jwtFieldCount', { n: Object.keys(headerObj ?? {}).length }) : ''}
                  </span>
                </footer>
              </div>
            </section>

            <section className="tk-s2t-shell tk-s2t-card tk-jwt-card tk-jwt-json-card">
              <div className="tk-s2t-face tk-s2t-card-face tk-jwt-card-face">
                <header className="tk-s2t-card-head tk-jwt-card-head">
                  <span className="tk-s2t-card-ic">
                    <DialogIcon name="list" size={15} />
                  </span>
                  <div className="tk-jwt-card-titles">
                    <h3>{t('toolbox.jwtTabPayload')}</h3>
                    <p>{t('toolbox.jwtPayloadSub')}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <button
                    type="button"
                    className={`tk-jwt-copy${copied === 'payload' ? ' is-copied' : ''}`}
                    disabled={!hasPayload}
                    onClick={() => void copyOut('payload', payloadText)}
                  >
                    <DialogIcon name={copied === 'payload' ? 'check' : 'copy'} size={13} />
                    <span>{copied === 'payload' ? t('toolbox.copied') : t('toolbox.copy')}</span>
                  </button>
                </header>
                {renderPanel('payload')}
                <footer className="tk-s2t-card-foot tk-jwt-card-foot">
                  <span className="tk-jwt-foot-note">
                    {hasPayload
                      ? t('toolbox.jwtClaimCount', { n: Object.keys(payloadObj ?? {}).length })
                      : t('toolbox.jwtWaitParse')}
                  </span>
                  <span className="tk-jwt-foot-note">
                    {hasPayload
                      ? claims.length
                        ? t('toolbox.jwtHasTime')
                        : t('toolbox.jwtNoTimeShort')
                      : ''}
                  </span>
                </footer>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}