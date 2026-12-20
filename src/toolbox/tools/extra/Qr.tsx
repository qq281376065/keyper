import { useState, useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { useI18n } from '@/i18n'
import { DevCard, DevGroup, DevSeg, DevStatus, DevHaloButton } from '../dev/ui'
import { InputCard, Output, Workbench } from './ui'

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
  const [mode, choose] = useState('encode'),
    [ecc, setEcc] = useState('M')
  const [text, set] = useState(''),
    [url, setUrl] = useState('')
  const [scan, update] = useState<{ preview: string; data?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null),
    request = useRef(0)
  const encode = mode === 'encode'
  useEffect(() => {
    let active = true
    setUrl('')
    if (!text) return
    if (text.length > 7089) {
      setUrl('error')
      return
    }
    QRCode.toDataURL(text, {
      width: 768,
      margin: 4,
      errorCorrectionLevel: ecc as QRCode.QRCodeErrorCorrectionLevel,
    })
      .then((value) => {
        if (active) setUrl(value)
      })
      .catch(() => {
        if (active) setUrl('error')
      })
    return () => {
      active = false
    }
  }, [text, ecc])
  async function read(blob: File) {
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
  }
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
  }, [hidden])
  function save() {
    const link = document.createElement('a')
    link.href = url
    link.download = 'keyper-qr.png'
    link.click()
  }
  return (
    <Workbench
      id="qrcode"
      mark="QR"
      caption="QR CODE"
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
            <DevGroup title={t('toolbox.qrEcc')} icon="shield">
              <DevSeg
                options={['L', 'M', 'Q', 'H'].map((value) => ({ value, label: value }))}
                value={ecc}
                onChange={setEcc}
              />
            </DevGroup>
          )}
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
      }
      foot={
        encode ? (
          <DevHaloButton
            label={t('toolbox.qrSave')}
            icon="save"
            onClick={save}
            disabled={!url || url === 'error'}
          />
        ) : null
      }
    >
      {encode ? (
        <InputCard value={text} set={set} sample="https://example.com/cache?id=42" />
      ) : (
        <Output
          title={t('toolbox.qrOutput')}
          value={scan?.data ?? ''}
          error={scan && scan.data === undefined ? t('toolbox.qrFail') : ''}
        />
      )}
      <DevCard title={t('toolbox.qrcodeTitle')} tone="out" icon="image" className="tx-preview">
        <div className="tx-image">
          {encode ? (
            url === 'error' ? (
              <DevStatus kind="err">{t('toolbox.qrLong')}</DevStatus>
            ) : url ? (
              <img src={url} alt={t('toolbox.qrcodeTitle')} />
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
