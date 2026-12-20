import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useIncomingText } from '../bridge'
import { downloadText } from '../common'
import {
  DevCard,
  DevClearButton,
  DevGroup,
  DevHaloButton,
  DevSampleButton,
  DevSeg,
  DevStatus,
  DevSwitch,
} from '../dev/ui'
import { Field, HistoryGroup, InputCard, Output, Workbench } from './ui'
import { usePersistentState, useToolHistory } from '../useToolStorage'

type QrTemplate = 'text' | 'url' | 'wifi' | 'vcard'
type QrFormat = 'png' | 'svg'

interface WifiData {
  ssid: string
  password: string
  encryption: 'WPA' | 'WEP' | 'nopass'
  hidden: boolean
}

interface VcardData {
  name: string
  phone: string
  email: string
  org: string
  title: string
}

interface QrHistoryPayload {
  template: QrTemplate
  text: string
  wifi: WifiData
  vcard: VcardData
  ecc: string
}

const INITIAL_WIFI: WifiData = { ssid: 'Keyper-Guest', password: 'keyper123', encryption: 'WPA', hidden: false }
const INITIAL_VCARD: VcardData = {
  name: '周周',
  phone: '13800000000',
  email: 'demo@example.com',
  org: 'Keyper',
  title: 'Developer',
}

function escapeWifi(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1')
}

function buildWifiPayload(data: WifiData): string {
  const fields = [`T:${data.encryption}`, `S:${escapeWifi(data.ssid)}`]
  if (data.encryption !== 'nopass' && data.password) fields.push(`P:${escapeWifi(data.password)}`)
  if (data.hidden) fields.push('H:true')
  return `WIFI:${fields.join(';')};;`
}

function escapeVcard(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

function buildVcardPayload(data: VcardData): string {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0']
  if (data.name.trim()) lines.push(`FN:${escapeVcard(data.name.trim())}`)
  if (data.org.trim()) lines.push(`ORG:${escapeVcard(data.org.trim())}`)
  if (data.title.trim()) lines.push(`TITLE:${escapeVcard(data.title.trim())}`)
  if (data.phone.trim()) lines.push(`TEL;TYPE=CELL:${escapeVcard(data.phone.trim())}`)
  if (data.email.trim()) lines.push(`EMAIL:${escapeVcard(data.email.trim())}`)
  lines.push('END:VCARD')
  return lines.join('\n')
}

async function readImage(file: File) {
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 2048 / Math.max(image.width, image.height))
    const w = (canvas.width = Math.max(1, Math.round(image.width * scale)))
    const h = (canvas.height = Math.max(1, Math.round(image.height * scale)))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(image, 0, 0, w, h)
    const pixels = ctx.getImageData(0, 0, w, h)
    return { preview: canvas.toDataURL(), data: jsQR(pixels.data, w, h)?.data }
  } finally {
    image.close()
  }
}

