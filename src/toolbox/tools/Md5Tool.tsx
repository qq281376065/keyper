import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { useIncomingText } from './bridge'
import { useFileDrop, useTextDrop } from './common'
import {
  MD5_MAX_BYTES,
  MD5_MAX_FILE_BYTES,
  formatBytes,
  groupMd5,
  md5File,
  md5Utf8,
  normalizeMd5,
} from './dev/md5'
import { utf8ByteLength } from './dev/encoding'
import { DevDownloadButton, DevSendMenu } from './dev/ui'
import { usePersistentState } from './useToolStorage'

type Md5Case = 'lower' | 'upper'
type Md5Format = 'plain' | 'groups'
type Md5Source = 'text' | 'file'

const SAMPLE = 'Keyper 工具箱 · MD5 转换 🚀'

const CASE_OPTIONS: Array<{ value: Md5Case; labelKey: MsgKey }> = [
  { value: 'lower', labelKey: 'toolbox.md5CaseLower' },
  { value: 'upper', labelKey: 'toolbox.md5CaseUpper' },
]

const FORMAT_OPTIONS: Array<{ value: Md5Format; labelKey: MsgKey }> = [
  { value: 'plain', labelKey: 'toolbox.md5FormatPlain' },
  { value: 'groups', labelKey: 'toolbox.md5FormatGroups' },
]

