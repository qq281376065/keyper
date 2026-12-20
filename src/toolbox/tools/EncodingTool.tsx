import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { useIncomingText } from './bridge'
import { useTextDrop } from './common'
import { DevDownloadButton, DevSendMenu } from './dev/ui'
import { usePersistentState } from './useToolStorage'
import {
  runEncoding,
  utf8ByteLength,
  type EncodingDirection,
  type EncodingError,
  type EncodingMode,
  type EncodingResult,
} from './dev/encoding'

const SAMPLES: Record<EncodingMode, Record<EncodingDirection, string>> = {
  url: {
    encode: 'https://example.com/搜索?q=你好 世界&tag=dev',
    decode: '%E4%BD%A0%E5%A5%BD%20%E4%B8%96%E7%95%8C%20%F0%9F%91%8B',
  },
  unicode: {
    encode: '你好，世界 👋 Hello',
    decode: '\\u4F60\\u597D\\uFF0C\\u4E16\\u754C \\uD83D\\uDC4B Hello',
  },
  escape: {
    encode: '第一行\n\t"引号" 与 \\ 反斜杠',
    decode: '第一行\\n\\t\\"引号\\" 与 \\\\ 反斜杠 \\u4F60\\u597D',
  },
}

const MODE_OPTIONS: Array<{ value: EncodingMode; shortKey: MsgKey }> = [
  { value: 'url', shortKey: 'toolbox.encModeUrlShort' },
  { value: 'unicode', shortKey: 'toolbox.encModeUnicodeShort' },
  { value: 'escape', shortKey: 'toolbox.encModeEscapeShort' },
]

function isAnySample(text: string): boolean {
  return (Object.keys(SAMPLES) as EncodingMode[]).some(
    (mode) => SAMPLES[mode].encode === text || SAMPLES[mode].decode === text,
  )
}

