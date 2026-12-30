import {
  Fragment,
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type ReactNode,
} from 'react'
import { api, isElectron } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import {
  isPhpBigInt,
  parsePhpArrayLiteral,
  parseVarDump,
  PhpParseError,
  phpEntries,
  phpLiteral,
  phpTypeOf,
  phpValueStats,
  phpValueToJson,
  type PhpSyntax,
  type PhpWarning,
} from './dev/utils'

const MAX_PHP_FILE = 5 * 1024 * 1024

const DUMP_SAMPLE = `array(3) {
  ["name"]=>
  string(4) "demo"
  ["enabled"]=>
  bool(true)
  ["roles"]=>
  array(2) {
    [0]=>
    string(5) "admin"
    [1]=>
    string(4) "user"
  }
}`

const JSON_SAMPLE = `{
  "name": "demo",
  "enabled": true,
  "roles": ["admin", "user"]
}`

type Direction = 'p2j' | 'j2c'

interface ConvResult {
  ok: boolean
  out: string
  parsed?: unknown
  warnings: PhpWarning[]
  error?: string
  line?: number
  col?: number
}

const SYNTAX_OPTIONS: Array<{
  value: PhpSyntax
  label: 'toolbox.phpSyntaxShort' | 'toolbox.phpSyntaxLong' | 'toolbox.phpSyntaxExport'
}> = [
  { value: 'short', label: 'toolbox.phpSyntaxShort' },
  { value: 'long', label: 'toolbox.phpSyntaxLong' },
  { value: 'export', label: 'toolbox.phpSyntaxExport' },
]

