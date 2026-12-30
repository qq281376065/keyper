import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, KeyboardEvent } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { useToastCopy } from './common'
import {
  base64ToBytes,
  bytesToBase64,
  detectImageMime,
  imageExt,
} from './dev/utils'

const MAX_BYTES = 8 * 1024 * 1024

interface UploadedImage {
  dataUrl: string
  name: string
  mime: string
  size: number
  width: number
  height: number
}

interface DecodePreview {
  dataUrl: string
  mime: string
  size: number
}

interface DecodedImage extends DecodePreview {
  width: number
  height: number
}

type DecodeResult = DecodePreview | { error: string }

type OutFormat = 'dataurl' | 'raw' | 'css' | 'html' | 'markdown' | 'json'

const OUT_FORMATS: Array<{ value: OutFormat; label: string; note: MsgKey }> = [
  { value: 'dataurl', label: 'Data URL', note: 'toolbox.imgOutNoteDataUrl' },
  { value: 'raw', label: 'Base64', note: 'toolbox.imgOutNoteRaw' },
  { value: 'css', label: 'CSS', note: 'toolbox.imgOutNoteCss' },
  { value: 'html', label: 'HTML', note: 'toolbox.imgOutNoteHtml' },
  { value: 'markdown', label: 'Markdown', note: 'toolbox.imgOutNoteMd' },
  { value: 'json', label: 'JSON', note: 'toolbox.imgOutNoteJson' },
]

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeMdAlt(value: string): string {
  return value.replace(/([\\\[\]])/g, '\\$1')
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

export function ImageBase64Tool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const decInputRef = useRef<HTMLTextAreaElement | null>(null)
  const uploadSeq = useRef(0)
  const decodeSeq = useRef(0)
  const lastDecodedText = useRef('')
  const copiedTimer = useRef<number | null>(null)

  const [uploaded, setUploaded] = useState<UploadedImage | null>(null)
  const [uploadErr, setUploadErr] = useState('')
  const [outFormat, setOutFormat] = useState<OutFormat>('dataurl')
  const [autoDecode, setAutoDecode] = useState(false)
  const [b64Input, setB64Input] = useState('')
  const [decoded, setDecoded] = useState<DecodedImage | null>(null)
  const [decodeErr, setDecodeErr] = useState('')
  const [drag, setDrag] = useState(false)
  const [copied, setCopied] = useState(false)

  const base64Out = useMemo(() => {
    if (!uploaded) return ''
    const comma = uploaded.dataUrl.indexOf(',')
    const payload = comma >= 0 ? uploaded.dataUrl.slice(comma + 1) : uploaded.dataUrl
    switch (outFormat) {
      case 'raw':
        return payload
      case 'css':
        return `background-image: url("${uploaded.dataUrl}");`
      case 'html':
        return `<img src="${uploaded.dataUrl}" alt="${escapeHtmlAttr(uploaded.name)}" />`
      case 'markdown':
        return `![${escapeMdAlt(uploaded.name)}](${uploaded.dataUrl})`
      case 'json':
        return JSON.stringify(uploaded.dataUrl)
      default:
        return uploaded.dataUrl
    }
  }, [uploaded, outFormat])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const loadFile = useCallback(
    (file: File) => {
      const id = ++uploadSeq.current
      setUploaded(null)
      setUploadErr('')
      setCopied(false)
      if (!file.type.startsWith('image/')) {
        setUploaded(null)
        setUploadErr(t('toolbox.imgErrType'))
        return
      }
      if (file.size > MAX_BYTES) {
        setUploaded(null)
        setUploadErr(t('toolbox.imgErrSize'))
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        if (id !== uploadSeq.current) return
        const dataUrl = String(reader.result || '')
        const img = new Image()
        img.onload = () => {
          if (id !== uploadSeq.current) return
          setUploaded({
            dataUrl,
            name: file.name,
            mime: file.type || 'image/png',
            size: file.size,
            width: img.naturalWidth,
            height: img.naturalHeight,
          })
        }
        img.onerror = () => {
          if (id !== uploadSeq.current) return
          setUploaded(null)
          setUploadErr(t('toolbox.imgErrRead'))
        }
        img.src = dataUrl
      }
      reader.onerror = () => {
        if (id !== uploadSeq.current) return
        setUploaded(null)
        setUploadErr(t('toolbox.imgErrRead'))
      }
      reader.readAsDataURL(file)
    },
    [t],
  )

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) loadFile(file)
    e.target.value = ''
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDrag(false)
    const file = e.dataTransfer.files?.[0]
    if (file) loadFile(file)
  }

  const decodeValue = useCallback(
    (text: string): DecodeResult | null => {
      const trimmed = text.trim()
      if (!trimmed) return null
      try {
        let bytes: Uint8Array
        let mime = ''
        const direct = trimmed.match(/^data:(image\/[\w.+-]+);base64,(.*)$/s)
        if (direct) {
          mime = direct[1]
          bytes = base64ToBytes(direct[2])
        } else {
          // 支持直接粘贴上方 CSS / HTML / Markdown / JSON 等包装格式中的图片编码
          const wrapped = trimmed.match(/data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=_-]+)/)
          if (wrapped) {
            mime = wrapped[1]
            bytes = base64ToBytes(wrapped[2])
          } else {
            bytes = base64ToBytes(trimmed)
            mime = detectImageMime(bytes)
          }
        }
        if (!mime || !mime.startsWith('image/')) {
          return { error: t('toolbox.imgDecodeErrType') }
        }
        if (!bytes.length) return { error: t('toolbox.imgDecodeErrBad') }
        return {
          dataUrl: `data:${mime};base64,${bytesToBase64(bytes)}`,
          mime,
          size: bytes.length,
        }
      } catch {
        return { error: t('toolbox.imgDecodeErrBad') }
      }
    },
    [t],
  )

  const applyDecode = useCallback(
    (text: string = b64Input) => {
      setDecoded(null)
      setDecodeErr('')
      lastDecodedText.current = text.trim()
      const preview = decodeValue(text)
      const seq = ++decodeSeq.current
      if (!preview || 'error' in preview) {
        setDecoded(null)
        setDecodeErr(preview?.error || '')
        return
      }
      const img = new Image()
      img.onload = () => {
        if (seq !== decodeSeq.current) return
        setDecodeErr('')
        setDecoded({
          ...preview,
          width: img.naturalWidth,
          height: img.naturalHeight,
        })
      }
      img.onerror = () => {
        if (seq !== decodeSeq.current) return
        setDecoded(null)
        setDecodeErr(t('toolbox.imgDecodeErrType'))
      }
      img.src = preview.dataUrl
    },
    [b64Input, decodeValue, t],
  )

  const fillFromEnc = () => {
    if (!base64Out) return
    setB64Input(base64Out)
    applyDecode(base64Out)
    decInputRef.current?.focus()
  }

  useEffect(() => {
    if (!autoDecode) return
    const text = b64Input.trim()
    if (!text) {
      decodeSeq.current += 1
      lastDecodedText.current = ''
      setDecoded(null)
      setDecodeErr('')
      return
    }
    if (text === lastDecodedText.current) return
    const timer = window.setTimeout(() => applyDecode(text), 260)
    return () => window.clearTimeout(timer)
  }, [autoDecode, b64Input, applyDecode])

  const clearDecode = () => {
    decodeSeq.current += 1
    lastDecodedText.current = ''
    setB64Input('')
    setDecoded(null)
    setDecodeErr('')
    decInputRef.current?.focus()
  }

  const downloadDecoded = () => {
    if (!decoded) return
    const a = document.createElement('a')
    a.href = decoded.dataUrl
    a.download = `decoded.${imageExt(decoded.mime)}`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const copyOut = useCallback(async () => {
    if (!base64Out) return
    const ok = await copy(base64Out)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [base64Out, copy])

  const openPicker = () => fileRef.current?.click()

  const onDropKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      openPicker()
    }
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-ib-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-ib-side" aria-label={t('toolbox.imgb64')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-ib-side-face">
            <div className="tk-s2t-brand tk-ib-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                <DialogIcon name="image" size={20} />
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">IMG · BASE64</span>
                <h1>{t('toolbox.imgb64')}</h1>
              </div>
              <span className={`tk-ib-soft-badge tk-ib-brand-badge${uploaded ? '' : ' is-idle'}`}>
                {uploaded ? t('toolbox.imgBadgeReady') : t('toolbox.imgBadgeWait')}
              </span>
            </div>

            <p className="tk-ib-intro">{t('toolbox.imgHeroSub')}</p>

            <button type="button" className="tk-halo tk-ib-pick" onClick={openPicker}>
              <span className="tk-halo-layer" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="tk-halo-face">
                <DialogIcon name="add" size={14} />
                <span>{t('toolbox.imgChoose')}</span>
              </span>
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFileChange} />

            <div className="tk-ib-side-body">
              <section className="tk-ib-side-group">
                <div className="tk-ib-side-title">
                  <DialogIcon name="gauge" size={13} />
                  <span>{t('toolbox.imgGroupInfo')}</span>
                </div>
                <div className="tk-ib-stat-grid">
                  <div className="tk-ib-stat">
                    <span>{t('toolbox.imgStatType')}</span>
                    <b>{uploaded ? uploaded.mime.replace('image/', '').toUpperCase() : '—'}</b>
                  </div>
                  <div className="tk-ib-stat">
                    <span>{t('toolbox.imgStatSize')}</span>
                    <b>{uploaded ? formatBytes(uploaded.size) : '—'}</b>
                  </div>
                  <div className="tk-ib-stat">
                    <span>{t('toolbox.imgStatDim')}</span>
                    <b>{uploaded ? `${uploaded.width}×${uploaded.height}` : '—'}</b>
                  </div>
                  <div className="tk-ib-stat">
                    <span>{t('toolbox.imgStatChars')}</span>
                    <b>{uploaded ? base64Out.length.toLocaleString() : '—'}</b>
                  </div>
                </div>
              </section>

              <section className="tk-ib-side-group">
                <div className="tk-ib-side-title">
                  <DialogIcon name="convert" size={13} />
                  <span>{t('toolbox.imgOutFormat')}</span>
                </div>
                <div
                  className="tk-s2t-region tk-ib-format-region"
                  role="group"
                  aria-label={t('toolbox.imgOutFormat')}
                >
                  {OUT_FORMATS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={outFormat === item.value ? 'on' : ''}
                      aria-pressed={outFormat === item.value}
                      onClick={() => {
                        setOutFormat(item.value)
                        setCopied(false)
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <p className="tk-ib-note tk-ib-format-note">
                  {t(OUT_FORMATS.find((item) => item.value === outFormat)?.note ?? 'toolbox.imgOutNoteDataUrl')}
                </p>
              </section>

              <section className="tk-ib-side-group">
                <div className="tk-ib-side-title">
                  <DialogIcon name="eye" size={13} />
                  <span>{t('toolbox.imgDecOpt')}</span>
                </div>
                <label className="tk-s2t-check tk-ib-check">
                  <span className="tk-s2t-check-text">{t('toolbox.imgAutoDecode')}</span>
                  <input
                    type="checkbox"
                    checked={autoDecode}
                    onChange={(e) => setAutoDecode(e.target.checked)}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <p className="tk-ib-note">{t('toolbox.imgAutoDecodeNote')}</p>
              </section>

              <section className="tk-ib-side-group tk-ib-side-support">
                <div className="tk-ib-side-title">
                  <DialogIcon name="bolt" size={13} />
                  <span>{t('toolbox.imgGroupFormats')}</span>
                </div>
                <p className="tk-ib-note">{t('toolbox.imgDropHint')}</p>
              </section>
            </div>
          </div>
        </aside>

        <div className="tk-ib-right">
          <section className="tk-s2t-shell tk-s2t-card tk-ib-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-ib-card-face">
              <header className="tk-s2t-card-head tk-ib-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="import" size={15} />
                </span>
                <div className="tk-ib-card-titles">
                  <h3>{t('toolbox.imgEncTitle')}</h3>
                  <p>{t('toolbox.imgEncSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <button
                  type="button"
                  className={`tk-ib-copy${copied ? ' is-copied' : ''}`}
                  disabled={!base64Out}
                  onClick={() => void copyOut()}
                >
                  <DialogIcon name={copied ? 'check' : 'copy'} size={13} />
                  <span>{copied ? t('toolbox.copied') : t('toolbox.imgCopyEnc')}</span>
                </button>
              </header>

              <div className="tk-ib-card-body">
                <div className="tk-ib-split">
                  <div
                    className={`tk-ib-preview tk-ib-checker tk-ib-drop${drag ? ' is-drag' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label={t('toolbox.imgChoose')}
                    onDragOver={(e) => {
                      e.preventDefault()
                      if (!drag) setDrag(true)
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                      setDrag(false)
                    }}
                    onDrop={onDrop}
                    onClick={openPicker}
                    onKeyDown={onDropKeyDown}
                  >
                    {uploaded ? (
                      <>
                        <img src={uploaded.dataUrl} alt={t('toolbox.imgPreviewAlt')} />
                        <span className="tk-ib-preview-hint" {...tipProps(uploaded.name)}>
                          {uploaded.name} · {t('toolbox.imgClickReplace')}
                        </span>
                      </>
                    ) : (
                      <div className="tk-ib-drop-empty">
                        <DialogIcon name="image" size={22} />
                        <strong>{t('toolbox.imgDropTitle')}</strong>
                        <span>{t('toolbox.imgDropSub')}</span>
                      </div>
                    )}
                  </div>
                  <textarea
                    className="tk-ib-textarea"
                    readOnly
                    rows={7}
                    value={base64Out}
                    placeholder={t('toolbox.imgEncPlaceholder')}
                    aria-label={t('toolbox.imgEncTitle')}
                    spellCheck={false}
                    wrap="soft"
                  />
                </div>
              </div>

              <footer className="tk-s2t-card-foot tk-ib-card-foot">
                {uploadErr ? (
                  <span className="tk-ib-soft-badge is-error">{uploadErr}</span>
                ) : uploaded ? (
                  <span className="tk-ib-soft-badge">
                    {t('toolbox.imgEncDone', { size: formatBytes(uploaded.size) })}
                  </span>
                ) : (
                  <span className="tk-ib-soft-badge is-idle">{t('toolbox.imgEncEmpty')}</span>
                )}
                <span className="tk-ib-foot-hint">{t('toolbox.imgEncFootHint')}</span>
              </footer>
            </div>
          </section>

          <section className="tk-s2t-shell tk-s2t-card tk-ib-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-ib-card-face">
              <header className="tk-s2t-card-head tk-ib-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="eye" size={15} />
                </span>
                <div className="tk-ib-card-titles">
                  <h3>{t('toolbox.imgDecTitle')}</h3>
                  <p>{t('toolbox.imgDecSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-ib-actions">
                  <button
                    type="button"
                    className="tk-card-mini"
                    disabled={!uploaded}
                    onClick={fillFromEnc}
                  >
                    <DialogIcon name="star" size={12} />
                    <span>{t('toolbox.imgFillFromEnc')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-ib-decode-btn"
                    disabled={!b64Input.trim()}
                    onClick={() => applyDecode()}
                  >
                    <DialogIcon name="eye" size={12} />
                    <span>{t('toolbox.imgDecode')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini"
                    disabled={!decoded}
                    onClick={downloadDecoded}
                  >
                    <DialogIcon name="export" size={12} />
                    <span>{t('toolbox.imgDownload')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-card-mini tk-ib-icon-btn is-danger"
                    aria-label={t('toolbox.clear')}
                    {...tipProps(t('toolbox.clear'))}
                    onClick={clearDecode}
                  >
                    <DialogIcon name="trash" size={12} />
                  </button>
                </div>
              </header>

              <div className="tk-ib-card-body">
                <div className="tk-ib-split">
                  <div className="tk-ib-preview tk-ib-checker">
                    {decoded ? (
                      <>
                        <img src={decoded.dataUrl} alt={t('toolbox.imgPreviewAlt')} />
                        <span className="tk-ib-preview-hint">
                          {decoded.width}×{decoded.height} · {formatBytes(decoded.size)}
                        </span>
                      </>
                    ) : (
                      <span className="tk-ib-preview-empty">{t('toolbox.imgDecPreviewEmpty')}</span>
                    )}
                  </div>
                  <textarea
                    ref={decInputRef}
                    className="tk-ib-textarea"
                    rows={6}
                    value={b64Input}
                    onChange={(e) => {
                      decodeSeq.current++
                      lastDecodedText.current = ''
                      setDecoded(null)
                      setDecodeErr('')
                      setB64Input(e.target.value)
                    }}
                    placeholder={t('toolbox.imgDecPh')}
                    aria-label={t('toolbox.imgDecTitle')}
                    spellCheck={false}
                    wrap="soft"
                  />
                </div>
              </div>

              <footer className="tk-s2t-card-foot tk-ib-card-foot">
                {decodeErr ? (
                  <span className="tk-ib-soft-badge is-error">{decodeErr}</span>
                ) : decoded ? (
                  <span className="tk-ib-soft-badge">
                    {decoded.mime} · {formatBytes(decoded.size)}
                  </span>
                ) : (
                  <span className="tk-ib-soft-badge is-idle">{t('toolbox.imgDecEmpty')}</span>
                )}
                <span className="tk-ib-foot-hint">{t('toolbox.imgDecFootHint')}</span>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}