export default function Qr({ hidden }: { hidden?: boolean }) {
  const { t } = useI18n()
  const [mode, choose] = usePersistentState('qrcode', 'mode', 'encode')
  const [template, setTemplate] = usePersistentState<QrTemplate>('qrcode', 'template', 'text')
  const [ecc, setEcc] = usePersistentState('qrcode', 'ecc', 'M')
  const [text, setText] = usePersistentState('qrcode', 'text', '')
  const [wifi, setWifi] = usePersistentState<WifiData>('qrcode', 'wifi', INITIAL_WIFI)
  const [vcard, setVcard] = usePersistentState<VcardData>('qrcode', 'vcard', INITIAL_VCARD)
  const [format, setFormat] = usePersistentState<QrFormat>('qrcode', 'format', 'png')
  const [size, setSize] = usePersistentState('qrcode', 'size', 512)
  const [generated, setGenerated] = useState<{ preview: string; png?: string; svg?: string } | null>(null)
  const [genError, setGenError] = useState('')
  const [scan, update] = useState<{ preview: string; data?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const encode = mode === 'encode'

  const payload = useMemo(() => {
    if (template === 'wifi') return buildWifiPayload(wifi)
    if (template === 'vcard') return buildVcardPayload(vcard)
    return text
  }, [template, text, vcard, wifi])

  useEffect(() => {
    if (!encode) return
    let active = true
    setGenError('')
    if (!payload) {
      setGenerated(null)
      return
    }
    if (payload.length > 7089) {
      setGenerated(null)
      setGenError(t('toolbox.qrLong'))
      return
    }
    const opts = {
      width: size,
      margin: 4,
      errorCorrectionLevel: ecc as QRCode.QRCodeErrorCorrectionLevel,
    }
    if (format === 'svg') {
      QRCode.toString(payload, { ...opts, type: 'svg' })
        .then((svg) => {
          if (!active) return
          setGenerated({
            preview: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
            svg,
          })
        })
        .catch(() => {
          if (active) {
            setGenerated(null)
            setGenError(t('toolbox.qrLong'))
          }
        })
    } else {
      QRCode.toDataURL(payload, opts)
        .then((png) => {
          if (!active) return
          setGenerated({ preview: png, png })
        })
        .catch(() => {
          if (active) {
            setGenerated(null)
            setGenError(t('toolbox.qrLong'))
          }
        })
    }
    return () => {
      active = false
    }
  }, [ecc, encode, format, payload, size, t])

  const read = useCallback(
    async (blob: File) => {
      const id = ++request.current
      choose('decode')
      update(null)
      setBusy(true)
      try {
        const image = await readImage(blob)
        if (request.current === id) update(image)
      } catch {
        if (request.current === id) update({ preview: '' })
      } finally {
        if (request.current === id) setBusy(false)
      }
    },
    [choose],
  )

  useEffect(() => {
    if (hidden) return
    function paste(e: ClipboardEvent) {
      const image = e.clipboardData?.files[0]
      if (image?.type.startsWith('image/')) {
        e.preventDefault()
        void read(image)
      }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [hidden, read])

  useIncomingText(
    'qrcode',
    useCallback(
      (incoming: string) => {
        choose('encode')
        setTemplate('text')
        setText(incoming)
        globalActions.notify('ok', t('toolbox.receivedText', { name: t('toolbox.qrcodeTitle') }))
      },
      [choose, setTemplate, setText, t],
    ),
  )

  const save = useCallback(() => {
    if (!generated) return
    const name = `keyper-qr-${size}.${format}`
    if (format === 'svg' && generated.svg) {
      const ok = downloadText(name, generated.svg, 'image/svg+xml;charset=utf-8')
      if (ok) globalActions.notify('ok', t('toolbox.downloaded', { name }))
      else globalActions.notify('err', t('toolbox.qrSaveFailed'))
      return
    }
    if (format === 'png' && generated.png) {
      try {
        const link = document.createElement('a')
        link.href = generated.png
        link.download = name
        link.click()
        globalActions.notify('ok', t('toolbox.downloaded', { name }))
      } catch {
        globalActions.notify('err', t('toolbox.qrSaveFailed'))
      }
    }
  }, [format, generated, size, t])

  const draftPayload: QrHistoryPayload = useMemo(
    () => ({ template, text, wifi, vcard, ecc }),
    [ecc, template, text, vcard, wifi],
  )
  const activePayload = encode ? payload : ''
  const history = useToolHistory<QrHistoryPayload>('qrcode', activePayload ? draftPayload : null, (item) => ({
    label: `${item.template.toUpperCase()} · ${item.ecc}`,
    preview:
      item.template === 'text' || item.template === 'url'
        ? item.text.replace(/\s+/g, ' ').slice(0, 56)
        : item.template === 'wifi'
          ? item.wifi.ssid
          : item.vcard.name,
  }))
  const restore = useCallback(
    (item: QrHistoryPayload) => {
      choose('encode')
      setTemplate(item.template)
      setText(item.text)
      setWifi(item.wifi)
      setVcard(item.vcard)
      setEcc(item.ecc)
    },
    [choose, setEcc, setTemplate, setText, setVcard, setWifi],
  )

  const templateLabels: Array<{ value: QrTemplate; label: string }> = [
    { value: 'text', label: t('toolbox.qrTplText') },
    { value: 'url', label: t('toolbox.qrTplUrl') },
    { value: 'wifi', label: t('toolbox.qrTplWifi') },
    { value: 'vcard', label: t('toolbox.qrTplVcard') },
  ]

  const clearTemplate = () => {
    if (template === 'wifi') setWifi({ ssid: '', password: '', encryption: 'WPA', hidden: false })
    else if (template === 'vcard') setVcard({ name: '', phone: '', email: '', org: '', title: '' })
    else setText('')
  }
  const fillTemplateSample = () => {
    if (template === 'wifi') setWifi(INITIAL_WIFI)
    else if (template === 'vcard') setVcard(INITIAL_VCARD)
    else if (template === 'url') setText('https://example.com/cache?id=42')
    else setText('https://example.com/cache?id=42')
  }

  const structuredCard = (
    <DevCard
      icon="edit"
      title={
        template === 'wifi'
          ? t('toolbox.qrTplWifi')
          : template === 'vcard'
            ? t('toolbox.qrTplVcard')
            : template === 'url'
              ? 'URL'
              : t('toolbox.qrTplText')
      }
      sub={`${payload.length} / 7089`}
      tools={
        <>
          <DevSampleButton onClick={fillTemplateSample} />
          <DevClearButton disabled={!payload} onClick={clearTemplate} />
        </>
      }
    >
      <div className="tx-qr-form">
        {template === 'wifi' ? (
          <>
            <Field label={t('toolbox.qrWifiSsid')} value={wifi.ssid} set={(ssid) => setWifi({ ...wifi, ssid })} />
            <Field
              label={t('toolbox.qrWifiPassword')}
              value={wifi.password}
              set={(password) => setWifi({ ...wifi, password })}
            />
            <DevSeg
              options={[
                { value: 'WPA', label: 'WPA / WPA2' },
                { value: 'WEP', label: 'WEP' },
                { value: 'nopass', label: t('toolbox.qrWifiOpen') },
              ]}
              value={wifi.encryption}
              onChange={(encryption) => setWifi({ ...wifi, encryption })}
            />
            <DevSwitch
              label={t('toolbox.qrWifiHidden')}
              checked={wifi.hidden}
              onChange={(hidden) => setWifi({ ...wifi, hidden })}
            />
          </>
        ) : (
          <>
            <Field label="FN" value={vcard.name} set={(name) => setVcard({ ...vcard, name })} />
            <Field label="TEL" value={vcard.phone} set={(phone) => setVcard({ ...vcard, phone })} />
            <Field label="EMAIL" value={vcard.email} set={(email) => setVcard({ ...vcard, email })} />
            <Field label="ORG" value={vcard.org} set={(org) => setVcard({ ...vcard, org })} />
            <Field label="TITLE" value={vcard.title} set={(title) => setVcard({ ...vcard, title })} />
          </>
        )}
      </div>
      <div className="tx-qr-payload">
        <span>{t('toolbox.qrPayload')}</span>
        <pre>{payload || '—'}</pre>
      </div>
    </DevCard>
  )

  const sendTargets = useMemo(
    () => [
      { id: 'encoding' as const, label: t('toolbox.encoding') },
      { id: 'base64' as const, label: t('toolbox.base64') },
      { id: 'json' as const, label: t('toolbox.jsonFormat') },
    ],
    [t],
  )

  return (
    <Workbench
      id="qrcode"
      mark="QR"
      caption="QR CODE"
      history={<HistoryGroup items={history.items} onRestore={restore} onClear={history.clear} />}
      settings={
        <>
          <DevSeg
            options={[
              { value: 'encode', label: t('toolbox.qrText') },
              { value: 'decode', label: t('toolbox.qrRead') },
            ]}
            value={mode}
            onChange={choose}
          />
          {encode && (
            <>
              <DevGroup title={t('toolbox.qrTemplate')} icon="list">
                <DevSeg
                  options={templateLabels}
                  value={template}
                  onChange={(value) => setTemplate(value)}
                  columns={2}
                  ariaLabel={t('toolbox.qrTemplate')}
                />
              </DevGroup>
              <DevGroup title={t('toolbox.qrEcc')} icon="shield">
                <DevSeg
                  options={['L', 'M', 'Q', 'H'].map((value) => ({ value, label: value }))}
                  value={ecc}
                  onChange={setEcc}
                />
              </DevGroup>
              <DevGroup title={t('toolbox.qrExport')} icon="export">
                <DevSeg
                  options={[
                    { value: 'png', label: 'PNG' },
                    { value: 'svg', label: 'SVG' },
                  ]}
                  value={format}
                  onChange={(value) => setFormat(value as QrFormat)}
                />
                <DevSeg
                  options={['256', '512', '1024'].map((value) => ({ value, label: `${value}px` }))}
                  value={String(size)}
                  onChange={(value) => setSize(Number(value))}
                />
              </DevGroup>
            </>
          )}
          {!encode && (
            <>
              <input
                hidden
                type="file"
                ref={file}
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void read(f)
                  e.target.value = ''
                }}
              />
              <button
                className="tx-dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files[0]
                  if (f) void read(f)
                }}
                onClick={() => file.current?.click()}
              >
                <b>{t('toolbox.qrChoose')}</b>
                {t('toolbox.qrPaste')}
              </button>
            </>
          )}
        </>
      }
      foot={
        encode ? (
          <DevHaloButton
            label={format === 'svg' ? t('toolbox.qrSaveSvg') : t('toolbox.qrSave')}
            icon="save"
            onClick={save}
            disabled={!generated}
          />
        ) : null
      }
    >
      {encode ? (
        template === 'text' || template === 'url' ? (
          <InputCard
            title={template === 'url' ? 'URL' : t('toolbox.qrTplText')}
            value={text}
            set={setText}
            sample={template === 'url' ? 'https://example.com/cache?id=42' : 'Keyper 工具箱 · QR Code'}
            placeholder={template === 'url' ? 'https://example.com/...' : t('toolbox.inputHint')}
          />
        ) : (
          structuredCard
        )
      ) : (
        <Output
          title={t('toolbox.qrOutput')}
          value={scan?.data ?? ''}
          error={scan && scan.data === undefined ? t('toolbox.qrFail') : ''}
          filename="keyper-qr-decoded.txt"
          sendTargets={sendTargets}
        />
      )}
      <DevCard
        title={t('toolbox.qrcodeTitle')}
        tone="out"
        icon="image"
        className="tx-preview"
        sub={
          encode
            ? `${format.toUpperCase()} · ${size}px · ${t('toolbox.qrEcc')} ${ecc}`
            : undefined
        }
      >
        <div className="tx-image">
          {encode ? (
            genError ? (
              <DevStatus kind="err">{genError}</DevStatus>
            ) : generated ? (
              <div className="tx-qr-preview">
                <img src={generated.preview} alt={t('toolbox.qrcodeTitle')} />
                <div className="tx-qr-meta">
                  <span>
                    <DialogIcon name="hash" size={11} />
                    {t('toolbox.qrMetaChars', { n: payload.length })}
                  </span>
                  <span>
                    <DialogIcon name="image" size={11} />
                    {size} × {size}
                  </span>
                  <span>{format.toUpperCase()}</span>
                </div>
              </div>
            ) : (
              t('toolbox.inputHint')
            )
          ) : scan?.preview ? (
            <img src={scan.preview} alt={t('toolbox.qrRead')} />
          ) : (
            t(busy ? 'common.loading' : 'toolbox.qrPaste')
          )}
        </div>
      </DevCard>
    </Workbench>
  )
}