function detectDirection(src: string): Direction | null {
  const s = src.trim()
  if (!s) return null
  if (/^<\?php\b/i.test(s)) return 'p2j'
  if (
    /^array\(\s*\d+\s*\)\s*\{/.test(s) ||
    /^object\([^)]*\)\(\s*\d+\s*\)\s*\{/.test(s) ||
    /^(?:string|int|float|bool)\(\s*\d/.test(s) ||
    /^(?:resource|enum|NULL\b|\*RECURSION\*)/i.test(s)
  ) {
    return 'p2j'
  }
  if (s.startsWith('$')) return 'p2j'
  if (/^\(object\)\s*(?:array\s*\(|\[)/.test(s)) return 'p2j'
  if (/^array\s*\(/i.test(s)) return 'p2j'
  if (s.includes('=>')) return 'p2j'
  if (s.startsWith('{')) return 'j2c'
  if (s.startsWith('[')) {
    try {
      JSON.parse(s)
      return 'j2c'
    } catch {
      return 'p2j'
    }
  }
  if (/^[+-]?(?:\d|\.\d)/.test(s) || s.startsWith('"') || /^(?:true|false|null)\b/i.test(s)) return 'j2c'
  return null
}

function jsonErrorMeta(src: string, message: string): { line?: number; col?: number } {
  const posMatch = /position\s+(\d+)/i.exec(message)
  if (posMatch) {
    const pos = Math.min(Number(posMatch[1]), src.length)
    const before = src.slice(0, pos)
    const nl = before.lastIndexOf('\n')
    return { line: before.split('\n').length, col: pos - nl }
  }
  const lc = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message)
  if (lc) return { line: Number(lc[1]), col: Number(lc[2]) }
  return {}
}

function errorSnippet(input: string, line?: number, col?: number): string {
  if (!line) return ''
  const raw = input.split('\n')[line - 1] ?? ''
  const text = raw.replace(/\t/g, '  ')
  if (text.length <= 140) return text
  const center = Math.max(0, Math.min((col ?? 1) - 1, text.length - 1))
  const start = Math.max(0, center - 55)
  const end = Math.min(text.length, center + 70)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

interface PhpTreeNode {
  id: string
  label: string
  kind: 'list' | 'assoc' | 'object' | 'scalar' | 'string' | 'number' | 'boolean' | 'null'
  preview: string
  children?: PhpTreeNode[]
}

function scalarPreview(value: unknown): { kind: PhpTreeNode['kind']; preview: string } {
  if (value === null || value === undefined) return { kind: 'null', preview: 'null' }
  if (isPhpBigInt(value)) return { kind: 'number', preview: value.raw }
  if (typeof value === 'boolean') return { kind: 'boolean', preview: String(value) }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { kind: 'number', preview: 'NAN' }
    if (!Number.isFinite(value)) return { kind: 'number', preview: value > 0 ? 'INF' : '-INF' }
    return { kind: 'number', preview: String(value) }
  }
  const text = String(value)
  if (!text.includes('\n')) {
    const short = text.length > 32 ? `${text.slice(0, 31)}…` : text
    return { kind: 'string', preview: `"${short}"` }
  }
  return { kind: 'string', preview: `"${text.split('\n')[0].slice(0, 22)}…"` }
}

function buildPhpTree(rootValue: unknown, maxNodes = 400): { tree: PhpTreeNode; truncated: boolean } {
  let count = 0
  let truncated = false
  const build = (value: unknown, id: string, label: string): PhpTreeNode => {
    count++
    const entries = phpEntries(value)
    if (entries) {
      const kind = phpTypeOf(value)
      const children: PhpTreeNode[] = []
      if (count >= maxNodes) {
        truncated = true
        return { id, label, kind, preview: `${entries.length} 项`, children }
      }
      for (const [key, child] of entries) {
        if (count >= maxNodes) {
          truncated = true
          break
        }
        const childLabel = typeof key === 'number' ? `[${key}]` : key
        children.push(build(child, `${id}.${String(key)}`, childLabel))
      }
      return { id, label, kind, preview: String(entries.length), children }
    }
    const scalar = scalarPreview(value)
    return { id, label, kind: scalar.kind, preview: scalar.preview }
  }
  return { tree: build(rootValue, 'root', '#root'), truncated }
}

export function PhpJsonTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [dir, setDir] = useState<Direction>('p2j')
  const [input, setInput] = useState(DUMP_SAMPLE)
  const [pretty, setPretty] = useState(true)
  const [syntax, setSyntax] = useState<PhpSyntax>('short')
  const [objectOut, setObjectOut] = useState(false)
  const [autoDetect, setAutoDetect] = useState(true)
  const [dragOver, setDragOver] = useState(false)
  const [treeOpen, setTreeOpen] = useState(false)
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(new Set())

  const deferredInput = useDeferredValue(input)
  const hasInput = input.trim().length > 0

  const converted = useMemo<ConvResult>(() => {
    const src = deferredInput.trim()
    if (!src) return { ok: true, out: '', warnings: [] }
    if (dir === 'p2j') {
      const warnings: PhpWarning[] = []
      try {
        const looksDump =
          /^(?:array\(\s*\d+\s*\)\s*\{|object\([^)]*\)\(\s*\d+\s*\)\s*\{|string\(\s*\d+\s*\)\s*"|int\(|float\(|bool\(|NULL\b|enum\(|resource\(|\*RECURSION\*)/.test(
            src,
          )
        const val = looksDump ? parseVarDump(src, { warnings }) : parsePhpArrayLiteral(src, { warnings })
        const out = phpValueToJson(val, pretty, { warnings })
        return { ok: true, out, parsed: val, warnings }
      } catch (e) {
        if (e instanceof PhpParseError) {
          return { ok: false, out: '', warnings, error: e.message, line: e.line, col: e.col }
        }
        return {
          ok: false,
          out: '',
          warnings,
          error: e instanceof Error ? e.message : String(e),
        }
      }
    }
    try {
      const data: unknown = JSON.parse(src)
      return {
        ok: true,
        out: phpLiteral(data, { syntax, pretty, object: objectOut }),
        parsed: data,
        warnings: [],
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const meta = jsonErrorMeta(src, message)
      return { ok: false, out: '', warnings: [], error: message, line: meta.line, col: meta.col }
    }
  }, [deferredInput, dir, objectOut, pretty, syntax])

  const res: ConvResult = input === deferredInput ? converted : { ok: true, out: '', warnings: [] }
  const out = res.ok ? res.out : ''
  const inputLines = input ? input.split('\n').length : 0
  const outputLines = out ? out.split('\n').length : 0
  const dirName = dir === 'p2j' ? t('toolbox.phpDirP2j') : t('toolbox.phpDirJ2c')
  const syntaxLabel = t(
    syntax === 'long'
      ? 'toolbox.phpSyntaxLong'
      : syntax === 'export'
        ? 'toolbox.phpSyntaxExport'
        : 'toolbox.phpSyntaxShort',
  )

  const inputTitle = dir === 'p2j' ? t('toolbox.phpInputTitle') : t('toolbox.phpInputJson')
  const inputSub = dir === 'p2j' ? t('toolbox.phpInputDumpSub') : t('toolbox.phpInputJsonSub')
  const inputPh = dir === 'p2j' ? t('toolbox.phpInputDumpPh') : t('toolbox.phpInputJsonPh')
  const outputTitle = dir === 'p2j' ? t('toolbox.phpOutputJson') : t('toolbox.phpOutputPhp')
  const outputSub =
    dir === 'p2j'
      ? pretty
        ? t('toolbox.phpOutputSubPretty')
        : t('toolbox.phpOutputSubMinify')
      : t('toolbox.phpOutputSubSyntax', { syntax: syntaxLabel })

  const snippet = !res.ok ? errorSnippet(input, res.line, res.col) : ''

  const stats = useMemo(() => {
    if (!hasInput || !res.ok) return null
    return phpValueStats(res.parsed)
  }, [hasInput, res])

  const treeData = useMemo(() => {
    if (!hasInput || !res.ok) return null
    return buildPhpTree(res.parsed)
  }, [hasInput, res])

  const warningMessages = useMemo(() => {
    const seen = new Set<string>()
    const messages: string[] = []
    for (const w of res.warnings) {
      const key = w.code + ':' + ('name' in w ? w.name : 'value' in w ? w.value : 'detail' in w ? w.detail ?? '' : '')
      if (seen.has(key)) continue
      seen.add(key)
      if (w.code === 'object') messages.push(t('toolbox.phpWarnObject', { name: w.name }))
      else if (w.code === 'nonFinite') messages.push(t('toolbox.phpWarnNonFinite', { value: w.value }))
      else if (w.code === 'bigInt') messages.push(t('toolbox.phpWarnBigInt'))
      else if (w.code === 'recursion') messages.push(t('toolbox.phpWarnRecursion'))
      else if (w.code === 'resource') messages.push(t('toolbox.phpWarnResource', { detail: w.detail ?? '' }))
      else if (w.code === 'reference') messages.push(t('toolbox.phpWarnReference'))
    }
    return messages
  }, [res.warnings, t])

  const status = useMemo<{ kind: 'ok' | 'err'; text: string } | null>(() => {
    if (!hasInput) return null
    if (!res.ok) {
      const msg = res.error || ''
      return {
        kind: 'err',
        text:
          res.line && res.col
            ? t('toolbox.phpErrPos', { line: res.line, col: res.col, msg })
            : res.line
              ? t('toolbox.phpErrLine', { line: res.line, msg })
              : t('toolbox.phpErr', { msg }),
      }
    }
    return { kind: 'ok', text: t('toolbox.phpDone', { n: out.length }) }
  }, [hasInput, res, out.length, t])

  const statusText = status
    ? status.text
    : !hasInput
      ? t(dir === 'p2j' ? 'toolbox.phpStatusEmptyPhp' : 'toolbox.phpStatusEmptyJson', { dir: dirName })
      : t('toolbox.phpStatusIdle', { dir: dirName })

  const badgeTone = !hasInput || !status ? '' : status.kind === 'ok' ? ' is-ok' : ' is-err'
  const badgeText =
    !hasInput || !status
      ? t('toolbox.phpBadgeReady')
      : status.kind === 'ok'
        ? t('toolbox.phpBadgeDone')
        : t('toolbox.phpBadgeErr')

  const tone = status ? (status.kind === 'ok' ? ' is-ok' : ' is-err') : ''
  const statusIcon: DialogIconName = status ? (status.kind === 'err' ? 'warning' : 'check') : 'shield'

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const applyInput = useCallback(
    (value: string) => {
      setInput(value)
      setCollapsedNodes(new Set())
      if (autoDetect) {
        const detected = detectDirection(value)
        if (detected) setDir(detected)
      }
    },
    [autoDetect],
  )

  const handleInputChange = useCallback(
    (value: string) => {
      applyInput(value)
    },
    [applyInput],
  )

  const pasteInput = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        globalActions.notify('err', t('toolbox.dcToastPasteEmpty'))
        return
      }
      applyInput(text)
      globalActions.notify('ok', t('toolbox.dcToastPasted'))
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const fillSample = useCallback(() => {
    const sample = dir === 'p2j' ? DUMP_SAMPLE : JSON_SAMPLE
    applyInput(sample)
    globalActions.notify('ok', t('toolbox.dcToastSample'))
    focusInput()
  }, [applyInput, dir, focusInput, t])

  const clearInput = useCallback(() => {
    setInput('')
    setCollapsedNodes(new Set())
    focusInput()
  }, [focusInput])

  const swapDirection = useCallback(() => {
    if (out) {
      setInput(out)
      setCollapsedNodes(new Set())
      globalActions.notify('ok', t('toolbox.dcToastSwap'))
    }
    setDir((d) => (d === 'p2j' ? 'j2c' : 'p2j'))
    focusInput()
  }, [focusInput, out, t])

  const toggleAutoDetect = useCallback(() => {
    const next = !autoDetect
    setAutoDetect(next)
    if (next) {
      const detected = detectDirection(input)
      if (detected) setDir(detected)
    }
  }, [autoDetect, input])

  const pickDir = useCallback((next: Direction) => {
    setAutoDetect(false)
    setDir(next)
    setCollapsedNodes(new Set())
  }, [])

  const loadFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_PHP_FILE) {
        globalActions.notify('err', t('toolbox.phpFileTooLarge'))
        return
      }
      try {
        const text = await file.text()
        applyInput(text)
        globalActions.notify('ok', t('toolbox.phpToastImported', { name: file.name }))
        focusInput()
      } catch {
        globalActions.notify('err', t('toolbox.phpImportFail'))
      }
    },
    [applyInput, focusInput, t],
  )

  const pickFile = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const onDrop = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setDragOver(false)
      const file = e.dataTransfer.files?.[0]
      if (file) void loadFile(file)
    },
    [loadFile],
  )

  const downloadOut = useCallback(async () => {
    if (!out) return
    const isJson = dir === 'p2j'
    const name = isJson ? 'converted.json' : 'converted.php'
    try {
      const savedRes = await api.file.saveText({
        suggestedName: name,
        content: out,
        filters: isJson
          ? [
              { name: 'JSON', extensions: ['json'] },
              { name: t('ipc.allFiles'), extensions: ['*'] },
            ]
          : [
              { name: 'PHP', extensions: ['php'] },
              { name: 'TXT', extensions: ['txt'] },
              { name: t('ipc.allFiles'), extensions: ['*'] },
            ],
      })
      if (!savedRes.ok) {
        globalActions.notify('err', savedRes.error || t('toolbox.phpExportFail'))
        return
      }
      if (!savedRes.data.saved) {
        globalActions.notify('ok', t('common.exportCancelled'))
        return
      }
      if (isElectron) {
        globalActions.notify(
          'ok',
          t('common.exportedPath', { path: savedRes.data.path ?? t('common.localFile') }),
        )
      } else {
        globalActions.notify('ok', t('toolbox.phpToastDownloaded', { name }))
      }
    } catch {
      globalActions.notify('err', t('toolbox.phpExportFail'))
    }
  }, [dir, out, t])

  const jumpToError = useCallback(() => {
    if (!res.line || !inputRef.current) return
    const lines = input.split('\n')
    const lineIdx = Math.max(0, Math.min(res.line - 1, lines.length - 1))
    let start = 0
    for (let i = 0; i < lineIdx; i++) start += lines[i].length + 1
    const end = start + lines[lineIdx].length
    const el = inputRef.current
    el.focus()
    el.setSelectionRange(start, end)
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18
    el.scrollTop = Math.max(0, lineIdx * lineHeight - el.clientHeight / 3)
  }, [input, res.line])

  const toggleNode = useCallback((id: string) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const kindLabel = (kind: PhpTreeNode['kind']): string => {
    if (kind === 'list') return t('toolbox.phpKindList')
    if (kind === 'assoc') return t('toolbox.phpKindAssoc')
    if (kind === 'object') return t('toolbox.phpKindObject')
    return t('toolbox.phpKindScalar')
  }

  const renderTreeRows = (node: PhpTreeNode, depth: number): ReactNode => {
    const hasChildren = !!node.children?.length
    const collapsed = collapsedNodes.has(node.id)
    return (
      <Fragment key={node.id}>
        <div
          className={`tk-php-tree-row is-${node.kind}`}
          style={{ '--d': depth } as CSSProperties}
        >
          {hasChildren ? (
            <button
              type="button"
              className={`tk-php-tree-caret${collapsed ? ' is-collapsed' : ''}`}
              aria-expanded={!collapsed}
              aria-label={t('toolbox.xmlTreeToggle')}
              onClick={() => toggleNode(node.id)}
            >
              <DialogIcon name="chevron-down" size={10} />
            </button>
          ) : (
            <span className="tk-php-tree-dot" aria-hidden="true" />
          )}
          <span className="tk-php-tree-key">{node.label}</span>
          {hasChildren ? (
            <span className="tk-php-tree-kind">
              {kindLabel(node.kind)} · {t('toolbox.xmlTreeChildren', { n: Number(node.preview) })}
            </span>
          ) : (
            <span className="tk-php-tree-val">{node.preview}</span>
          )}
        </div>
        {hasChildren && !collapsed
          ? node.children!.map((child) => renderTreeRows(child, depth + 1))
          : null}
      </Fragment>
    )
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-dc-app tk-php-app">
        <section className="tk-s2t-shell">
          <div className="tk-s2t-face tk-dc-deck-face">
            <div className="tk-dc-deck-row">
              <div className="tk-dc-brand is-compact">
                <span className="tk-dc-mark" aria-hidden="true">
                  <DialogIcon name="braces" size={18} />
                </span>
                <div className="tk-dc-brand-text">
                  <span className="tk-dc-kicker">VAR_DUMP · JSON</span>
                  <h1>{t('toolbox.phpjson')}</h1>
                </div>
                <span className={`tk-dc-badge${badgeTone}`}>{badgeText}</span>
              </div>

              <div className="tk-php-modes">
                <div className="tk-dc-pills" role="tablist" aria-label={t('toolbox.phpGroupDir')}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dir === 'p2j'}
                    className={`tk-dc-pill${dir === 'p2j' ? ' on' : ''}`}
                    onClick={() => pickDir('p2j')}
                  >
                    <DialogIcon name="code" size={14} />
                    <span>{t('toolbox.phpDirP2j')}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dir === 'j2c'}
                    className={`tk-dc-pill${dir === 'j2c' ? ' on' : ''}`}
                    onClick={() => pickDir('j2c')}
                  >
                    <DialogIcon name="braces" size={14} />
                    <span>{t('toolbox.phpDirJ2c')}</span>
                  </button>
                </div>
              </div>

              <div className="tk-php-inline">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoDetect}
                  className={`tk-dc-toggle-pill${autoDetect ? ' on' : ''}`}
                  onClick={toggleAutoDetect}
                >
                  <span className="tk-dc-toggle-track" aria-hidden="true">
                    <i />
                  </span>
                  <span>{t('toolbox.phpAutoDetect')}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={pretty}
                  className={`tk-dc-toggle-pill${pretty ? ' on' : ''}`}
                  onClick={() => setPretty((v) => !v)}
                >
                  <span className="tk-dc-toggle-track" aria-hidden="true">
                    <i />
                  </span>
                  <span>{t('toolbox.phpPretty')}</span>
                </button>

                {dir === 'j2c' ? (
                  <>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={objectOut}
                      className={`tk-dc-toggle-pill${objectOut ? ' on' : ''}`}
                      onClick={() => setObjectOut((v) => !v)}
                    >
                      <span className="tk-dc-toggle-track" aria-hidden="true">
                        <i />
                      </span>
                      <span>{t('toolbox.phpObjectOut')}</span>
                    </button>

                    <div className="tk-dc-inline-seg">
                      <span className="tk-dc-inline-label">{t('toolbox.phpSyntax')}</span>
                      <div
                        className="tk-dc-seg"
                        style={{ '--cols': 3 } as CSSProperties}
                        role="group"
                        aria-label={t('toolbox.phpSyntax')}
                      >
                        {SYNTAX_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={syntax === opt.value}
                            className={`tk-dc-seg-btn is-soft${syntax === opt.value ? ' on' : ''}`}
                            onClick={() => setSyntax(opt.value)}
                          >
                            <span>{t(opt.label)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : null}

                <span className="tk-dc-live">
                  <DialogIcon name="bolt" size={12} />
                  <span>{t('toolbox.phpLive')}</span>
                </span>
              </div>
            </div>
          </div>
        </section>

        <div className="tk-php-grid">
          <section
            className={`tk-s2t-shell tk-dc-card${dragOver ? ' is-drop' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
            }}
            onDrop={onDrop}
          >
            <div className="tk-s2t-face tk-dc-face">
              <header className="tk-dc-card-head">
                <span className="tk-dc-card-ic is-blue">
                  <DialogIcon name={dir === 'p2j' ? 'code' : 'braces'} size={15} />
                </span>
                <div className="tk-dc-card-titles">
                  <h3>{inputTitle}</h3>
                  <p>{inputSub}</p>
                </div>
              </header>

              <div className="tk-dc-toolbar" role="toolbar" aria-label={t('toolbox.phpActions')}>
                <div className="tk-dc-toolbar-actions">
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="tk-dc-file"
                    accept=".php,.txt,.json,.dump,text/plain,application/json"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void loadFile(file)
                      e.target.value = ''
                    }}
                  />
                  <button type="button" className="tk-dc-mini is-accent" onClick={pickFile}>
                    <DialogIcon name="folder-open" size={13} />
                    <span>{t('toolbox.phpImport')}</span>
                  </button>
                  <button type="button" className="tk-dc-mini" onClick={() => void pasteInput()}>
                    <DialogIcon name="import" size={12} />
                    <span>{t('toolbox.paste')}</span>
                  </button>
                  <button type="button" className="tk-dc-mini" onClick={fillSample}>
                    <DialogIcon name="bolt" size={12} />
                    <span>{t('toolbox.devSample')}</span>
                  </button>
                  <button type="button" className="tk-dc-mini is-danger is-push" onClick={clearInput}>
                    <DialogIcon name="trash" size={12} />
                    <span>{t('toolbox.clear')}</span>
                  </button>
                </div>
              </div>

              <textarea
                ref={inputRef}
                className="tk-dc-code"
                value={input}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder={inputPh}
                aria-label={inputTitle}
                spellCheck={false}
                wrap="soft"
              />

              <footer className="tk-dc-card-foot">
                <span className="tk-dc-charcount">
                  <DialogIcon name="text" size={12} />
                  <span>{t('toolbox.phpCharsN', { n: input.length.toLocaleString() })}</span>
                </span>
                <span className="tk-dc-foot-meta">{t('toolbox.phpFootMeta', { n: inputLines })}</span>
              </footer>
            </div>
          </section>

          <section className="tk-s2t-shell tk-dc-card">
            <div className="tk-s2t-face tk-dc-out-face">
              <header className="tk-dc-out-head">
                <span className="tk-dc-out-ic">
                  <DialogIcon name="terminal" size={15} />
                </span>
                <span className="tk-dc-out-title">
                  <strong>{outputTitle}</strong>
                  <span>{outputSub}</span>
                </span>
              </header>

              <div className="tk-dc-toolbar" role="toolbar" aria-label={t('toolbox.phpActions')}>
                <div className="tk-dc-toolbar-actions">
                  <button
                    type="button"
                    className="tk-dc-mini is-accent"
                    disabled={!out}
                    onClick={() => void copy(out)}
                  >
                    <DialogIcon name="copy" size={12} />
                    <span>{t('toolbox.dcCopyResult')}</span>
                  </button>
                  <button
                    type="button"
                    className="tk-dc-mini"
                    disabled={!out}
                    onClick={() => void downloadOut()}
                  >
                    <DialogIcon name="export" size={12} />
                    <span>{t('toolbox.phpExport')}</span>
                  </button>
                  <button type="button" className="tk-dc-mini is-push" onClick={swapDirection}>
                    <DialogIcon name="convert" size={12} />
                    <span>{t('toolbox.dcSwapDir')}</span>
                  </button>
                </div>
              </div>

              <textarea
                className="tk-dc-out-code"
                value={out}
                readOnly
                placeholder={t('toolbox.phpOutputPh')}
                aria-label={outputTitle}
                spellCheck={false}
                wrap="soft"
              />

              {warningMessages.length ? (
                <div className="tk-php-warnings" role="status">
                  {warningMessages.map((msg) => (
                    <span className="tk-php-warn" key={msg}>
                      <DialogIcon name="warning" size={11} />
                      <span>{msg}</span>
                    </span>
                  ))}
                </div>
              ) : null}

              {treeData ? (
                <div className={`tk-php-tree-panel${treeOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="tk-php-tree-toggle"
                    aria-expanded={treeOpen}
                    aria-label={t('toolbox.phpTreeToggle')}
                    onClick={() => setTreeOpen((v) => !v)}
                  >
                    <span className="tk-php-tree-toggle-ic">
                      <DialogIcon name="tree" size={12} />
                    </span>
                    <span className="tk-php-tree-toggle-title">{t('toolbox.phpTreeTitle')}</span>
                    {stats ? (
                      <span className="tk-php-tree-toggle-meta">
                        {kindLabel(stats.kind)} · {t('toolbox.xmlTreeElements', { n: stats.elements })}
                      </span>
                    ) : null}
                    <span className={`tk-php-tree-chev${treeOpen ? ' is-open' : ''}`} aria-hidden="true">
                      <DialogIcon name="chevron-down" size={12} />
                    </span>
                  </button>
                  {treeOpen ? (
                    <div className="tk-php-tree-body">
                      {renderTreeRows(treeData.tree, 0)}
                      {treeData.truncated ? (
                        <div className="tk-php-tree-more">
                          {t('toolbox.phpTreeMore', { n: 400 })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {stats ? (
                <div className="tk-php-stats">
                  <span className="tk-php-stat">
                    <span>{t('toolbox.phpStatType')}</span>
                    <strong>{kindLabel(stats.kind)}</strong>
                  </span>
                  <span className="tk-php-stat">
                    <span>{t('toolbox.phpStatElements')}</span>
                    <strong>{stats.elements.toLocaleString()}</strong>
                  </span>
                  <span className="tk-php-stat">
                    <span>{t('toolbox.phpStatTopKeys')}</span>
                    <strong>{stats.topKeys.toLocaleString()}</strong>
                  </span>
                  <span className="tk-php-stat">
                    <span>{t('toolbox.phpStatDepth')}</span>
                    <strong>{stats.depth.toLocaleString()}</strong>
                  </span>
                </div>
              ) : null}

              <footer className="tk-dc-out-foot">
                <div
                  className={`tk-dc-out-status${tone}${!res.ok && res.line ? ' is-jump' : ''}`}
                  onClick={!res.ok && res.line ? jumpToError : undefined}
                >
                  <span className="ic">
                    <DialogIcon name={statusIcon} size={13} />
                  </span>
                  <span className="tk-php-status-text">
                    <span>{statusText}</span>
                    {!res.ok && snippet ? <code className="tk-php-err-line">{snippet}</code> : null}
                  </span>
                </div>
                <div className="tk-dc-metrics">
                  <span className="tk-dc-metric">
                    <span>{t('toolbox.phpMetricChars')}</span>
                    <strong>{out ? out.length.toLocaleString() : '—'}</strong>
                  </span>
                  <span className="tk-dc-metric">
                    <span>{t('toolbox.phpMetricLines')}</span>
                    <strong>{out ? outputLines : '—'}</strong>
                  </span>
                  <span className="tk-dc-metric">
                    <span>{t('toolbox.phpMetricDir')}</span>
                    <strong>{dirName}</strong>
                  </span>
                </div>
              </footer>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}