export function EncodingTool() {
  const { t } = useI18n()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copiedTimer = useRef<number | null>(null)

  const [input, setInput] = usePersistentState('encoding', 'input', '')
  const [mode, setMode] = usePersistentState<EncodingMode>('encoding', 'mode', 'url')
  const [dir, setDir] = usePersistentState<EncodingDirection>('encoding', 'dir', 'encode')
  const [live, setLive] = usePersistentState('encoding', 'live', true)
  const [wrapOut, setWrapOut] = usePersistentState('encoding', 'wrapOut', true)
  const [manual, setManual] = useState<EncodingResult | null>(null)
  const [copied, setCopied] = useState(false)

  const auto = useMemo(() => runEncoding(mode, dir, input), [mode, dir, input])
  const res = live ? auto : manual
  const hasInput = input !== ''
  const outText = res?.ok ? res.text : ''
  const bytesIn = useMemo(() => utf8ByteLength(input), [input])
  const ratio =
    res?.ok && hasInput && res.text !== ''
      ? `${Math.round((res.text.length / Math.max(1, input.length)) * 100)}%`
      : '—'

  const statusKind: 'ok' | 'err' | 'idle' = !hasInput ? 'idle' : res === null ? 'idle' : res.ok ? 'ok' : 'err'
  const statusText = !hasInput
    ? t('toolbox.encStatusIdle')
    : res === null
      ? t('toolbox.encStatusPending')
      : res.ok
        ? t(dir === 'encode' ? 'toolbox.encStatusDoneEncode' : 'toolbox.encStatusDoneDecode')
        : t('toolbox.encStatusFailed')

  const modeShort = t(MODE_OPTIONS.find((item) => item.value === mode)?.shortKey ?? 'toolbox.encModeUrlShort')
  const dirShort = t(dir === 'encode' ? 'toolbox.encDirShortEncode' : 'toolbox.encDirShortDecode')
  const flowTag = `${dir === 'encode' ? 'ENCODE' : 'DECODE'} · ${live ? 'LIVE' : 'MANUAL'}`
  const canSwap = !!(res && res.ok && res.text !== '')
  const canCopy = canSwap

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const applyInput = useCallback(
    (value: string) => {
      setInput(value)
      setManual(null)
      setCopied(false)
    },
    [setInput],
  )

  const textDrop = useTextDrop(
    (text, file) => {
      applyInput(text)
      globalActions.notify('ok', t('toolbox.fileImported', { name: file.name }))
    },
    {
      onError: (kind) => {
        if (kind === 'tooLarge') globalActions.notify('err', t('toolbox.fileTooLarge', { n: 5 }))
        else if (kind === 'empty') globalActions.notify('err', t('toolbox.fileEmpty'))
        else globalActions.notify('err', t('toolbox.fileReadFailed'))
      },
    },
  )

  const receiveText = useCallback(
    (text: string) => {
      applyInput(text)
      window.setTimeout(() => inputRef.current?.focus(), 0)
      globalActions.notify('ok', t('toolbox.receivedText', { name: t('toolbox.encoding') }))
    },
    [applyInput, t],
  )
  useIncomingText('encoding', receiveText)

  const errorText = useCallback(
    (error: EncodingError): string => {
      const params = { n: error.index, around: error.around ?? '' }
      switch (error.kind) {
        case 'urlEncodeFailed':
          return t('toolbox.encErrUrlEncode')
        case 'urlInvalidEscape':
          return t('toolbox.encErrUrlEscape', params)
        case 'urlInvalidUtf8':
          return t('toolbox.encErrUrlUtf8', params)
        case 'unicodeInvalidEscape':
          return t('toolbox.encErrUniEscape', params)
        case 'unicodeOutOfRange':
          return t('toolbox.encErrUniRange', params)
        case 'escapeInvalidUnicode':
          return t('toolbox.encErrEscUni', params)
        case 'escapeInvalidHex':
          return t('toolbox.encErrEscHex', params)
        default:
          return t('toolbox.encStatusFailed')
      }
    },
    [t],
  )

  const convertNow = useCallback(() => {
    if (input === '') {
      globalActions.notify('err', t('toolbox.encConvertNeedInput'))
      return
    }
    const next = runEncoding(mode, dir, input)
    setManual(next)
    if (!next.ok) globalActions.notify('err', t('toolbox.encConvertFailedToast'))
    else globalActions.notify('ok', t(dir === 'encode' ? 'toolbox.encStatusDoneEncode' : 'toolbox.encStatusDoneDecode'))
  }, [input, mode, dir, t])

  const paste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      applyInput(text)
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const fillSample = useCallback(() => {
    applyInput(SAMPLES[mode][dir])
    focusInput()
    globalActions.notify('ok', t('toolbox.encSampleLoaded'))
  }, [applyInput, mode, dir, focusInput, t])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const changeMode = useCallback(
    (nextMode: EncodingMode) => {
      const sampleBefore = isAnySample(input)
      setMode(nextMode)
      if (sampleBefore) setInput(SAMPLES[nextMode][dir])
      setManual(null)
      setCopied(false)
    },
    [input, dir],
  )

  const changeDir = useCallback(
    (nextDir: EncodingDirection) => {
      const sampleBefore = isAnySample(input)
      setDir(nextDir)
      if (sampleBefore) setInput(SAMPLES[mode][nextDir])
      setManual(null)
      setCopied(false)
    },
    [input, mode],
  )

  const changeLive = useCallback(
    (checked: boolean) => {
      setLive(checked)
      setManual(checked ? null : auto)
    },
    [auto],
  )

  const swap = useCallback(() => {
    if (res === null) {
      globalActions.notify('err', t('toolbox.encSwapNoResult'))
      return
    }
    if (!res.ok) {
      globalActions.notify('err', t('toolbox.encSwapBad'))
      return
    }
    if (!res.text) {
      globalActions.notify('err', t('toolbox.encSwapEmpty'))
      return
    }
    const nextDir: EncodingDirection = dir === 'encode' ? 'decode' : 'encode'
    const nextText = res.text
    setInput(nextText)
    setDir(nextDir)
    setManual(live ? null : runEncoding(mode, nextDir, nextText))
    setCopied(false)
    focusInput()
    globalActions.notify('ok', t('toolbox.encSwapDone'))
  }, [res, dir, live, mode, focusInput, t])

  const copyOut = useCallback(async () => {
    if (res === null) {
      globalActions.notify('err', t('toolbox.encCopyNoResult'))
      return
    }
    if (!res.ok) {
      globalActions.notify('err', t('toolbox.encCopyBad'))
      return
    }
    if (!res.text) {
      globalActions.notify('err', t('toolbox.encCopyEmpty'))
      return
    }
    const ok = await copyText(res.text)
    if (!ok) {
      globalActions.notify('err', t('toolbox.copyFailed'))
      return
    }
    globalActions.notify('ok', t('toolbox.encCopiedToast'))
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [res, t])

  const tip = useMemo(() => {
    if (mode === 'url') {
      return {
        name: t('toolbox.encModeUrlName'),
        code: t('toolbox.encTipUrlCode'),
        example: t(dir === 'encode' ? 'toolbox.encTipUrlExampleEncode' : 'toolbox.encTipUrlExampleDecode'),
        note: t('toolbox.encTipUrlNote'),
      }
    }
    if (mode === 'unicode') {
      return {
        name: t('toolbox.encModeUnicodeName'),
        code: t(dir === 'encode' ? 'toolbox.encTipUniCodeEncode' : 'toolbox.encTipUniCodeDecode'),
        example: t(dir === 'encode' ? 'toolbox.encTipUniExampleEncode' : 'toolbox.encTipUniExampleDecode'),
        note: t('toolbox.encTipUniNote'),
      }
    }
    return {
      name: t('toolbox.encModeEscapeName'),
      code: t(dir === 'encode' ? 'toolbox.encTipEscCodeEncode' : 'toolbox.encTipEscCodeDecode'),
      example: t(dir === 'encode' ? 'toolbox.encTipEscExampleEncode' : 'toolbox.encTipEscExampleDecode'),
      note: t('toolbox.encTipEscNote'),
    }
  }, [mode, dir, t])

  const inputTitle = t('toolbox.encInputTitle')
  const outputTitle = t('toolbox.encOutputTitle')

  let outputBody: ReactNode
  if (!hasInput) {
    outputBody = <pre className="tk-enc-pre"><span className="tk-enc-placeholder">{t('toolbox.encWaitOut')}</span></pre>
  } else if (res === null) {
    outputBody = <pre className="tk-enc-pre"><span className="tk-enc-placeholder">{t('toolbox.encPendingOut')}</span></pre>
  } else if (!res.ok) {
    outputBody = (
      <div className="tk-enc-error" role="alert">
        <DialogIcon name="warning" size={14} />
        <span>{errorText(res.error)}</span>
      </div>
    )
  } else if (res.text === '') {
    outputBody = <pre className="tk-enc-pre"><span className="tk-enc-placeholder">{t('toolbox.encEmptyOut')}</span></pre>
  } else {
    outputBody = <pre className="tk-enc-pre">{res.text}</pre>
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-b64-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-b64-side" aria-label={t('toolbox.encoding')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-b64-side-face">
            <div className="tk-s2t-brand tk-b64-brand">
              <span className="tk-s2t-mark">ENC</span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">ENCODE / ESCAPE</span>
                <h1>{t('toolbox.encoding')}</h1>
              </div>
            </div>

            <div className="tk-b64-side-body">
              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.encGroupMode')}</span>
                  <em>MODE</em>
                </span>
                <div className="tk-s2t-pair tk-b64-pair-3" role="group" aria-label={t('toolbox.encGroupMode')}>
                  {MODE_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={mode === item.value ? 'on' : ''}
                      aria-pressed={mode === item.value}
                      onClick={() => changeMode(item.value)}
                    >
                      {t(item.shortKey)}
                    </button>
                  ))}
                </div>
                <div className="tk-b64-rule-tip">
                  <strong>{tip.name}</strong>
                  <code>{tip.code}</code>
                  <span className="tk-b64-rule-example">{tip.example}</span>
                  <span className="tk-b64-rule-note">{tip.note}</span>
                </div>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.encGroupDir')}</span>
                  <em>DIRECTION</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.encGroupDir')}>
                  <button
                    type="button"
                    className={dir === 'encode' ? 'on' : ''}
                    aria-pressed={dir === 'encode'}
                    onClick={() => changeDir('encode')}
                  >
                    {t('toolbox.encDirEncode')}
                  </button>
                  <button
                    type="button"
                    className={dir === 'decode' ? 'on' : ''}
                    aria-pressed={dir === 'decode'}
                    onClick={() => changeDir('decode')}
                  >
                    {t('toolbox.encDirDecode')}
                  </button>
                </div>
              </div>

              <div className="tk-b64-divider" aria-hidden="true" />

              <div className="tk-b64-switches" role="group" aria-label={t('toolbox.encGroupOptions')}>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.encOptLive')}</span>
                  <input type="checkbox" checked={live} onChange={(e) => changeLive(e.target.checked)} />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
                <label className="tk-s2t-check tk-b64-check">
                  <span className="tk-s2t-check-text">{t('toolbox.encOptWrap')}</span>
                  <input
                    type="checkbox"
                    checked={wrapOut}
                    onChange={(e) => setWrapOut(e.target.checked)}
                  />
                  <span className="tk-s2t-switch" aria-hidden="true" />
                </label>
              </div>

              <div className="tk-b64-stats" role="group" aria-label={t('toolbox.encGroupStats')}>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.encStatChars')}</small>
                  <b>{t('toolbox.encCharsN', { n: input.length })}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.encStatBytes')}</small>
                  <b>{t('toolbox.encBytesN', { n: bytesIn })}</b>
                </div>
                <div className="tk-b64-stat">
                  <small>{t('toolbox.encStatRatio')}</small>
                  <b>{ratio}</b>
                </div>
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-b64-side-foot">
              <button type="button" className="tk-halo" onClick={convertNow}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <span>{t('toolbox.encConvert')}</span>
                  <DialogIcon name="arrow-right" size={14} />
                </span>
              </button>
            </div>
          </div>
        </aside>

        <div className="tk-s2t-right tk-b64-right">
          <section className="tk-s2t-shell tk-s2t-card tk-b64-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-b64-card-face">
              <header className="tk-s2t-card-head tk-b64-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="text" size={15} />
                </span>
                <div className="tk-b64-card-titles">
                  <div className="tk-b64-card-title-row">
                    <span className="tk-b64-num">01</span>
                    <h3>{inputTitle}</h3>
                    <span className="tk-b64-title-sub">{t('toolbox.encInputSub')}</span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-tools">
                  <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                    <DialogIcon name="import" size={13} />
                    <span>{t('toolbox.paste')}</span>
                  </button>
                  <button type="button" className="tk-card-mini" onClick={fillSample}>
                    <DialogIcon name="bolt" size={13} />
                    <span>{t('toolbox.sample')}</span>
                  </button>
                  <button type="button" className="tk-card-mini is-danger" onClick={clearInput}>
                    <DialogIcon name="trash" size={13} />
                    <span>{t('toolbox.clear')}</span>
                  </button>
                </div>
              </header>

              <div
                className={`tk-b64-well${textDrop.dragging ? ' is-dragging' : ''}`}
                {...textDrop.bind}
              >
                {textDrop.dragging && (
                  <div className="tx-dropmask" aria-hidden="true">
                    <DialogIcon name="import" size={16} />
                    <span>{t('toolbox.dropFileHere')}</span>
                  </div>
                )}
                <textarea
                  ref={inputRef}
                  className="tk-b64-textarea"
                  value={input}
                  onChange={(e) => applyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault()
                      convertNow()
                    }
                  }}
                  placeholder={t('toolbox.encInputPh')}
                  spellCheck={false}
                  aria-label={t('toolbox.encInputAria')}
                />
                <div className="tk-b64-well-foot">
                  <span className="tk-b64-shortcut">
                    <kbd>Ctrl</kbd>
                    <span>+</span>
                    <kbd>Enter</kbd>
                    <span>{t('toolbox.encShortcutConvert')}</span>
                  </span>
                </div>
              </div>
            </div>
          </section>

          <div className="tk-b64-flow">
            <span className="tk-b64-flow-line" />
            <span className="tk-b64-flow-tag">{flowTag}</span>
            <button
              type="button"
              className="tk-b64-swap"
              disabled={!canSwap}
              onClick={swap}
              aria-label={t('toolbox.encSwapTip')}
              {...tipProps(t('toolbox.encSwapTip'))}
            >
              <DialogIcon name="convert" size={15} />
            </button>
            <span className="tk-b64-flow-tag is-optional">CTRL ↵</span>
            <span className="tk-b64-flow-line" />
          </div>

          <section className="tk-s2t-shell tk-s2t-card tk-b64-card">
            <div className="tk-s2t-face tk-s2t-card-face tk-b64-card-face">
              <header className="tk-s2t-card-head tk-b64-card-head">
                <span className="tk-s2t-card-ic is-out">
                  <DialogIcon name="document" size={15} />
                </span>
                <div className="tk-b64-card-titles">
                  <div className="tk-b64-card-title-row">
                    <span className="tk-b64-num">02</span>
                    <h3>{outputTitle}</h3>
                    <span className="tk-b64-title-sub">
                      {t(dir === 'encode' ? 'toolbox.encOutputSubEncode' : 'toolbox.encOutputSubDecode')}
                    </span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-head-badges">
                  <span
                    className={`tk-b64-status is-${statusKind}`}
                    role={statusKind === 'err' ? 'alert' : 'status'}
                    aria-live={statusKind === 'err' ? 'assertive' : 'polite'}
                  >
                    <i />
                    <span>{statusText}</span>
                  </span>
                  <span className="tk-b64-format">{modeShort.toUpperCase()}</span>
                </div>
              </header>

              <div className={`tk-b64-well is-out${wrapOut ? '' : ' is-nowrap'}`}>
                <div className="tk-b64-well-body">{outputBody}</div>
                <div className="tk-b64-well-foot is-result">
                  <div className="tk-b64-chips">
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.encOutCountLabel')}</span>
                      <b>{res?.ok && hasInput ? t('toolbox.encCharsN', { n: res.text.length }) : '—'}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.encOutModeLabel')}</span>
                      <b>{`${modeShort} · ${dirShort}`}</b>
                    </span>
                  </div>
                  <div className="tk-md5-out-actions">
                    <DevSendMenu
                      value={outText}
                      targets={[
                        { id: 'base64', label: t('toolbox.base64') },
                        { id: 'md5', label: t('toolbox.md5') },
                      ]}
                      disabled={!canCopy}
                    />
                    <DevDownloadButton
                      value={outText}
                      filename={`keyper-encoding-${mode}-${dir}.txt`}
                      label={t('toolbox.exportFile')}
                      disabled={!canCopy}
                    />
                    <button
                      type="button"
                      className={`tk-b64-copy${copied ? ' is-copied' : ''}`}
                      disabled={!canCopy}
                      onClick={() => void copyOut()}
                    >
                      <span>{copied ? t('toolbox.copied') : t('toolbox.encCopyResult')}</span>
                      <DialogIcon name={copied ? 'check' : 'copy'} size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

export default EncodingTool