export function Md5Tool() {
  const { t } = useI18n()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const copiedTimer = useRef<number | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const [source, setSource] = useState<Md5Source>('text')
  const [input, setInput] = usePersistentState('md5', 'input', '')
  const [caseMode, setCaseMode] = usePersistentState<Md5Case>('md5', 'case', 'lower')
  const [format, setFormat] = usePersistentState<Md5Format>('md5', 'format', 'plain')
  const [live, setLive] = usePersistentState('md5', 'live', true)
  const [expected, setExpected] = usePersistentState('md5', 'expected', '')
  const [manual, setManual] = useState<string | null>(null)
  const [autoHash, setAutoHash] = useState('')
  const [copied, setCopied] = useState(false)

  const [file, setFile] = useState<File | null>(null)
  const [fileHash, setFileHash] = useState('')
  const [fileError, setFileError] = useState('')
  const [hashing, setHashing] = useState(false)
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null)

  const bytes = useMemo(() => utf8ByteLength(input), [input])
  const tooLarge = bytes > MD5_MAX_BYTES
  const hasInput = source === 'text' ? input !== '' : !!file
  const debounced = source === 'text' && hasInput && !tooLarge

  useEffect(() => {
    if (source !== 'text' || !live) return
    if (!debounced) {
      setAutoHash('')
      return
    }
    const timer = window.setTimeout(() => setAutoHash(md5Utf8(input)), 120)
    return () => window.clearTimeout(timer)
  }, [input, live, debounced, source])

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
      abortRef.current?.abort()
    },
    [],
  )

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const applyInput = useCallback(
    (value: string) => {
      if (input !== value) setAutoHash('')
      setInput(value)
      setManual(null)
      setCopied(false)
    },
    [input, setInput],
  )

  const hashText = useCallback(() => {
    if (tooLarge) return ''
    if (live) return manual ?? autoHash
    return manual ?? ''
  }, [autoHash, live, manual, tooLarge])

  const textStale = source === 'text' && !live && hasInput && !tooLarge && !manual
  const rawHash = source === 'text' ? hashText() : fileHash
  const hash = textStale || fileError || hashing ? '' : rawHash
  const displayHash = caseMode === 'upper' ? hash.toUpperCase() : hash
  const canCopy = !!hash && !textStale && !hashing && !fileError
  const progressPercent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0

  const expectedTrimmed = expected.trim()
  const expectedNorm = expectedTrimmed ? normalizeMd5(expectedTrimmed) : null
  const expectedInvalid = !!expectedTrimmed && expectedNorm === null
  const verifyState: 'idle' | 'match' | 'mismatch' | 'invalid' | 'pending' = !expectedTrimmed
    ? 'idle'
    : expectedInvalid
      ? 'invalid'
      : hashing || textStale
        ? 'pending'
        : !hash
          ? 'idle'
          : expectedNorm === hash.toLowerCase()
            ? 'match'
            : 'mismatch'

  let statusKind: 'ok' | 'err' | 'idle'
  let statusText: string
  if (source === 'file') {
    if (hashing) {
      statusKind = 'idle'
      statusText = t('toolbox.md5Hashing', { percent: progressPercent })
    } else if (fileError) {
      statusKind = 'err'
      statusText = fileError
    } else if (!file) {
      statusKind = 'idle'
      statusText = t('toolbox.md5StatusIdle')
    } else {
      statusKind = 'ok'
      statusText = t('toolbox.md5StatusDone')
    }
  } else if (!hasInput) {
    statusKind = 'idle'
    statusText = t('toolbox.md5StatusIdle')
  } else if (tooLarge) {
    statusKind = 'err'
    statusText = t('toolbox.md5StatusTooLarge')
  } else if (textStale) {
    statusKind = 'idle'
    statusText = t('toolbox.md5StatusPending')
  } else {
    statusKind = 'ok'
    statusText = t('toolbox.md5StatusDone')
  }

  const caseLabel = t(caseMode === 'upper' ? 'toolbox.md5CaseUpperLabel' : 'toolbox.md5CaseLowerLabel')
  const fmtLabel = t(format === 'groups' ? 'toolbox.md5FormatGroupsLabel' : 'toolbox.md5FormatPlainLabel')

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
    setSource('text')
    applyInput(SAMPLE)
    focusInput()
    globalActions.notify('ok', t('toolbox.md5SampleLoaded'))
  }, [applyInput, focusInput, t])

  const clearInput = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    if (source === 'file') {
      setFile(null)
      setFileHash('')
      setFileError('')
      setProgress(null)
      setHashing(false)
      setCopied(false)
    } else {
      applyInput('')
      focusInput()
    }
  }, [applyInput, focusInput, source])

  const runFileHash = useCallback(
    async (target: File) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setHashing(true)
      setFileError('')
      setFileHash('')
      setProgress({ loaded: 0, total: target.size })
      setCopied(false)
      try {
        const next = await md5File(target, {
          signal: controller.signal,
          onProgress: (loaded, total) => {
            if (!controller.signal.aborted) setProgress({ loaded, total })
          },
        })
        if (!controller.signal.aborted) {
          setFileHash(next)
          setHashing(false)
          setProgress({ loaded: target.size, total: target.size })
          globalActions.notify('ok', t('toolbox.md5FileDoneToast', { name: target.name }))
        }
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
          return
        }
        setHashing(false)
        setFileError(t('toolbox.md5FileReadFailed'))
      }
    },
    [t],
  )

  const chooseFile = useCallback(
    (next: File | null) => {
      if (!next) return
      if (next.size > MD5_MAX_FILE_BYTES) {
        abortRef.current?.abort()
        setHashing(false)
        setCopied(false)
        setFile(null)
        setFileHash('')
        setFileError(t('toolbox.md5FileTooLarge', { n: Math.round(MD5_MAX_FILE_BYTES / 1024 / 1024) }))
        return
      }
      setFile(next)
      setCopied(false)
      void runFileHash(next)
    },
    [runFileHash, t],
  )

  const fileDrop = useFileDrop((dropped) => chooseFile(dropped))

  const textDrop = useTextDrop(
    (text, dropped) => {
      applyInput(text)
      globalActions.notify('ok', t('toolbox.fileImported', { name: dropped.name }))
    },
    {
      onError: (kind) => {
        if (kind === 'tooLarge') globalActions.notify('err', t('toolbox.fileTooLarge', { n: 5 }))
        else if (kind === 'empty') globalActions.notify('err', t('toolbox.fileEmpty'))
        else globalActions.notify('err', t('toolbox.fileReadFailed'))
      },
    },
  )

  const computeNow = useCallback(() => {
    if (source === 'file') {
      if (!file) {
        globalActions.notify('err', t('toolbox.md5NeedFile'))
        return
      }
      void runFileHash(file)
      return
    }
    if (input === '') {
      globalActions.notify('err', t('toolbox.md5NeedInput'))
      return
    }
    if (tooLarge) {
      setManual(null)
      globalActions.notify('err', t('toolbox.md5TooLargeToast'))
      return
    }
    setManual(md5Utf8(input))
    globalActions.notify('ok', t('toolbox.md5UpdatedToast'))
  }, [file, input, runFileHash, source, t, tooLarge])

  const changeLive = useCallback(
    (checked: boolean) => {
      setLive(checked)
      if (checked) {
        setManual(null)
        if (input !== '' && !tooLarge) setAutoHash(md5Utf8(input))
      } else {
        setManual(input !== '' && !tooLarge ? md5Utf8(input) : null)
      }
    },
    [input, setLive, tooLarge],
  )

  const changeSource = useCallback(
    (next: Md5Source) => {
      if (next === source) return
      setSource(next)
      setManual(null)
      setCopied(false)
      if (next === 'text') {
        abortRef.current?.abort()
        abortRef.current = null
        setHashing(false)
        if (live && input !== '' && !tooLarge) setAutoHash(md5Utf8(input))
      }
    },
    [input, live, source, tooLarge],
  )

  const copyOut = useCallback(async () => {
    if (!hash) return
    const ok = await copyText(caseMode === 'upper' ? hash.toUpperCase() : hash)
    if (!ok) {
      globalActions.notify('err', t('toolbox.copyFailed'))
      return
    }
    globalActions.notify('ok', t('toolbox.md5CopiedToast'))
    setCopied(true)
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [hash, caseMode, t])

  const receiveText = useCallback(
    (text: string) => {
      setSource('text')
      applyInput(text)
      window.setTimeout(() => inputRef.current?.focus(), 0)
      globalActions.notify('ok', t('toolbox.receivedText', { name: t('toolbox.md5') }))
    },
    [applyInput, t],
  )
  useIncomingText('md5', receiveText)

  const inputTitle = source === 'file' ? t('toolbox.md5FileInputTitle') : t('toolbox.md5InputTitle')
  const outputTitle = t('toolbox.md5OutputTitle')
  const charsN = t('toolbox.encCharsN', { n: input.length })
  const bytesN = t('toolbox.encBytesN', { n: bytes })
  const activeHash = displayHash
  const sendTargets = [
    { id: 'encoding' as const, label: t('toolbox.encoding') },
    { id: 'base64' as const, label: t('toolbox.base64') },
  ]

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-b64-app">
        <aside className="tk-s2t-shell tk-s2t-side tk-b64-side" aria-label={t('toolbox.md5')}>
          <div className="tk-s2t-face tk-s2t-side-face tk-b64-side-face">
            <div className="tk-s2t-brand tk-b64-brand">
              <span className="tk-s2t-mark">MD5</span>
              <div className="tk-s2t-brand-text">
                <span className="tk-s2t-kicker">HASH / 128 BIT</span>
                <h1>{t('toolbox.md5')}</h1>
              </div>
            </div>

            <div className="tk-b64-side-body">
              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5GroupSource')}</span>
                  <em>SOURCE</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.md5GroupSource')}>
                  <button
                    type="button"
                    className={source === 'text' ? 'on' : ''}
                    aria-pressed={source === 'text'}
                    onClick={() => changeSource('text')}
                  >
                    {t('toolbox.md5SourceText')}
                  </button>
                  <button
                    type="button"
                    className={source === 'file' ? 'on' : ''}
                    aria-pressed={source === 'file'}
                    onClick={() => changeSource('file')}
                  >
                    {t('toolbox.md5SourceFile')}
                  </button>
                </div>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5GroupCase')}</span>
                  <em>CASE</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.md5GroupCase')}>
                  {CASE_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={caseMode === item.value ? 'on' : ''}
                      aria-pressed={caseMode === item.value}
                      onClick={() => setCaseMode(item.value)}
                    >
                      {t(item.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5GroupFormat')}</span>
                  <em>FORMAT</em>
                </span>
                <div className="tk-s2t-pair" role="group" aria-label={t('toolbox.md5GroupFormat')}>
                  {FORMAT_OPTIONS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={format === item.value ? 'on' : ''}
                      aria-pressed={format === item.value}
                      onClick={() => setFormat(item.value)}
                    >
                      {t(item.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tk-b64-divider" aria-hidden="true" />

              {source === 'text' && (
                <div className="tk-b64-switches" role="group" aria-label={t('toolbox.md5GroupOptions')}>
                  <label className="tk-s2t-check tk-b64-check">
                    <span className="tk-s2t-check-text">{t('toolbox.md5OptLive')}</span>
                    <input type="checkbox" checked={live} onChange={(e) => changeLive(e.target.checked)} />
                    <span className="tk-s2t-switch" aria-hidden="true" />
                  </label>
                </div>
              )}

              <div className="tk-b64-group">
                <span className="tk-b64-glabel">
                  <span>{t('toolbox.md5ExpectedLabel')}</span>
                  <em>VERIFY</em>
                </span>
                <input
                  className={`tk-b64-input tk-md5-expected-input${expectedInvalid ? ' is-invalid' : ''}`}
                  value={expected}
                  onChange={(e) => setExpected(e.target.value)}
                  placeholder={t('toolbox.md5ExpectedPh')}
                  spellCheck={false}
                  aria-label={t('toolbox.md5ExpectedLabel')}
                  aria-invalid={expectedInvalid}
                />
                {expectedInvalid && <span className="tk-md5-expected-err">{t('toolbox.md5ExpectedInvalid')}</span>}
              </div>

              {source === 'text' ? (
                <div className="tk-b64-rule-tip">
                  <strong>{t('toolbox.md5RuleTitle')}</strong>
                  <span className="tk-b64-rule-text">{t('toolbox.md5RuleText')}</span>
                  <span className="tk-b64-rule-example">{t('toolbox.md5RuleExample')}</span>
                </div>
              ) : (
                <div className="tk-b64-rule-tip">
                  <strong>{t('toolbox.md5FileRuleTitle')}</strong>
                  <span className="tk-b64-rule-text">{t('toolbox.md5FileRuleText')}</span>
                  <span className="tk-b64-rule-example">MD5 · FILE STREAM</span>
                </div>
              )}

              <div className="tk-b64-stats" role="group" aria-label={t('toolbox.encGroupStats')}>
                {source === 'text' ? (
                  <>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatChars')}</small>
                      <b>{charsN}</b>
                    </div>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatBytes')}</small>
                      <b>{bytesN}</b>
                    </div>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatLength')}</small>
                      <b>{t('toolbox.md5LengthValue')}</b>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatFile')}</small>
                      <b>{file ? formatBytes(file.size) : '—'}</b>
                    </div>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatProgress')}</small>
                      <b>{hashing ? `${progressPercent}%` : fileHash ? '100%' : '—'}</b>
                    </div>
                    <div className="tk-b64-stat">
                      <small>{t('toolbox.md5StatLength')}</small>
                      <b>{t('toolbox.md5LengthValue')}</b>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="tk-s2t-side-foot tk-b64-side-foot">
              <button type="button" className="tk-halo" onClick={computeNow} disabled={hashing && source === 'file'}>
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon name="shield" size={14} />
                  <span>{source === 'file' && hashing ? t('toolbox.md5HashingShort') : t('toolbox.md5Compute')}</span>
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
                  <DialogIcon name={source === 'file' ? 'folder-open' : 'text'} size={15} />
                </span>
                <div className="tk-b64-card-titles">
                  <div className="tk-b64-card-title-row">
                    <span className="tk-b64-num">01</span>
                    <h3>{inputTitle}</h3>
                    <span className="tk-b64-title-sub">
                      {source === 'file' ? t('toolbox.md5FileInputSub') : t('toolbox.md5InputSub')}
                    </span>
                  </div>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-b64-tools">
                  {source === 'text' ? (
                    <>
                      <button type="button" className="tk-card-mini" onClick={() => void paste()}>
                        <DialogIcon name="import" size={13} />
                        <span>{t('toolbox.paste')}</span>
                      </button>
                      <button type="button" className="tk-card-mini" onClick={fillSample}>
                        <DialogIcon name="bolt" size={13} />
                        <span>{t('toolbox.sample')}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="tk-card-mini" onClick={() => fileRef.current?.click()}>
                        <DialogIcon name="folder-open" size={13} />
                        <span>{t('toolbox.md5FileChoose')}</span>
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        hidden
                        onChange={(e) => {
                          const next = e.target.files?.[0] ?? null
                          e.target.value = ''
                          chooseFile(next)
                        }}
                      />
                    </>
                  )}
                  <button type="button" className="tk-card-mini is-danger" onClick={clearInput}>
                    <DialogIcon name="trash" size={13} />
                    <span>{t('toolbox.clear')}</span>
                  </button>
                </div>
              </header>

              {source === 'file' ? (
                <div
                  className={`tk-b64-well tk-md5-file-well${fileDrop.dragging ? ' is-dragging' : ''}`}
                  {...fileDrop.bind}
                >
                  {fileDrop.dragging && (
                    <div className="tx-dropmask" aria-hidden="true">
                      <DialogIcon name="import" size={16} />
                      <span>{t('toolbox.md5FileDrop')}</span>
                    </div>
                  )}
                  {!file ? (
                    <button
                      type="button"
                      className="tk-md5-dropzone"
                      onClick={() => fileRef.current?.click()}
                    >
                      <DialogIcon name="folder-open" size={20} />
                      <b>{t('toolbox.md5FileDrop')}</b>
                      <span>{t('toolbox.md5FileHint', { n: Math.round(MD5_MAX_FILE_BYTES / 1024 / 1024) })}</span>
                    </button>
                  ) : (
                    <div className="tk-md5-file-info">
                      <span className="tk-md5-file-ic">
                        <DialogIcon name="document" size={16} />
                      </span>
                      <div className="tk-md5-file-meta">
                        <b>{file.name}</b>
                        <span>
                          {formatBytes(file.size)}
                          {hashing && progress
                            ? ` · ${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
                            : fileHash
                              ? ` · ${t('toolbox.md5FileDone')}`
                              : ''}
                        </span>
                      </div>
                      {hashing && (
                        <button
                          type="button"
                          className="tk-card-mini is-danger"
                          onClick={() => {
                            abortRef.current?.abort()
                            abortRef.current = null
                            setHashing(false)
                            setFileError(t('toolbox.md5FileAborted'))
                          }}
                        >
                          <DialogIcon name="stop" size={12} />
                          <span>{t('toolbox.cancel')}</span>
                        </button>
                      )}
                    </div>
                  )}
                  {hashing && (
                    <div className="tk-md5-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
                      <span style={{ width: `${progressPercent}%` }} />
                    </div>
                  )}
                  {fileError && (
                    <div className="tk-enc-error" role="alert">
                      <DialogIcon name="warning" size={14} />
                      <span>{fileError}</span>
                    </div>
                  )}
                  <div className="tk-b64-well-foot">
                    <span className="tk-b64-shortcut">{t('toolbox.md5FileFootHint')}</span>
                    <span className="tk-b64-foot-stat">
                      <span>{t('toolbox.md5FileFootLimit', { n: Math.round(MD5_MAX_FILE_BYTES / 1024 / 1024) })}</span>
                    </span>
                  </div>
                </div>
              ) : (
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
                        computeNow()
                      }
                    }}
                    placeholder={t('toolbox.md5InputPh')}
                    spellCheck={false}
                    aria-label={t('toolbox.md5InputAria')}
                  />
                  <div className="tk-b64-well-foot">
                    <span className="tk-b64-shortcut">
                      <kbd>Ctrl</kbd>
                      <span>+</span>
                      <kbd>Enter</kbd>
                      <span>{t('toolbox.md5ShortcutCompute')}</span>
                    </span>
                    <span className="tk-b64-foot-stat">
                      <span>{t('toolbox.md5InputStatPrefix')}</span>
                      <b>{charsN}</b>
                      <span>·</span>
                      <b>{bytesN}</b>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </section>

          <div className="tk-b64-flow">
            <span className="tk-b64-flow-line" />
            <span className="tk-b64-flow-tag">{`${source === 'file' ? 'FILE' : t('toolbox.md5FlowTag')} · ${source === 'file' ? 'STREAM' : live ? 'LIVE' : 'MANUAL'}`}</span>
            <span className="tk-b64-flow-orb" aria-hidden="true">
              <DialogIcon name="hash" size={15} />
            </span>
            <span className="tk-b64-flow-tag">128 BIT</span>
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
                    <span className="tk-b64-title-sub">{t('toolbox.md5OutputSub')}</span>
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
                  <span className="tk-b64-format">HEX</span>
                </div>
              </header>

              <div className="tk-b64-well is-out">
                <div className="tk-b64-well-body tk-b64-md5-body">
                  <code className="tk-b64-md5-value">
                    {source === 'file' && hashing ? (
                      <span className="tk-md5-placeholder">{t('toolbox.md5HashingOut', { percent: progressPercent })}</span>
                    ) : tooLarge && source === 'text' ? (
                      <span className="tk-md5-placeholder is-error">{t('toolbox.md5TooLargeOut')}</span>
                    ) : textStale ? (
                      <span className="tk-md5-placeholder">{t('toolbox.md5Stale')}</span>
                    ) : !displayHash ? (
                      <span className="tk-md5-placeholder">
                        {source === 'file' && fileError
                          ? t('toolbox.md5FileFailedOut')
                          : source === 'file' && !file
                            ? t('toolbox.md5FileWait')
                            : t('toolbox.md5Placeholder')}
                      </span>
                    ) : format === 'groups' ? (
                      <span className="tk-md5-groups">
                        {groupMd5(displayHash).map((part) => (
                          <span key={part} className="tk-md5-group">
                            {part}
                          </span>
                        ))}
                      </span>
                    ) : (
                      displayHash
                    )}
                  </code>
                  {verifyState !== 'idle' && (
                    <div className={`tk-md5-verify is-${verifyState}`} role={verifyState === 'mismatch' || verifyState === 'invalid' ? 'alert' : 'status'}>
                      <DialogIcon
                        name={verifyState === 'match' ? 'check' : verifyState === 'pending' ? 'clock' : 'warning'}
                        size={13}
                      />
                      <span>
                        {verifyState === 'match'
                          ? t('toolbox.md5ExpectedMatch')
                          : verifyState === 'mismatch'
                            ? t('toolbox.md5ExpectedMismatch')
                            : verifyState === 'invalid'
                              ? t('toolbox.md5ExpectedInvalid')
                              : t('toolbox.md5ExpectedPending')}
                      </span>
                    </div>
                  )}
                </div>
                <div className="tk-b64-well-foot is-result">
                  <div className="tk-b64-chips">
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipCase')}</span>
                      <b>{caseLabel}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipFormat')}</span>
                      <b>{fmtLabel}</b>
                    </span>
                    <span className="tk-b64-chip">
                      <span>{t('toolbox.md5ChipEncoding')}</span>
                      <b>HEX</b>
                    </span>
                  </div>
                  <div className="tk-md5-out-actions">
                    <DevSendMenu value={activeHash} targets={sendTargets} disabled={!canCopy} />
                    <DevDownloadButton
                      value={activeHash}
                      filename="keyper-md5.txt"
                      label={t('toolbox.exportFile')}
                      disabled={!canCopy}
                    />
                    <button
                      type="button"
                      className={`tk-b64-copy${copied ? ' is-copied' : ''}`}
                      disabled={!canCopy}
                      onClick={() => void copyOut()}
                    >
                      <span>{copied ? t('toolbox.copied') : t('toolbox.md5Copy')}</span>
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

export default Md5Tool