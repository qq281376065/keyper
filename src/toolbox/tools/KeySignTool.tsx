import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import { bytesToBase64, bytesToHex } from './dev/utils'

type KsMode = 'sym' | 'asym' | 'hash'
type SymOp = 'encrypt' | 'decrypt'
type AsymOp = 'encrypt' | 'decrypt' | 'sign' | 'verify' | 'generate'
type HashAlgo = 'SHA-256' | 'SHA-384' | 'SHA-512'
type KeyUse = 'encrypt' | 'sign'
type KsStatus = { kind: 'ok' | 'err'; text: string }

interface SegOption<T extends string> {
  value: T
  label: string
  icon?: DialogIconName
}

function toBuf(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
}

function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64.replace(/\s/g, ''))
  const u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return toBuf(u8)
}

function bufToB64(buf: ArrayBuffer): string {
  return bytesToBase64(new Uint8Array(buf))
}

function pemFromBuf(buf: ArrayBuffer, label: string): string {
  const b64 = bufToB64(buf).replace(/(.{64})/g, '$1\n').trim()
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----`
}

function pemToBuf(pem: string, label: string): ArrayBuffer {
  const trimmed = pem.trim()
  const begin = `-----BEGIN ${label}-----`
  const end = `-----END ${label}-----`
  const body = trimmed.startsWith(begin)
    ? trimmed.slice(begin.length, trimmed.lastIndexOf(end))
    : trimmed
  return b64ToBuf(body)
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return bytesToHex(arr)
}

async function makeKeyPair(use: KeyUse, bits: number) {
  const isSign = use === 'sign'
  const algo: RsaHashedKeyGenParams = isSign
    ? { name: 'RSA-PSS', modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
    : { name: 'RSA-OAEP', modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
  const usages: KeyUsage[] = isSign ? ['sign', 'verify'] : ['encrypt', 'decrypt']
  const pair = (await crypto.subtle.generateKey(algo, true, usages)) as CryptoKeyPair
  const pub = pemFromBuf(await crypto.subtle.exportKey('spki', pair.publicKey), 'PUBLIC KEY')
  const priv = pemFromBuf(await crypto.subtle.exportKey('pkcs8', pair.privateKey), 'PRIVATE KEY')
  return { pub, priv, isSign, bits }
}

function SegControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  variant = 'region',
}: {
  options: SegOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  variant?: 'mode' | 'region'
}) {
  return (
    <div
      className={`${variant === 'mode' ? 'tk-s2t-pair tk-ks-seg-pair' : 'tk-s2t-region tk-ks-seg-region'}`}
      role="group"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'on' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <DialogIcon name={option.icon} size={13} /> : null}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

export function KeySignTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const preparingRef = useRef(false)
  const demoRequestedRef = useRef(false)
  const mountedRef = useRef(true)
  const inputRevision = useRef(0)

  const [mode, setMode] = useState<KsMode>('sym')
  const [symOp, setSymOp] = useState<SymOp>('encrypt')
  const [symKey, setSymKey] = useState('keyper-secret-2026')
  const [showSymKey, setShowSymKey] = useState(false)
  const [asymOp, setAsymOp] = useState<AsymOp>('sign')
  const [genUse, setGenUse] = useState<KeyUse>('sign')
  const [bits, setBits] = useState(2048)
  const [publicKey, setPublicKey] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [signature, setSignature] = useState('')
  const [hashAlgo, setHashAlgo] = useState<HashAlgo>('SHA-256')
  const [hmac, setHmac] = useState(false)
  const [hmacKey, setHmacKey] = useState('hmac-secret-key')
  const [hashFmt, setHashFmt] = useState<'hex' | 'base64'>('hex')
  const [expected, setExpected] = useState('')
  const [input, setInput] = useState(() => t('toolbox.ksSampleText'))
  const [output, setOutput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<KsStatus | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  /* 切到非对称模式时若还没有密钥，自动准备一对 RSA-2048 演示密钥（与方案 A 预览一致）。 */
  useEffect(() => {
    if (mode !== 'asym' || demoRequestedRef.current || publicKey || privateKey || preparingRef.current) return
    if (!window.crypto?.subtle) return
    demoRequestedRef.current = true
    preparingRef.current = true
    const revision = inputRevision.current
    void makeKeyPair('sign', bits)
      .then((res) => {
        if (!mountedRef.current || revision !== inputRevision.current) return
        setPublicKey(res.pub)
        setPrivateKey(res.priv)
        setStatus((prev) => prev ?? { kind: 'ok', text: t('toolbox.ksDemoKeysReady', { bits: res.bits }) })
      })
      .catch(() => {
        /* 环境不支持时保持空态，由用户点击生成并看到明确报错 */
      })
      .finally(() => {
        preparingRef.current = false
      })
  }, [mode, publicKey, privateKey, bits, t])

  // 用户可在异步处理时继续编辑。只有当前输入对应的任务能写回结果。
  const clearResult = useCallback(() => {
    inputRevision.current++
    setOutput('')
    setStatus(null)
  }, [])

  const changeMode = (next: KsMode) => {
    setMode(next)
    clearResult()
  }

  const changeSymOp = (next: SymOp) => {
    setSymOp(next)
    clearResult()
  }

  const changeAsymOp = (next: AsymOp) => {
    setAsymOp(next)
    clearResult()
  }

  const changeHashAlgo = (next: HashAlgo) => {
    setHashAlgo(next)
    clearResult()
  }

  const toggleHmac = () => {
    setHmac((prev) => !prev)
    clearResult()
  }

  const changeHashFmt = (next: 'hex' | 'base64') => {
    setHashFmt(next)
    clearResult()
  }

  const keyUseForClick = (): KeyUse => {
    if (asymOp === 'generate') return genUse
    return asymOp === 'encrypt' || asymOp === 'decrypt' ? 'encrypt' : 'sign'
  }

  const generateByClick = async () => {
    clearResult()
    const revision = inputRevision.current
    if (!window.crypto?.subtle) {
      setStatus({ kind: 'err', text: t('toolbox.ksErrNoCrypto') })
      return
    }
    setBusy(true)
    try {
      const res = await makeKeyPair(keyUseForClick(), bits)
      if (revision !== inputRevision.current || !mountedRef.current) return
      setPublicKey(res.pub)
      setPrivateKey(res.priv)
      setOutput(`${res.pub}\n\n${res.priv}`)
      setStatus({
        kind: 'ok',
        text: t('toolbox.ksDoneGen', {
          bits: res.bits,
          type: res.isSign ? t('toolbox.ksTypePss') : t('toolbox.ksTypeOaep'),
        }),
      })
      globalActions.notify('ok', t('toolbox.ksToastGenerated', { bits: res.bits }))
    } catch (e) {
      if (revision !== inputRevision.current || !mountedRef.current) return
      const msg = e instanceof Error ? e.message : String(e)
      setStatus({ kind: 'err', text: `${t('toolbox.ksGenFailed')}: ${msg}` })
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    clearResult()
    const revision = inputRevision.current
    if (!window.crypto?.subtle) {
      setStatus({ kind: 'err', text: t('toolbox.ksErrNoCrypto') })
      return
    }
    setBusy(true)
    try {
      const enc = new TextEncoder()
      if (mode === 'sym') {
        if (!symKey.trim()) throw new Error(t('toolbox.ksErrSymKey'))
        if (!input.trim()) throw new Error(t('toolbox.ksErrInput'))
        const raw = await crypto.subtle.digest('SHA-256', toBuf(enc.encode(symKey)))
        const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [symOp])
        if (symOp === 'encrypt') {
          const iv = crypto.getRandomValues(new Uint8Array(12))
          const ct = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv: toBuf(iv) },
            key,
            toBuf(enc.encode(input)),
          )
          if (revision !== inputRevision.current || !mountedRef.current) return
          setOutput(`AES-GCM:${bytesToBase64(iv)}:${bufToB64(ct)}`)
          setStatus({ kind: 'ok', text: t('toolbox.ksDoneEnc') })
        } else {
          const parts = input.trim().split(':')
          if (parts.length !== 3 || parts[0] !== 'AES-GCM') {
            throw new Error(t('toolbox.ksErrFormat'))
          }
          const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: b64ToBuf(parts[1]) },
            key,
            b64ToBuf(parts[2]),
          )
          if (revision !== inputRevision.current || !mountedRef.current) return
          setOutput(new TextDecoder().decode(plain))
          setStatus({ kind: 'ok', text: t('toolbox.ksDoneDec') })
        }
      } else if (mode === 'asym') {
        if (asymOp === 'generate') {
          const res = await makeKeyPair(genUse, bits)
          if (revision !== inputRevision.current || !mountedRef.current) return
          setPublicKey(res.pub)
          setPrivateKey(res.priv)
          setOutput(`${res.pub}\n\n${res.priv}`)
          setStatus({
            kind: 'ok',
            text: t('toolbox.ksDoneGen', {
              bits: res.bits,
              type: res.isSign ? t('toolbox.ksTypePss') : t('toolbox.ksTypeOaep'),
            }),
          })
        } else if (asymOp === 'encrypt') {
          if (!publicKey.trim()) throw new Error(t('toolbox.ksErrPub'))
          if (!input.trim()) throw new Error(t('toolbox.ksErrInput'))
          const key = await crypto.subtle.importKey(
            'spki',
            pemToBuf(publicKey, 'PUBLIC KEY'),
            { name: 'RSA-OAEP', hash: 'SHA-256' },
            false,
            ['encrypt'],
          )
          const ct = await crypto.subtle.encrypt(
            { name: 'RSA-OAEP' },
            key,
            toBuf(enc.encode(input)),
          )
          if (revision !== inputRevision.current || !mountedRef.current) return
          setOutput(bufToB64(ct))
          setStatus({ kind: 'ok', text: t('toolbox.ksAsymDoneEnc') })
        } else if (asymOp === 'decrypt') {
          if (!privateKey.trim()) throw new Error(t('toolbox.ksErrPriv'))
          if (!input.trim()) throw new Error(t('toolbox.ksErrInput'))
          const key = await crypto.subtle.importKey(
            'pkcs8',
            pemToBuf(privateKey, 'PRIVATE KEY'),
            { name: 'RSA-OAEP', hash: 'SHA-256' },
            false,
            ['decrypt'],
          )
          const plain = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, b64ToBuf(input.trim()))
          if (revision !== inputRevision.current || !mountedRef.current) return
          setOutput(new TextDecoder().decode(plain))
          setStatus({ kind: 'ok', text: t('toolbox.ksAsymDoneDec') })
        } else if (asymOp === 'sign') {
          if (!privateKey.trim()) throw new Error(t('toolbox.ksErrPriv'))
          if (!input.trim()) throw new Error(t('toolbox.ksErrInput'))
          const key = await crypto.subtle.importKey(
            'pkcs8',
            pemToBuf(privateKey, 'PRIVATE KEY'),
            { name: 'RSA-PSS', hash: 'SHA-256' },
            false,
            ['sign'],
          )
          const sig = await crypto.subtle.sign(
            { name: 'RSA-PSS', saltLength: 32 },
            key,
            toBuf(enc.encode(input)),
          )
          const out = bufToB64(sig)
          if (revision !== inputRevision.current || !mountedRef.current) return
          setSignature(out)
          setOutput(out)
          setStatus({ kind: 'ok', text: t('toolbox.ksDoneSign') })
        } else if (asymOp === 'verify') {
          if (!publicKey.trim()) throw new Error(t('toolbox.ksErrPub'))
          if (!signature.trim()) throw new Error(t('toolbox.ksErrSig'))
          const key = await crypto.subtle.importKey(
            'spki',
            pemToBuf(publicKey, 'PUBLIC KEY'),
            { name: 'RSA-PSS', hash: 'SHA-256' },
            false,
            ['verify'],
          )
          const ok = await crypto.subtle.verify(
            { name: 'RSA-PSS', saltLength: 32 },
            key,
            b64ToBuf(signature.trim()),
            toBuf(enc.encode(input)),
          )
          if (revision !== inputRevision.current || !mountedRef.current) return
          setOutput(ok ? `VERIFIED · ${t('toolbox.ksVerified')}` : `INVALID · ${t('toolbox.ksNotVerified')}`)
          setStatus({ kind: ok ? 'ok' : 'err', text: ok ? t('toolbox.ksVerifyPass') : t('toolbox.ksVerifyFail') })
        }
      } else {
        if (!input) throw new Error(t('toolbox.ksErrInput'))
        let buf: ArrayBuffer
        if (hmac) {
          if (!hmacKey.trim()) throw new Error(t('toolbox.ksErrHmacKey'))
          const key = await crypto.subtle.importKey(
            'raw',
            toBuf(enc.encode(hmacKey)),
            { name: 'HMAC', hash: hashAlgo },
            false,
            ['sign'],
          )
          buf = await crypto.subtle.sign('HMAC', key, toBuf(enc.encode(input)))
        } else {
          buf = await crypto.subtle.digest(hashAlgo, toBuf(enc.encode(input)))
        }
        const out = hashFmt === 'hex' ? bytesToHex(new Uint8Array(buf)) : bufToB64(buf)
        if (revision !== inputRevision.current || !mountedRef.current) return
        setOutput(out)
        if (expected.trim()) {
          const same = expected.trim().toLowerCase() === out.toLowerCase()
          setStatus({
            kind: same ? 'ok' : 'err',
            text: same ? t('toolbox.ksHashMatch') : t('toolbox.ksHashMismatch'),
          })
        } else {
          setStatus({
            kind: 'ok',
            text: `${hmac ? 'HMAC-' : ''}${hashAlgo} ${t('toolbox.ksDoneHash')}`,
          })
        }
      }
    } catch (e) {
      if (revision !== inputRevision.current || !mountedRef.current) return
      const msg = e instanceof Error ? e.message : String(e)
      setStatus({ kind: 'err', text: `${t('toolbox.ksFailed')}: ${msg}` })
    } finally {
      setBusy(false)
    }
  }

  const genSymKey = () => {
    clearResult()
    setSymKey(randomHex(16))
    globalActions.notify('ok', t('toolbox.ksToastSymKey'))
  }

  const pasteInput = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        globalActions.notify('err', t('toolbox.ksToastPasteEmpty'))
        return
      }
      clearResult()
      setInput(text)
      globalActions.notify('ok', t('toolbox.ksToastPasted'))
      inputRef.current?.focus()
    } catch {
      globalActions.notify('err', t('toolbox.ksToastPasteFail'))
    }
  }

  const fillSample = () => {
    clearResult()
    setInput(t('toolbox.ksSampleText'))
    globalActions.notify('ok', t('toolbox.ksToastSample'))
    inputRef.current?.focus()
  }

  const clearAll = () => {
    setInput('')
    clearResult()
    inputRef.current?.focus()
  }

  const swapToInput = () => {
    if (!output) return
    setInput(output)
    if (mode === 'sym') setSymOp((prev) => (prev === 'encrypt' ? 'decrypt' : 'encrypt'))
    if (mode === 'asym' && asymOp === 'encrypt') setAsymOp('decrypt')
    setOutput('')
    setStatus(null)
    globalActions.notify('ok', t('toolbox.ksToastSwapped'))
    inputRef.current?.focus()
  }

  const modeName = (): string => {
    if (mode === 'sym') return symOp === 'encrypt' ? t('toolbox.ksOpEncrypt') : t('toolbox.ksOpDecrypt')
    if (mode === 'asym') {
      const map: Record<AsymOp, string> = {
        generate: t('toolbox.ksOpGen'),
        encrypt: t('toolbox.ksOpPubEncrypt'),
        decrypt: t('toolbox.ksOpPrivDecrypt'),
        sign: t('toolbox.ksOpSign'),
        verify: t('toolbox.ksOpVerify'),
      }
      return map[asymOp]
    }
    return `${hmac ? 'HMAC-' : ''}${hashAlgo}`
  }

  const algoName = (): string => {
    if (mode === 'sym') return 'AES-256-GCM'
    if (mode === 'asym') {
      const pss = asymOp === 'generate' ? genUse === 'sign' : asymOp === 'sign' || asymOp === 'verify'
      return `RSA-${bits} · ${pss ? 'PSS' : 'OAEP'}`
    }
    return `${hmac ? 'HMAC-' : ''}${hashAlgo}`
  }

  const runLabel = (): string => {
    if (busy) return t('toolbox.ksBusy')
    if (mode === 'sym') {
      return symOp === 'encrypt' ? t('toolbox.ksRunSymEnc') : t('toolbox.ksRunSymDec')
    }
    if (mode === 'asym') {
      const map: Record<AsymOp, string> = {
        generate: t('toolbox.ksRunAsymGen'),
        encrypt: t('toolbox.ksOpPubEncrypt'),
        decrypt: t('toolbox.ksOpPrivDecrypt'),
        sign: t('toolbox.ksOpSign'),
        verify: t('toolbox.ksOpVerify'),
      }
      return map[asymOp]
    }
    return t('toolbox.ksRunHash', { algo: `${hmac ? 'HMAC-' : ''}${hashAlgo}` })
  }

  const statusBadgeText = (): string => {
    if (busy) return t('toolbox.ksBadgeBusy')
    if (status) return status.kind === 'ok' ? t('toolbox.ksBadgeDone') : t('toolbox.ksBadgeErr')
    return t('toolbox.ksBadgeReady')
  }

  const statusText = (): string => {
    if (busy) return t('toolbox.ksStatusBusy')
    if (status) return status.text
    if (mode === 'asym' && !publicKey && !privateKey) return t('toolbox.ksStatusNoKeys')
    return t('toolbox.ksStatusIdle', { name: modeName() })
  }

  const statusTone = status ? (status.kind === 'ok' ? ' is-ok' : ' is-err') : ''
  const statusKind = !status ? 'idle' : status.kind === 'ok' ? 'ok' : 'err'
  const statusIcon: DialogIconName = statusKind === 'err' ? 'warning' : statusKind === 'ok' ? 'check' : 'shield'

  const inputSub = (): string => {
    if (mode === 'sym') {
      return symOp === 'encrypt' ? t('toolbox.ksInputSubSymEnc') : t('toolbox.ksInputSubSymDec')
    }
    if (mode === 'asym') {
      if (asymOp === 'generate') return t('toolbox.ksInputSubAsymGen')
      if (asymOp === 'verify') return t('toolbox.ksInputSubAsymVerify')
      return t('toolbox.ksInputSubAsym')
    }
    return t('toolbox.ksInputSubHash')
  }

  const outputSub = (): string => {
    if (mode === 'sym') {
      return symOp === 'encrypt' ? t('toolbox.ksOutputSubSymEnc') : t('toolbox.ksOutputSubSymDec')
    }
    if (mode === 'asym') {
      if (asymOp === 'generate') return t('toolbox.ksOutputSubAsymGen')
      if (asymOp === 'verify') return t('toolbox.ksOutputSubAsymVerify')
      if (asymOp === 'sign') return t('toolbox.ksOutputSubAsymSign')
      return t('toolbox.ksOutputSubAsym')
    }
    return t('toolbox.ksOutputSubHash', { fmt: hashFmt === 'hex' ? 'HEX' : 'Base64' })
  }

  const flowSteps = useMemo(() => {
    if (mode === 'sym') {
      return [t('toolbox.ksFlowSym1'), t('toolbox.ksFlowSym2'), t('toolbox.ksFlowSym3')]
    }
    if (mode === 'asym') {
      return [t('toolbox.ksFlowAsym1'), t('toolbox.ksFlowAsym2'), t('toolbox.ksFlowAsym3')]
    }
    return [t('toolbox.ksFlowHash1'), t('toolbox.ksFlowHash2'), t('toolbox.ksFlowHash3')]
  }, [mode, t])

  const inputBytes = useMemo(() => new TextEncoder().encode(input).length, [input])

  const renderPemField = (
    kind: 'pub' | 'priv' | 'sig',
    label: string,
    value: string,
    onChange: (value: string) => void,
    placeholder: string,
    isSig = false,
  ) => {
    const copyLabel =
      kind === 'pub'
        ? t('toolbox.ksCopyPub')
        : kind === 'priv'
          ? t('toolbox.ksCopyPriv')
          : t('toolbox.ksCopySig')
    return (
      <div className={`tk-ks-pem-field${isSig ? ' is-sig-field' : ''}`}>
        <div className="tk-ks-pem-head">
          <span className="tk-ks-pem-title">
            <span
              className={`tk-ks-dot${kind === 'priv' ? ' is-priv' : kind === 'sig' ? ' is-sig' : ''}`}
              aria-hidden="true"
            />
            <span>{label}</span>
          </span>
          <button
            type="button"
            className="tk-ks-mini"
            disabled={!value}
            onClick={() => void copy(value)}
          >
            <DialogIcon name="copy" size={11} />
            <span>{copyLabel}</span>
          </button>
        </div>
        <textarea
          className={`tk-ks-textarea tk-ks-pem${isSig ? ' is-sig' : ''}`}
          value={value}
          onChange={(e) => { clearResult(); onChange(e.target.value) }}
          placeholder={placeholder}
          aria-label={label}
          spellCheck={false}
        />
      </div>
    )
  }

  const modeGroup = (
    <section className="tk-ks-group">
      <div className="tk-ks-group-head">
        <DialogIcon name="list" size={13} />
        <span>{t('toolbox.ksGroupMode')}</span>
      </div>
      <SegControl<KsMode>
        ariaLabel={t('toolbox.ksGroupMode')}
        value={mode}
        onChange={changeMode}
        variant="mode"
        options={[
          { value: 'sym', label: t('toolbox.ksModeSym'), icon: 'shield' },
          { value: 'asym', label: t('toolbox.ksModeAsym'), icon: 'key' },
          { value: 'hash', label: t('toolbox.ksModeHash'), icon: 'hash' },
        ]}
      />
    </section>
  )

  const symControls = (
    <>
      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="sliders" size={13} />
          <span>{t('toolbox.ksGroupOp')}</span>
        </div>
        <SegControl<SymOp>
          ariaLabel={t('toolbox.ksGroupOp')}
          value={symOp}
          onChange={changeSymOp}
          options={[
            { value: 'encrypt', label: t('toolbox.ksOpEncrypt'), icon: 'shield' },
            { value: 'decrypt', label: t('toolbox.ksOpDecrypt'), icon: 'convert' },
          ]}
        />
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="key" size={13} />
          <span>{t('toolbox.ksGroupSymKey')}</span>
        </div>
        <div className="tk-ks-field">
          <div className="tk-ks-field-label">
            <span>{t('toolbox.ksKeyLabel')}</span>
            <span className="tk-ks-field-hint">{t('toolbox.ksKeyDerive')}</span>
          </div>
          <div className="tk-ks-input-row">
            <input
              className="tk-ks-input is-mono"
              type={showSymKey ? 'text' : 'password'}
              value={symKey}
              onChange={(e) => { clearResult(); setSymKey(e.target.value) }}
              placeholder={t('toolbox.ksSymKeyPh')}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="tk-ks-icon-btn"
              aria-label={showSymKey ? t('toolbox.ksHideKey') : t('toolbox.ksShowKey')}
              {...tipProps(showSymKey ? t('toolbox.ksHideKey') : t('toolbox.ksShowKey'))}
              onClick={() => setShowSymKey((prev) => !prev)}
            >
              <DialogIcon name={showSymKey ? 'eye-off' : 'eye'} size={15} />
            </button>
            <button
              type="button"
              className="tk-ks-icon-btn"
              aria-label={t('toolbox.ksGenRandomKey')}
              {...tipProps(t('toolbox.ksGenRandomKey'))}
              onClick={genSymKey}
            >
              <DialogIcon name="refresh" size={15} />
            </button>
          </div>
        </div>
        <div className="tk-ks-inline-key">
          <span className="tk-ks-mini is-accent">
            <DialogIcon name="shield" size={12} />
            <span>AES-256-GCM</span>
          </span>
          <span className="tk-ks-mini">
            <DialogIcon name="star" size={12} />
            <span>{t('toolbox.ksKeyTagRandom')}</span>
          </span>
        </div>
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="shield" size={13} />
          <span>{t('toolbox.ksGroupLocalNote')}</span>
        </div>
        <p className="tk-ks-note">{t('toolbox.ksSymNote')}</p>
      </section>
    </>
  )

  const asymControls = (
    <>
      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="sliders" size={13} />
          <span>{t('toolbox.ksGroupOp')}</span>
          {asymOp === 'generate' ? <span className="tk-ks-group-aside">{t('toolbox.ksAsideGen')}</span> : null}
        </div>
        <div className="tk-ks-ops" role="group" aria-label={t('toolbox.ksGroupOp')}>
          {(
            [
              { value: 'generate', label: t('toolbox.ksOpGen'), icon: 'star' },
              { value: 'encrypt', label: t('toolbox.ksOpPubEncrypt'), icon: 'shield' },
              { value: 'decrypt', label: t('toolbox.ksOpPrivDecrypt'), icon: 'convert' },
              { value: 'sign', label: t('toolbox.ksOpSign'), icon: 'edit' },
              { value: 'verify', label: t('toolbox.ksOpVerify'), icon: 'check' },
            ] as { value: AsymOp; label: string; icon: DialogIconName }[]
          ).map((op) => (
            <button
              key={op.value}
              type="button"
              className={`tk-ks-chip${asymOp === op.value ? ' on' : ''}`}
              aria-pressed={asymOp === op.value}
              onClick={() => changeAsymOp(op.value)}
            >
              <DialogIcon name={op.icon} size={13} />
              <span>{op.label}</span>
            </button>
          ))}
        </div>
      </section>

      {asymOp === 'generate' ? (
        <section className="tk-ks-group">
          <div className="tk-ks-group-head">
            <DialogIcon name="star" size={13} />
            <span>{t('toolbox.ksGroupKeyParams')}</span>
          </div>
          <div className="tk-ks-field">
            <div className="tk-ks-field-label">
              <span>{t('toolbox.ksKeyUse')}</span>
            </div>
            <SegControl<KeyUse>
              ariaLabel={t('toolbox.ksKeyUse')}
              value={genUse}
              onChange={(v) => { clearResult(); setGenUse(v) }}
              options={[
                { value: 'encrypt', label: t('toolbox.ksUseEncrypt') },
                { value: 'sign', label: t('toolbox.ksUseSign') },
              ]}
            />
          </div>
          <div className="tk-ks-field">
            <div className="tk-ks-field-label">
              <span>{t('toolbox.ksBits')}</span>
            </div>
            <SegControl<string>
              ariaLabel={t('toolbox.ksBits')}
              value={String(bits)}
              onChange={(v) => { clearResult(); setBits(Number(v)) }}
              options={[
                { value: '2048', label: '2048' },
                { value: '3072', label: '3072' },
                { value: '4096', label: '4096' },
              ]}
            />
          </div>
        </section>
      ) : null}

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="key" size={13} />
          <span>{t('toolbox.ksGroupKeyMaterial')}</span>
        </div>
        <p className="tk-ks-note">{t('toolbox.ksAsymMaterialNote')}</p>
        <div className="tk-ks-key-actions">
          <button
            type="button"
            className="tk-ks-mini is-accent"
            disabled={busy}
            onClick={() => void generateByClick()}
          >
            <DialogIcon name="star" size={12} />
            <span>{t('toolbox.ksGenTestPair')}</span>
          </button>
        </div>
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="shield" size={13} />
          <span>{t('toolbox.ksGroupLocalNote')}</span>
        </div>
        <p className="tk-ks-note">{t('toolbox.ksAsymNote')}</p>
      </section>
    </>
  )

  const hashControls = (
    <>
      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="sliders" size={13} />
          <span>{t('toolbox.ksHashAlgo')}</span>
        </div>
        <SegControl<HashAlgo>
          ariaLabel={t('toolbox.ksHashAlgo')}
          value={hashAlgo}
          onChange={changeHashAlgo}
          options={[
            { value: 'SHA-256', label: 'SHA-256' },
            { value: 'SHA-384', label: 'SHA-384' },
            { value: 'SHA-512', label: 'SHA-512' },
          ]}
        />
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="shield" size={13} />
          <span>{t('toolbox.ksGroupAuth')}</span>
        </div>
        <button
          type="button"
          className={`tk-ks-switch-row${hmac ? ' on' : ''}`}
          role="switch"
          aria-checked={hmac}
          onClick={toggleHmac}
        >
          <span className="tk-ks-switch" aria-hidden="true">
            <i />
          </span>
          <span className="tk-ks-switch-text">
            <strong>{t('toolbox.ksHmac')}</strong>
            <small>{t('toolbox.ksHmacHint')}</small>
          </span>
        </button>
        {hmac ? (
          <div className="tk-ks-field">
            <div className="tk-ks-field-label">
              <span>{t('toolbox.ksHmacKey')}</span>
            </div>
            <input
              className="tk-ks-input is-mono"
              type="password"
              value={hmacKey}
              onChange={(e) => { clearResult(); setHmacKey(e.target.value) }}
              placeholder={t('toolbox.ksHmacKeyPh')}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        ) : null}
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="document" size={13} />
          <span>{t('toolbox.ksGroupFmt')}</span>
        </div>
        <SegControl<'hex' | 'base64'>
          ariaLabel={t('toolbox.ksGroupFmt')}
          value={hashFmt}
          onChange={changeHashFmt}
          options={[
            { value: 'hex', label: 'HEX' },
            { value: 'base64', label: 'Base64' },
          ]}
        />
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-field">
          <div className="tk-ks-field-label">
            <DialogIcon name="check" size={12} />
            <span>{t('toolbox.ksExpectedLabel')}</span>
            <span className="tk-ks-field-hint">{t('toolbox.ksExpectedHint')}</span>
          </div>
          <input
            className="tk-ks-input is-mono"
            value={expected}
            onChange={(e) => { clearResult(); setExpected(e.target.value) }}
            placeholder={t('toolbox.ksExpectedPh')}
            spellCheck={false}
          />
        </div>
      </section>

      <section className="tk-ks-group">
        <div className="tk-ks-group-head">
          <DialogIcon name="bolt" size={13} />
          <span>{t('toolbox.ksGroupLocalNote')}</span>
        </div>
        <p className="tk-ks-note">{t('toolbox.ksHashNote')}</p>
      </section>
    </>
  )

  const dynamicControls = mode === 'sym' ? symControls : mode === 'asym' ? asymControls : hashControls

  const keyDeck =
    mode === 'asym' ? (
      <section className="tk-s2t-shell tk-ks-key-shell">
        <div className="tk-s2t-face tk-ks-face tk-ks-key-face">
          <header className="tk-s2t-card-head tk-ks-card-head">
            <span className="tk-s2t-card-ic tk-ks-card-ic is-amber">
              <DialogIcon name="key" size={15} />
            </span>
            <div className="tk-ks-card-titles">
              <h3>{asymOp === 'verify' ? t('toolbox.ksPemTitleSig') : t('toolbox.ksPemTitle')}</h3>
              <p>{t('toolbox.ksPemSub')}</p>
            </div>
            <span className="tk-s2t-grow" />
            <div className="tk-ks-actions">
              <span className="tk-ks-mini">
                <DialogIcon name="shield" size={12} />
                <span>{algoName()}</span>
              </span>
              <button
                type="button"
                className="tk-ks-mini is-accent"
                disabled={busy}
                onClick={() => void generateByClick()}
              >
                <DialogIcon name="star" size={12} />
                <span>{t('toolbox.ksOpGen')}</span>
              </button>
            </div>
          </header>
          <div className="tk-ks-pem-grid">
            {renderPemField(
              'pub',
              t('toolbox.ksPubLabel'),
              publicKey,
              setPublicKey,
              '-----BEGIN PUBLIC KEY-----',
            )}
            {renderPemField(
              'priv',
              t('toolbox.ksPrivLabel'),
              privateKey,
              setPrivateKey,
              '-----BEGIN PRIVATE KEY-----',
            )}
            {asymOp === 'verify'
              ? renderPemField(
                  'sig',
                  t('toolbox.ksSigLabel'),
                  signature,
                  setSignature,
                  t('toolbox.ksSigPh'),
                  true,
                )
              : null}
          </div>
        </div>
      </section>
    ) : null

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-ks-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-ks-side" aria-label={t('toolbox.keysign')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-ks-side-face">
            <div className="tk-s2t-brand tk-ks-brand">
              <span className="tk-s2t-mark" aria-hidden="true">
                <DialogIcon name="key" size={20} />
              </span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">CRYPTO · KEY</span>
                <h1>{t('toolbox.keysign')}</h1>
              </div>
              <span className={`tk-ks-badge${statusTone}`}>{statusBadgeText()}</span>
            </div>

            <div className="tk-ks-side-body">
              {modeGroup}
              {dynamicControls}

              <div className="tk-ks-flow-card">
                <div className="tk-ks-flow-title">
                  <DialogIcon name="star" size={13} />
                  <span>{t('toolbox.ksFlowTitle')}</span>
                </div>
                <div className="tk-ks-flow-steps">
                  {flowSteps.map((step, index) => (
                    <div key={step} className="tk-ks-flow-step">
                      <i>{index + 1}</i>
                      <span>{step}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-ks-side-foot">
              <button
                type="button"
                className="tk-halo"
                onClick={() => void run()}
                disabled={busy}
              >
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name={mode === 'hash' ? 'hash' : 'shield'} size={14} />
                  <span>{runLabel()}</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-ks-main">
          {keyDeck}

          <div className={`tk-ks-duo${mode !== 'asym' ? ' is-stack' : ''}`}>
            <section className="tk-s2t-shell tk-ks-card">
              <div className="tk-s2t-face tk-ks-face">
                <header className="tk-s2t-card-head tk-ks-card-head">
                  <span className="tk-s2t-card-ic tk-ks-card-ic is-blue">
                    <DialogIcon name="text" size={15} />
                  </span>
                  <div className="tk-ks-card-titles">
                    <h3>{t('toolbox.ksInputTitle')}</h3>
                    <p>{inputSub()}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <div className="tk-ks-actions">
                    <button
                      type="button"
                      className="tk-ks-mini"
                      onClick={() => void pasteInput()}
                    >
                      <DialogIcon name="import" size={12} />
                      <span>{t('toolbox.paste')}</span>
                    </button>
                    <button type="button" className="tk-ks-mini" onClick={fillSample}>
                      <DialogIcon name="bolt" size={12} />
                      <span>{t('toolbox.devSample')}</span>
                    </button>
                    <button type="button" className="tk-ks-mini is-danger" onClick={clearAll}>
                      <DialogIcon name="trash" size={12} />
                      <span>{t('toolbox.clear')}</span>
                    </button>
                  </div>
                </header>
                <textarea
                  ref={inputRef}
                  className="tk-ks-code"
                  value={input}
                  onChange={(e) => { clearResult(); setInput(e.target.value) }}
                  placeholder={t('toolbox.ksInputPh')}
                  aria-label={t('toolbox.ksInputTitle')}
                  spellCheck={false}
                  wrap="soft"
                />
                <footer className="tk-ks-card-foot">
                  <span className="tk-ks-mini">
                    <DialogIcon name="text" size={12} />
                    <span>{t('toolbox.ksCharsN', { n: input.length.toLocaleString() })}</span>
                  </span>
                  <span className="tk-ks-foot-meta">{`UTF-8 · ${inputBytes} bytes`}</span>
                </footer>
              </div>
            </section>

            <section className="tk-s2t-shell tk-ks-card">
              <div className="tk-s2t-face tk-ks-face">
                <header className="tk-s2t-card-head tk-ks-card-head">
                  <span className="tk-s2t-card-ic tk-ks-card-ic">
                    <DialogIcon name="document" size={15} />
                  </span>
                  <div className="tk-ks-card-titles">
                    <h3>{t('toolbox.ksOutputTitle')}</h3>
                    <p>{outputSub()}</p>
                  </div>
                  <span className="tk-s2t-grow" />
                  <div className="tk-ks-actions">
                    <button
                      type="button"
                      className="tk-ks-mini is-accent"
                      disabled={!output}
                      onClick={() => void copy(output)}
                    >
                      <DialogIcon name="copy" size={12} />
                      <span>{t('toolbox.ksCopyResult')}</span>
                    </button>
                    <button
                      type="button"
                      className="tk-ks-mini"
                      disabled={!output}
                      onClick={swapToInput}
                    >
                      <DialogIcon name="convert" size={12} />
                      <span>{t('toolbox.ksSwapToInput')}</span>
                    </button>
                  </div>
                </header>
                <textarea
                  className="tk-ks-code"
                  value={output}
                  readOnly
                  placeholder={t('toolbox.ksOutputPh')}
                  aria-label={t('toolbox.ksOutputTitle')}
                  spellCheck={false}
                  wrap="soft"
                />
                <footer className="tk-ks-card-foot">
                  <div
                    className={`tk-ks-status${statusKind === 'ok' ? ' is-ok' : statusKind === 'err' ? ' is-err' : ''}`}
                    role={statusKind === 'err' ? 'alert' : 'status'}
                  >
                    <span className="tk-ks-status-ic">
                      <DialogIcon name={statusIcon} size={13} />
                    </span>
                    <span>{statusText()}</span>
                  </div>
                  <span className="tk-ks-foot-meta">
                    {output ? `${output.length.toLocaleString()} chars` : '—'}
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