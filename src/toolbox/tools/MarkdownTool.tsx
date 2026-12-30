import { scrollBehavior } from '@/utils/motion'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { TEXT_FILE_MAX_BYTES, useFileDrop, useToastCopy } from './common'
import { downloadTextFile, extractMarkdownOutline, markdownStats, renderMarkdown, toggleMarkdownTask } from './dev/utils'

const MD_SAMPLE = `# Keyper Markdown 编辑器

> 左侧编辑，右侧实时预览；支持查找替换、撤销重做、大纲定位与同步滚动。

## 功能一览

- **粗体**、*斜体*、~~删除线~~ 与 \`行内代码\`
- 有序 / 无序 / 任务列表
- 表格、引用、代码块与链接
- 快捷键：Ctrl/⌘ + B、I、K、F、Z、S

- [x] 实时预览
- [ ] 导出 HTML

## 表格示例

| 功能 | 状态 | 说明 |
| --- | :---: | --- |
| Markdown | 已完成 | 支持常用语法 |
| 大纲 | 已完成 | 点击跳转标题 |

## 代码块

\`\`\`ts
function hello(name: string) {
  return \`Hello, \${name}!\`
}
\`\`\`

[访问示例链接](https://example.com)
`

type MdAction =
  | 'bold' | 'italic' | 'strike' | 'h1' | 'h2' | 'h3'
  | 'ul' | 'ol' | 'task' | 'quote' | 'code' | 'codeblock'
  | 'link' | 'image' | 'table' | 'hr'

type ViewMode = 'edit' | 'split' | 'preview'
type MdLineKind = 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'task' | 'quote'

const OUTLINE_DEFAULT_W = 210
const OUTLINE_MIN_W = 160
const OUTLINE_MAX_W = 460
const OUTLINE_WIDTH_STORAGE_KEY = 'keyper.markdown.outlineWidth'
const DRAFT_STORAGE_KEY = 'keyper.markdown.draft'
const MD_IMPORT_MAX_BYTES = TEXT_FILE_MAX_BYTES
const MD_IMPORT_NAME_RE = /\.(md|markdown|txt)$/i

/** 与「导入 MD」文件选择器保持一致的拖入校验 */
export function isMarkdownImportFile(file: Pick<File, 'name' | 'type'>): boolean {
  if (MD_IMPORT_NAME_RE.test(file.name)) return true
  return file.type === 'text/markdown' || file.type === 'text/plain'
}

async function readMarkdownFile(
  file: File,
): Promise<{ ok: true; text: string } | { ok: false; error: 'tooLarge' | 'read' }> {
  if (file.size > MD_IMPORT_MAX_BYTES) return { ok: false, error: 'tooLarge' }
  try {
    return { ok: true, text: await file.text() }
  } catch {
    return { ok: false, error: 'read' }
  }
}

type SaveState = 'saving' | 'saved' | 'error'
type HistoryEntry = { text: string; selStart: number; selEnd: number }

function readStorage(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function readInitialText(): string {
  const saved = readStorage(DRAFT_STORAGE_KEY)
  return saved !== null ? saved : MD_SAMPLE
}

function readInitialOutlineWidth(): number {
  const raw = readStorage(OUTLINE_WIDTH_STORAGE_KEY)
  const n = raw ? Number(raw) : NaN
  if (!Number.isFinite(n)) return OUTLINE_DEFAULT_W
  return Math.round(Math.max(OUTLINE_MIN_W, Math.min(OUTLINE_MAX_W, n)))
}

function MdGlyph({ name }: { name: 'ul' | 'task' | 'quote' | 'table' | 'hr' | 'undo' | 'redo' | 'sync' }) {
  const wrap = (children: ReactNode) => (
    <svg viewBox="0 0 16 16" className="dlg-ico s-dialog-icon tk-md-glyph" aria-hidden="true">
      {children}
    </svg>
  )
  if (name === 'ul') {
    return wrap(
      <g>
        <path d="M5.6 4.1h7.8M5.6 8h7.8M5.6 11.9h7.8" />
        <circle cx="2.8" cy="4.1" r=".85" fill="currentColor" stroke="none" />
        <circle cx="2.8" cy="8" r=".85" fill="currentColor" stroke="none" />
        <circle cx="2.8" cy="11.9" r=".85" fill="currentColor" stroke="none" />
      </g>,
    )
  }
  if (name === 'task') {
    return wrap(
      <g>
        <rect x="2.2" y="2.8" width="11.2" height="10.4" rx="2.2" />
        <path d="m5.1 8.1 2.1 2.1 3.7-4.1" />
      </g>,
    )
  }
  if (name === 'quote') {
    return wrap(
      <g>
        <path d="M3.2 5.2h3.2v3.1H4.2c0 1.1.5 1.8 1.6 2.2M9.6 5.2h3.2v3.1h-2.2c0 1.1.5 1.8 1.6 2.2" />
      </g>,
    )
  }
  if (name === 'table') {
    return wrap(
      <g>
        <rect x="1.8" y="2.7" width="12.4" height="10.6" rx="1.8" />
        <path d="M1.8 6.2h12.4M1.8 9.8h12.4M6.2 2.7v10.6" />
      </g>,
    )
  }
  if (name === 'hr') return wrap(<path d="M2.4 8h11.2" />)
  if (name === 'undo') {
    return wrap(
      <g>
        <path d="M5.6 3.9 2.7 6.8l2.9 2.9" />
        <path d="M2.9 6.8h6.3a3.2 3.2 0 0 1 3.2 3.2v1.4" />
      </g>,
    )
  }
  if (name === 'redo') {
    return wrap(
      <g>
        <path d="m10.4 3.9 2.9 2.9-2.9 2.9" />
        <path d="M13.1 6.8H6.8a3.2 3.2 0 0 0-3.2 3.2v1.4" />
      </g>,
    )
  }
  return wrap(
    <g>
      <path d="M4.7 3v9.8M4.7 12.8 2.9 11M4.7 12.8 6.5 11M11.3 13V3.2M11.3 3.2 9.5 5M11.3 3.2 13.1 5" />
    </g>,
  )
}

const TOOLBAR_GROUPS: { op: MdAction; icon: ReactNode; key: MsgKey; shortcut?: string }[][] = [
  [
    { op: 'bold', icon: <span className="tk-md-ic-text is-bold">B</span>, key: 'toolbox.mdBold', shortcut: 'Ctrl+B' },
    { op: 'italic', icon: <span className="tk-md-ic-text is-italic">I</span>, key: 'toolbox.mdItalic', shortcut: 'Ctrl+I' },
    { op: 'strike', icon: <span className="tk-md-ic-text is-strike">S</span>, key: 'toolbox.mdStrike' },
    { op: 'code', icon: <span className="tk-md-ic-code">{'</>'}</span>, key: 'toolbox.mdCode' },
  ],
  [
    { op: 'h1', icon: <span className="tk-md-ic-h">H1</span>, key: 'toolbox.mdH1' },
    { op: 'h2', icon: <span className="tk-md-ic-h">H2</span>, key: 'toolbox.mdH2' },
    { op: 'h3', icon: <span className="tk-md-ic-h">H3</span>, key: 'toolbox.mdH3' },
  ],
  [
    { op: 'ul', icon: <MdGlyph name="ul" />, key: 'toolbox.mdUl' },
    { op: 'ol', icon: <span className="tk-md-ic-ol">1.</span>, key: 'toolbox.mdOl' },
    { op: 'task', icon: <MdGlyph name="task" />, key: 'toolbox.mdTask' },
    { op: 'quote', icon: <MdGlyph name="quote" />, key: 'toolbox.mdQuote' },
  ],
  [
    { op: 'link', icon: <DialogIcon name="link" size={13} />, key: 'toolbox.mdLink', shortcut: 'Ctrl+K' },
    { op: 'image', icon: <DialogIcon name="image" size={13} />, key: 'toolbox.mdImage' },
    { op: 'codeblock', icon: <span className="tk-md-ic-code">{'{ }'}</span>, key: 'toolbox.mdCodeblock' },
    { op: 'table', icon: <MdGlyph name="table" />, key: 'toolbox.mdTable' },
    { op: 'hr', icon: <MdGlyph name="hr" />, key: 'toolbox.mdHr' },
  ],
]

const EXPORT_STYLE = [
  'body{max-width:860px;margin:40px auto;padding:0 24px;font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1f2328;background:#fff}',
  'h1,h2,h3,h4,h5,h6{line-height:1.35;margin:1.5em 0 .6em;font-weight:650}h1{margin-top:0;font-size:1.9em;border-bottom:1px solid #e5e7eb;padding-bottom:.3em}h2{font-size:1.45em;border-bottom:1px solid #f0f1f3;padding-bottom:.25em}',
  'p{margin:.75em 0}a{color:#2563eb}ul,ol{padding-left:1.6em}li{margin:.28em 0}task{display:block}',
  'blockquote{margin:1em 0;padding:.3em 1em;border-left:3px solid #d0d7de;color:#57606a;background:#f6f8fa;border-radius:0 6px 6px 0}',
  'code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em;background:#f3f4f6;padding:.12em .35em;border-radius:4px}',
  'pre{background:#f6f8fa;border:1px solid #e5e7eb;padding:14px 16px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}',
  'table{border-collapse:collapse;width:100%;margin:1em 0;font-size:.95em}th,td{border:1px solid #d0d7de;padding:7px 11px;text-align:left}th{background:#f6f8fa;font-weight:600}',
  'img{max-width:100%;border-radius:6px}hr{border:0;border-top:1px solid #e5e7eb;margin:1.6em 0}',
].join('')

function buildExportHtml(title: string, body: string): string {
  const safeTitle = title.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>${EXPORT_STYLE}</style>
</head>
<body>
${body}
</body>
</html>`
}

function stripLinePrefix(line: string): { indent: string; rest: string } {
  const m = line.match(/^(\s*)(.*)$/)
  const indent = m?.[1] ?? ''
  const rest = (m?.[2] ?? '').replace(
    /^(?:#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+|>\s?)/,
    '',
  )
  return { indent, rest }
}

const LINE_TARGET_RE: Record<MdLineKind, RegExp> = {
  h1: /^#{1}\s+/,
  h2: /^#{2}\s+/,
  h3: /^#{3}\s+/,
  ul: /^[-*+]\s+(?!\[[ xX]\]\s+)/,
  ol: /^\d+\.\s+/,
  task: /^[-*+]\s+\[[ xX]\]\s+/,
  quote: /^>\s?/,
}

function withLineMarker(kind: MdLineKind, rest: string, index: number): string {
  if (kind === 'h1') return `# ${rest}`
  if (kind === 'h2') return `## ${rest}`
  if (kind === 'h3') return `### ${rest}`
  if (kind === 'ul') return `- ${rest}`
  if (kind === 'ol') return `${index + 1}. ${rest}`
  if (kind === 'task') return `- [ ] ${rest}`
  return `> ${rest}`
}

export function MarkdownTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const [text, setText] = useState<string>(readInitialText)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([])
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [viewMode, setViewMode] = useState<ViewMode>('split')
  const [syncScroll, setSyncScroll] = useState(true)
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [matchIndex, setMatchIndex] = useState(0)
  const [activeHeading, setActiveHeading] = useState(0)
  const [outlineWidth, setOutlineWidth] = useState<number>(readInitialOutlineWidth)
  const [resizingOutline, setResizingOutline] = useState(false)
  const [collapsedHeadings, setCollapsedHeadings] = useState<Set<number>>(() => new Set())

  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const outlineListRef = useRef<HTMLDivElement | null>(null)
  const outlineItemRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const resizeDragRef = useRef<{ startX: number; startW: number; maxW: number } | null>(null)
  const lastSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 })
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const lastTypingAtRef = useRef(0)
  const lastInputKindRef = useRef('')

  const html = useMemo(() => renderMarkdown(text), [text])
  const outline = useMemo(() => extractMarkdownOutline(text), [text])
  const stats = useMemo(() => markdownStats(text), [text])

  const matches = useMemo(() => {
    if (!findText) return []
    const hay = caseSensitive ? text : text.toLowerCase()
    const needle = caseSensitive ? findText : findText.toLowerCase()
    if (!needle) return []
    const res: number[] = []
    let from = 0
    while (from <= hay.length - needle.length) {
      const idx = hay.indexOf(needle, from)
      if (idx < 0) break
      res.push(idx)
      from = idx + needle.length
    }
    return res
  }, [text, findText, caseSensitive])

  const outlineRows = useMemo(() => {
    const rows: { h: (typeof outline)[number]; hasChildren: boolean; collapsed: boolean }[] = []
    let skipLevel: number | null = null
    for (let i = 0; i < outline.length; i++) {
      const h = outline[i]
      if (skipLevel !== null) {
        if (h.level > skipLevel) continue
        skipLevel = null
      }
      const next = outline[i + 1]
      const hasChildren = !!next && next.level > h.level
      const collapsed = hasChildren && collapsedHeadings.has(h.index)
      rows.push({ h, hasChildren, collapsed })
      if (collapsed) skipLevel = h.level
    }
    return rows
  }, [outline, collapsedHeadings])

  const safeMatchIndex = matches.length ? Math.min(matchIndex, matches.length - 1) : -1
  const activeH = outline.length ? Math.max(0, Math.min(activeHeading, outline.length - 1)) : -1

  useEffect(() => {
    setSaveState('saving')
    const timer = window.setTimeout(() => {
      setSaveState(writeStorage(DRAFT_STORAGE_KEY, text) ? 'saved' : 'error')
    }, 450)
    return () => window.clearTimeout(timer)
  }, [text])

  useEffect(() => {
    writeStorage(OUTLINE_WIDTH_STORAGE_KEY, String(outlineWidth))
  }, [outlineWidth])

  useEffect(() => {
    if (!findOpen) return
    const raf = requestAnimationFrame(() => {
      findInputRef.current?.focus()
      findInputRef.current?.select()
    })
    return () => cancelAnimationFrame(raf)
  }, [findOpen])

  useEffect(() => {
    const list = outlineListRef.current
    const el = outlineItemRefs.current.get(activeH)
    if (!list || !el) return
    const listRect = list.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const pad = 8
    if (elRect.top < listRect.top + pad) {
      list.scrollTop = Math.max(0, list.scrollTop - (listRect.top + pad - elRect.top))
    } else if (elRect.bottom > listRect.bottom - pad) {
      list.scrollTop += elRect.bottom - (listRect.bottom - pad)
    }
  }, [activeH, outlineRows])

  const captureSelection = (): { selStart: number; selEnd: number } => {
    const area = areaRef.current
    if (!area) return { selStart: text.length, selEnd: text.length }
    return { selStart: area.selectionStart ?? text.length, selEnd: area.selectionEnd ?? text.length }
  }

  const resetTypingCoalesce = () => {
    lastTypingAtRef.current = 0
    lastInputKindRef.current = ''
  }

  const applyEdit = (next: string) => {
    if (next === text) return
    resetTypingCoalesce()
    setHistory((h) => [...h.slice(-59), { text, ...captureSelection() }])
    setRedoStack([])
    setText(next)
  }

  const revealCaret = (area: HTMLTextAreaElement, pos: number, source: string = text) => {
    const line = source.slice(0, pos).split('\n').length - 1
    const lh = parseFloat(window.getComputedStyle(area).lineHeight) || 22
    const lineTop = line * lh
    const pad = lh * 2
    if (lineTop < area.scrollTop + pad) {
      area.scrollTop = Math.max(0, lineTop - pad)
    } else if (lineTop > area.scrollTop + area.clientHeight - pad) {
      area.scrollTop = lineTop - area.clientHeight + pad * 1.5
    }
  }

  const replaceSelection = (
    fn: (selected: string, full: string, start: number, end: number) => { text: string; start: number; end: number },
  ) => {
    const area = areaRef.current
    if (!area) return
    const start = area.selectionStart ?? 0
    const end = area.selectionEnd ?? 0
    const res = fn(text.slice(start, end), text, start, end)
    applyEdit(res.text)
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(res.start, res.end)
      revealCaret(area, res.start)
    })
  }

  const wrap = (before: string, after: string, placeholder: string) => {
    replaceSelection((sel, full, start, end) => {
      if (
        sel &&
        start >= before.length &&
        full.slice(start - before.length, start) === before &&
        full.slice(end, end + after.length) === after
      ) {
        const next = full.slice(0, start - before.length) + sel + full.slice(end + after.length)
        return { text: next, start: start - before.length, end: end - before.length }
      }
      if (sel.length >= before.length + after.length && sel.startsWith(before) && sel.endsWith(after)) {
        const inner = sel.slice(before.length, sel.length - after.length)
        return { text: full.slice(0, start) + inner + full.slice(end), start, end: start + inner.length }
      }
      const inner = sel || placeholder
      const next = full.slice(0, start) + before + inner + after + full.slice(end)
      return { text: next, start: start + before.length, end: start + before.length + inner.length }
    })
  }

  const prefixLines = (kind: MdLineKind) => {
    replaceSelection((_sel, full, start, end) => {
      const lineStart = full.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      let lineEnd = full.indexOf('\n', end)
      if (lineEnd < 0) lineEnd = full.length
      const block = full.slice(lineStart, lineEnd)
      const lines = block.split('\n')
      const nonEmpty = lines.filter((l) => l.trim() !== '')
      if (!nonEmpty.length) {
        const marker = withLineMarker(kind, '', 0)
        const next = full.slice(0, lineStart) + marker + full.slice(lineStart)
        return { text: next, start: lineStart + marker.length, end: lineStart + marker.length }
      }
      const allSame = nonEmpty.every((l) => LINE_TARGET_RE[kind].test(l.trimStart()))
      let orderedIndex = 0
      const nextLines = lines.map((line) => {
        if (line.trim() === '') return line
        const { indent, rest } = stripLinePrefix(line)
        if (allSame) return indent + rest
        const marker = withLineMarker(kind, rest, orderedIndex++)
        return indent + marker
      })
      const nextBlock = nextLines.join('\n')
      const next = full.slice(0, lineStart) + nextBlock + full.slice(lineEnd)
      return { text: next, start: lineStart, end: lineStart + nextBlock.length }
    })
  }

  const insertBlock = (block: string, selectFrom?: string) => {
    replaceSelection((_sel, full, start, end) => {
      const before = full.slice(0, start)
      const after = full.slice(end)
      const pre = before && !before.endsWith('\n') && !before.endsWith('\n\n') ? '\n\n' : ''
      const post = after && !after.startsWith('\n') ? '\n\n' : ''
      const next = before + pre + block + post + after
      const base = before.length + pre.length
      if (selectFrom) {
        const idx = block.indexOf(selectFrom)
        if (idx >= 0) {
          return { text: next, start: base + idx, end: base + idx + selectFrom.length }
        }
      }
      return { text: next, start: base + block.length, end: base + block.length }
    })
  }

  const runAction = (op: MdAction) => {
    if (op === 'bold') wrap('**', '**', t('toolbox.mdPhBold'))
    else if (op === 'italic') wrap('*', '*', t('toolbox.mdPhItalic'))
    else if (op === 'strike') wrap('~~', '~~', t('toolbox.mdPhStrike'))
    else if (op === 'code') wrap('`', '`', 'code')
    else if (op === 'h1') prefixLines('h1')
    else if (op === 'h2') prefixLines('h2')
    else if (op === 'h3') prefixLines('h3')
    else if (op === 'ul') prefixLines('ul')
    else if (op === 'ol') prefixLines('ol')
    else if (op === 'task') prefixLines('task')
    else if (op === 'quote') prefixLines('quote')
    else if (op === 'link') {
      replaceSelection((sel, full, start, end) => {
        const label = sel || t('toolbox.mdPhLinkText')
        const url = 'https://example.com'
        const snippet = `[${label}](${url})`
        const next = full.slice(0, start) + snippet + full.slice(end)
        const urlStart = start + label.length + 3
        return { text: next, start: urlStart, end: urlStart + url.length }
      })
    } else if (op === 'image') {
      replaceSelection((sel, full, start, end) => {
        const alt = sel || t('toolbox.mdPhImageAlt')
        const url = 'https://example.com/image.png'
        const snippet = `![${alt}](${url})`
        const next = full.slice(0, start) + snippet + full.slice(end)
        const urlStart = start + alt.length + 4
        return { text: next, start: urlStart, end: urlStart + url.length }
      })
    } else if (op === 'table') {
      insertBlock(
        `| ${t('toolbox.mdPhCol1')} | ${t('toolbox.mdPhCol2')} |\n| --- | --- |\n| ${t('toolbox.mdPhCell')} | ${t('toolbox.mdPhCell')} |`,
        t('toolbox.mdPhCol1'),
      )
    } else if (op === 'codeblock') {
      replaceSelection((sel, full, start, end) => {
        const content = sel || t('toolbox.mdPhCode')
        const block = `\`\`\`\n${content}\n\`\`\``
        const before = full.slice(0, start)
        const after = full.slice(end)
        const pre = before && !before.endsWith('\n') && !before.endsWith('\n\n') ? '\n\n' : ''
        const post = after && !after.startsWith('\n') ? '\n\n' : ''
        const next = before + pre + block + post + after
        const base = before.length + pre.length + 4
        return { text: next, start: base, end: base + content.length }
      })
    } else if (op === 'hr') {
      insertBlock('---')
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value
    if (next === text) return
    const now = Date.now()
    const inputType = (e.nativeEvent as InputEvent).inputType || ''
    const coalesce =
      now - lastTypingAtRef.current < 900 && inputType !== '' && inputType === lastInputKindRef.current
    if (!coalesce) {
      setHistory((h) => [
        ...h.slice(-59),
        { text, selStart: lastSelectionRef.current.start, selEnd: lastSelectionRef.current.end },
      ])
    }
    setRedoStack([])
    lastTypingAtRef.current = now
    lastInputKindRef.current = inputType
    setText(next)
  }

  const undo = () => {
    const prev = history[history.length - 1]
    if (prev === undefined) return
    resetTypingCoalesce()
    setHistory((h) => h.slice(0, -1))
    setRedoStack((r) => [...r.slice(-59), { text, ...captureSelection() }])
    setText(prev.text)
    requestAnimationFrame(() => {
      const area = areaRef.current
      if (!area || viewMode === 'preview') return
      area.focus()
      const max = prev.text.length
      const start = Math.max(0, Math.min(prev.selStart, max))
      const end = Math.max(start, Math.min(prev.selEnd, max))
      area.setSelectionRange(start, end)
      revealCaret(area, start, prev.text)
    })
  }

  const redo = () => {
    const next = redoStack[redoStack.length - 1]
    if (next === undefined) return
    resetTypingCoalesce()
    setRedoStack((r) => r.slice(0, -1))
    setHistory((h) => [...h.slice(-59), { text, ...captureSelection() }])
    setText(next.text)
    requestAnimationFrame(() => {
      const area = areaRef.current
      if (!area || viewMode === 'preview') return
      area.focus()
      const max = next.text.length
      const start = Math.max(0, Math.min(next.selStart, max))
      const end = Math.max(start, Math.min(next.selEnd, max))
      area.setSelectionRange(start, end)
      revealCaret(area, start, next.text)
    })
  }

  const openFind = () => {
    if (viewMode === 'preview') setViewMode('split')
    if (!findOpen) setFindOpen(true)
    else {
      findInputRef.current?.focus()
      findInputRef.current?.select()
    }
  }

  const closeFind = () => {
    setFindOpen(false)
    setMatchesFocus()
  }

  const toggleFind = () => {
    if (findOpen) closeFind()
    else openFind()
  }

  function setMatchesFocus() {
    requestAnimationFrame(() => {
      if (viewMode === 'preview') return
      areaRef.current?.focus()
    })
  }

  const goMatch = (step: number) => {
    if (!matches.length) return
    const next = (safeMatchIndex + step + matches.length) % matches.length
    setMatchIndex(next)
    const pos = matches[next]
    if (viewMode === 'preview') setViewMode('split')
    requestAnimationFrame(() => {
      const area = areaRef.current
      if (!area) return
      area.focus()
      area.setSelectionRange(pos, pos + findText.length)
      revealCaret(area, pos)
    })
  }

  const replaceCurrent = () => {
    if (!matches.length) return
    const pos = matches[Math.max(0, safeMatchIndex)]
    const next = text.slice(0, pos) + replaceText + text.slice(pos + findText.length)
    applyEdit(next)
    const caret = pos + replaceText.length
    requestAnimationFrame(() => {
      const area = areaRef.current
      if (!area || viewMode === 'preview') return
      area.focus()
      area.setSelectionRange(caret, caret)
      revealCaret(area, caret)
    })
  }

  const replaceAllMatches = () => {
    if (!matches.length) return
    const count = matches.length
    let next = ''
    let last = 0
    for (const pos of matches) {
      next += text.slice(last, pos) + replaceText
      last = pos + findText.length
    }
    next += text.slice(last)
    applyEdit(next)
    setMatchIndex(0)
    globalActions.notify('ok', t('toolbox.mdReplaced', { n: count }))
  }

  const syncActiveHeadingFromCaret = () => {
    const area = areaRef.current
    if (!area) return
    lastSelectionRef.current = { start: area.selectionStart ?? 0, end: area.selectionEnd ?? 0 }
    if (!outline.length) return
    const lineNo = text.slice(0, area.selectionStart ?? 0).split('\n').length - 1
    let active = -1
    for (const h of outline) {
      if (h.line <= lineNo) active = h.index
      else break
    }
    setActiveHeading(active)
  }

  const jumpTo = (h: { index: number; line: number }) => {
    setActiveHeading(h.index)
    if (viewMode !== 'edit') {
      requestAnimationFrame(() => {
        const el = previewRef.current?.querySelector(`[data-md-h="${h.index}"]`)
        if (el) el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
      })
    }
    if (viewMode !== 'preview') {
      const area = areaRef.current
      if (!area) return
      const lines = text.split('\n')
      let pos = 0
      for (let i = 0; i < h.line; i++) pos += (lines[i]?.length ?? 0) + 1
      pos += lines[h.line]?.length ?? 0
      area.focus()
      area.setSelectionRange(pos, pos)
      const lh = parseFloat(window.getComputedStyle(area).lineHeight) || 22
      area.scrollTop = Math.max(0, (h.line - 2) * lh)
    }
  }

  const continueMarkdownList = (e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
    const area = areaRef.current
    if (!area) return false
    const start = area.selectionStart ?? 0
    const end = area.selectionEnd ?? 0
    if (start !== end) return false
    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    const lineEnd = text.indexOf('\n', start)
    const before = text.slice(lineStart, start)
    const afterCaret = text.slice(start, lineEnd < 0 ? text.length : lineEnd)
    if (afterCaret.trim() !== '') return false
    const m = before.match(/^(\s*)(?:((?:>\s?)+)|(?:([-*+])\s+\[([ xX])\]\s+)|(?:([-*+])\s+)|(?:(\d+)\.\s+))/)
    if (!m) return false
    const indent = m[1]
    const afterMarker = before.slice(m[0].length)
    if (afterMarker.trim() === '') {
      const next = text.slice(0, lineStart) + '\n' + text.slice(start)
      applyEdit(next)
      const caret = lineStart + 1
      requestAnimationFrame(() => {
        area.focus()
        area.setSelectionRange(caret, caret)
      })
      return true
    }
    let nextPrefix = ''
    if (m[2]) nextPrefix = `${indent}> `
    else if (m[3]) nextPrefix = `${indent}${m[3]} [ ] `
    else if (m[5]) nextPrefix = `${indent}${m[5]} `
    else if (m[6]) nextPrefix = `${indent}${Number(m[6]) + 1}. `
    if (!nextPrefix) return false
    const insert = `\n${nextPrefix}`
    const next = text.slice(0, start) + insert + text.slice(end)
    applyEdit(next)
    const caret = start + insert.length
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(caret, caret)
      revealCaret(area, caret)
    })
    return true
  }

  const indentSelection = (backwards: boolean) => {
    const area = areaRef.current
    if (!area) return
    const start = area.selectionStart ?? 0
    const end = area.selectionEnd ?? 0
    const lineStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    let lineEnd = end
    if (lineEnd < text.length) {
      const nl = text.indexOf('\n', lineEnd)
      lineEnd = nl < 0 ? text.length : nl
    }
    const block = text.slice(lineStart, lineEnd)
    const lines = block.split('\n')
    const collapsed = start === end
    let nextBlock = ''
    let nextStart = start
    let nextEnd = end
    if (!backwards) {
      nextBlock = lines.map((l) => (l === '' ? l : `  ${l}`)).join('\n')
      nextStart = collapsed ? start + 2 : lineStart
      nextEnd = collapsed ? start + 2 : lineStart + nextBlock.length
    } else {
      nextBlock = lines.map((l) => l.replace(/^ {1,2}/, '')).join('\n')
      const removed = lines[0] ? (lines[0].match(/^ {1,2}/)?.[0].length ?? 0) : 0
      nextStart = collapsed ? Math.max(lineStart, start - removed) : lineStart
      nextEnd = collapsed ? nextStart : lineStart + nextBlock.length
    }
    const next = text.slice(0, lineStart) + nextBlock + text.slice(lineEnd)
    applyEdit(next)
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(nextStart, nextEnd)
      revealCaret(area, nextStart)
    })
  }

  const handleEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    if (mod && !e.altKey) {
      if (key === 'b') {
        e.preventDefault()
        runAction('bold')
        return
      }
      if (key === 'i') {
        e.preventDefault()
        runAction('italic')
        return
      }
      if (key === 'k') {
        e.preventDefault()
        runAction('link')
        return
      }
      if (key === 'f') {
        e.preventDefault()
        openFind()
        return
      }
      if (key === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (key === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (key === 's') {
        e.preventDefault()
        downloadTextFile('document.md', text, 'text/markdown;charset=utf-8')
        return
      }
    }
    if (key === 'tab') {
      e.preventDefault()
      indentSelection(e.shiftKey)
      return
    }
    if (key === 'enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (continueMarkdownList(e)) e.preventDefault()
    }
  }

  const onEditorScroll = () => {
    if (!syncScroll || viewMode !== 'split') return
    const ed = areaRef.current
    const pv = previewRef.current
    if (!ed || !pv) return
    const maxEd = ed.scrollHeight - ed.clientHeight
    const maxPv = pv.scrollHeight - pv.clientHeight
    if (maxEd <= 0 || maxPv <= 0) return
    const target = (ed.scrollTop / maxEd) * maxPv
    if (Math.abs(pv.scrollTop - target) > 1) pv.scrollTop = target
  }

  const onPreviewScroll = () => {
    if (!syncScroll || viewMode !== 'split') return
    const ed = areaRef.current
    const pv = previewRef.current
    if (!ed || !pv) return
    const maxEd = ed.scrollHeight - ed.clientHeight
    const maxPv = pv.scrollHeight - pv.clientHeight
    if (maxEd <= 0 || maxPv <= 0) return
    const target = (pv.scrollTop / maxPv) * maxEd
    if (Math.abs(ed.scrollTop - target) > 1) ed.scrollTop = target
  }

  const toggleOutlineCollapse = (index: number) => {
    setCollapsedHeadings((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.type !== 'checkbox' || target.dataset.mdTask === undefined) return
    e.preventDefault()
    const index = Number(target.dataset.mdTask)
    if (!Number.isInteger(index) || index < 0) return
    const next = toggleMarkdownTask(text, index)
    if (next === null || next === text) return
    applyEdit(next)
    requestAnimationFrame(() => {
      const nextInput = previewRef.current?.querySelector<HTMLInputElement>(`input[data-md-task="${index}"]`)
      nextInput?.focus()
    })
  }

  const loadSample = () => {
    applyEdit(MD_SAMPLE)
    setCollapsedHeadings(new Set())
    requestAnimationFrame(() => {
      if (viewMode !== 'preview') areaRef.current?.focus()
    })
  }

  const clearAll = () => {
    applyEdit('')
    setCollapsedHeadings(new Set())
    requestAnimationFrame(() => {
      if (viewMode !== 'preview') areaRef.current?.focus()
    })
  }

  const applyImportedContent = (content: string, fileName: string) => {
    applyEdit(content)
    setMatchIndex(0)
    setActiveHeading(0)
    setCollapsedHeadings(new Set())
    if (viewMode === 'preview') setViewMode('split')
    globalActions.notify('ok', t('toolbox.mdImported', { name: fileName }))
    requestAnimationFrame(() => {
      const area = areaRef.current
      if (!area) return
      area.focus()
      area.setSelectionRange(0, 0)
      area.scrollTop = 0
    })
    if (previewRef.current) previewRef.current.scrollTop = 0
  }

  const importMarkdownFile = async (file: File) => {
    if (!isMarkdownImportFile(file)) {
      globalActions.notify('err', t('toolbox.mdDropInvalid'))
      return
    }
    const result = await readMarkdownFile(file)
    if (!result.ok) {
      globalActions.notify(
        'err',
        result.error === 'tooLarge'
          ? t('toolbox.fileTooLarge', { n: Math.round(MD_IMPORT_MAX_BYTES / 1024 / 1024) })
          : t('toolbox.mdImportErr'),
      )
      return
    }
    applyImportedContent(result.text, file.name)
  }

  const fileDrop = useFileDrop((file) => {
    void importMarkdownFile(file)
  })

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await importMarkdownFile(file)
  }

  const exportHtml = () => {
    const title = outline[0]?.text || 'Document'
    downloadTextFile('document.html', buildExportHtml(title, html), 'text/html;charset=utf-8')
  }

  const getOutlineMaxWidth = () => {
    const gridWidth = gridRef.current?.getBoundingClientRect().width ?? 1200
    return Math.max(OUTLINE_MIN_W, Math.min(OUTLINE_MAX_W, Math.floor(gridWidth - 320)))
  }

  const applyOutlineWidth = (next: number) => {
    const max = getOutlineMaxWidth()
    setOutlineWidth(Math.round(Math.max(OUTLINE_MIN_W, Math.min(max, next))))
  }

  const onOutlineResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    resizeDragRef.current = {
      startX: e.clientX,
      startW: outlineWidth,
      maxW: getOutlineMaxWidth(),
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setResizingOutline(true)
  }

  const onOutlineResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag) return
    const next = drag.startW + (e.clientX - drag.startX)
    setOutlineWidth(Math.round(Math.max(OUTLINE_MIN_W, Math.min(drag.maxW, next))))
  }

  const onOutlineResizeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current) return
    resizeDragRef.current = null
    setResizingOutline(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const onOutlineResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const step = e.shiftKey ? 40 : 16
      applyOutlineWidth(outlineWidth + (e.key === 'ArrowRight' ? step : -step))
    } else if (e.key === 'Home') {
      e.preventDefault()
      applyOutlineWidth(OUTLINE_MIN_W)
    } else if (e.key === 'End') {
      e.preventDefault()
      applyOutlineWidth(OUTLINE_MAX_W)
    }
  }

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-s2t-app tk-md-app">
        <div className="tk-s2t-shell tk-dt-card tk-md-card">
          <div className="tk-s2t-face tk-s2t-card-face">
            <header className="tk-md-toolbar">
              {TOOLBAR_GROUPS.map((group, gi) => (
                <div className="tk-md-tgroup" key={gi}>
                  {group.map((item) => {
                    const label = t(item.key)
                    const tip = item.shortcut ? `${label} (${item.shortcut})` : label
                    return (
                      <button
                        key={item.op}
                        type="button"
                        className="tk-md-tool"
                        aria-label={label}
                        {...tipProps(tip)}
                        onClick={() => runAction(item.op)}
                      >
                        {item.icon}
                      </button>
                    )
                  })}
                </div>
              ))}

              <span className="tk-s2t-grow" />

              <div className="tk-md-tgroup">
                <button
                  type="button"
                  className="tk-md-tool"
                  aria-label={t('toolbox.mdUndo')}
                  {...tipProps(`${t('toolbox.mdUndo')} (Ctrl+Z)`)}
                  disabled={!history.length}
                  onClick={undo}
                >
                  <MdGlyph name="undo" />
                </button>
                <button
                  type="button"
                  className="tk-md-tool"
                  aria-label={t('toolbox.mdRedo')}
                  {...tipProps(`${t('toolbox.mdRedo')} (Ctrl+Shift+Z)`)}
                  disabled={!redoStack.length}
                  onClick={redo}
                >
                  <MdGlyph name="redo" />
                </button>
                <button
                  type="button"
                  className={`tk-md-tool${findOpen ? ' is-active' : ''}`}
                  aria-label={t('toolbox.mdFind')}
                  aria-pressed={findOpen}
                  {...tipProps(`${t('toolbox.mdFind')} (Ctrl+F)`)}
                  onClick={toggleFind}
                >
                  <DialogIcon name="search" size={13} />
                </button>
              </div>

              <div className="tk-md-tgroup">
                <div className="tk-md-seg" role="group" aria-label={t('toolbox.mdViewMode')}>
                  {([
                    { mode: 'edit', key: 'toolbox.mdEditor' },
                    { mode: 'split', key: 'toolbox.mdViewSplit' },
                    { mode: 'preview', key: 'toolbox.mdPreview' },
                  ] as const).map((item) => (
                    <button
                      key={item.mode}
                      type="button"
                      className={viewMode === item.mode ? 'on' : ''}
                      aria-pressed={viewMode === item.mode}
                      {...tipProps(t(item.key))}
                      onClick={() => setViewMode(item.mode)}
                    >
                      {t(item.key)}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`tk-md-tool${syncScroll ? ' is-active' : ''}`}
                  aria-label={t('toolbox.mdSyncScroll')}
                  aria-pressed={syncScroll}
                  {...tipProps(t('toolbox.mdSyncScroll'))}
                  onClick={() => setSyncScroll((v) => !v)}
                >
                  <MdGlyph name="sync" />
                </button>
              </div>

              <div className="tk-md-btn-group">
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.devSample')}
                  {...tipProps(t('toolbox.devSample'))}
                  onClick={loadSample}
                >
                  <DialogIcon name="bolt" size={12} />
                  <span>{t('toolbox.devSample')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.clear')}
                  {...tipProps(t('toolbox.clear'))}
                  onClick={clearAll}
                >
                  <DialogIcon name="trash" size={12} />
                  <span>{t('toolbox.clear')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.mdImport')}
                  {...tipProps(t('toolbox.mdImport'))}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <DialogIcon name="import" size={12} />
                  <span>{t('toolbox.mdImport')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.mdCopyMd')}
                  {...tipProps(t('toolbox.mdCopyMd'))}
                  onClick={() => void copy(text)}
                >
                  <DialogIcon name="copy" size={12} />
                  <span>{t('toolbox.mdCopyMd')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.mdCopyHtml')}
                  {...tipProps(t('toolbox.mdCopyHtml'))}
                  onClick={() => void copy(html)}
                >
                  <DialogIcon name="copy" size={12} />
                  <span>{t('toolbox.mdCopyHtml')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn"
                  aria-label={t('toolbox.mdExportMd')}
                  {...tipProps(t('toolbox.mdExportMd'))}
                  onClick={() => downloadTextFile('document.md', text, 'text/markdown;charset=utf-8')}
                >
                  <DialogIcon name="export" size={12} />
                  <span>{t('toolbox.mdExportMd')}</span>
                </button>
                <button
                  type="button"
                  className="tk-md-btn is-primary"
                  aria-label={t('toolbox.mdExportHtml')}
                  {...tipProps(t('toolbox.mdExportHtml'))}
                  onClick={exportHtml}
                >
                  <DialogIcon name="export" size={12} />
                  <span>{t('toolbox.mdExportHtml')}</span>
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="tk-md-file-input"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                onChange={handleImportFile}
              />
            </header>

            {findOpen ? (
              <div className="tk-md-find" role="search">
                <div className="tk-md-find-field">
                  <DialogIcon name="search" size={13} />
                  <input
                    ref={findInputRef}
                    value={findText}
                    onChange={(e) => {
                      setFindText(e.target.value)
                      setMatchIndex(0)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        goMatch(e.shiftKey ? -1 : 1)
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        closeFind()
                      }
                    }}
                    placeholder={t('toolbox.mdFindPh')}
                    aria-label={t('toolbox.mdFind')}
                    spellCheck={false}
                  />
                  <span className="tk-md-find-count">
                    {matches.length
                      ? t('toolbox.mdMatchCount', { current: safeMatchIndex + 1, total: matches.length })
                      : findText
                        ? t('toolbox.mdNoMatch')
                        : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="tk-md-find-btn"
                  aria-label={t('toolbox.mdPrevMatch')}
                  {...tipProps(t('toolbox.mdPrevMatch'))}
                  disabled={!matches.length}
                  onClick={() => goMatch(-1)}
                >
                  <DialogIcon name="arrow-up" size={12} />
                </button>
                <button
                  type="button"
                  className="tk-md-find-btn"
                  aria-label={t('toolbox.mdNextMatch')}
                  {...tipProps(t('toolbox.mdNextMatch'))}
                  disabled={!matches.length}
                  onClick={() => goMatch(1)}
                >
                  <DialogIcon name="arrow-down" size={12} />
                </button>
                <button
                  type="button"
                  className={`tk-md-find-btn tk-md-find-case${caseSensitive ? ' is-active' : ''}`}
                  aria-label={t('toolbox.mdMatchCase')}
                  aria-pressed={caseSensitive}
                  {...tipProps(t('toolbox.mdMatchCase'))}
                  onClick={() => {
                    setCaseSensitive((v) => !v)
                    setMatchIndex(0)
                  }}
                >
                  Aa
                </button>
                <div className="tk-md-find-field tk-md-find-replace-field">
                  <input
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        replaceCurrent()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        closeFind()
                      }
                    }}
                    placeholder={t('toolbox.mdReplacePh')}
                    aria-label={t('toolbox.mdReplace')}
                    spellCheck={false}
                  />
                </div>
                <button
                  type="button"
                  className="tk-md-find-act"
                  disabled={!matches.length}
                  onClick={replaceCurrent}
                >
                  {t('toolbox.mdReplace')}
                </button>
                <button
                  type="button"
                  className="tk-md-find-act is-primary"
                  disabled={!matches.length}
                  onClick={replaceAllMatches}
                >
                  {t('toolbox.mdReplaceAll')}
                </button>
                <span className="tk-s2t-grow" />
                <button
                  type="button"
                  className="tk-md-find-btn"
                  aria-label={t('toolbox.mdCloseFind')}
                  {...tipProps(t('toolbox.mdCloseFind'))}
                  onClick={closeFind}
                >
                  <DialogIcon name="close" size={12} />
                </button>
              </div>
            ) : null}

            <div
              ref={gridRef}
              className={`tk-md-grid mode-${viewMode}${resizingOutline ? ' is-resizing' : ''}${fileDrop.dragging ? ' is-file-drag' : ''}`}
              style={{ '--tk-md-outline-w': `${outlineWidth}px` } as CSSProperties}
              {...fileDrop.bind}
            >
              <aside className="tk-md-outline" aria-label={t('toolbox.mdOutline')}>
                <div className="tk-md-pane-head">
                  <DialogIcon name="list" size={12} />
                  <span>{t('toolbox.mdOutline')}</span>
                  <em>{outline.length}</em>
                </div>
                <div ref={outlineListRef} className="tk-md-outline-list">
                  {outlineRows.length ? (
                    outlineRows.map(({ h, hasChildren, collapsed }) => (
                      <div key={h.index} className={`tk-md-outline-row lv-${h.level}`}>
                        {hasChildren ? (
                          <button
                            type="button"
                            className={`tk-md-outline-toggle${collapsed ? ' is-collapsed' : ''}`}
                            aria-label={t(collapsed ? 'toolbox.mdOutlineExpand' : 'toolbox.mdOutlineCollapse')}
                            aria-expanded={!collapsed}
                            {...tipProps(t(collapsed ? 'toolbox.mdOutlineExpand' : 'toolbox.mdOutlineCollapse'))}
                            onClick={() => toggleOutlineCollapse(h.index)}
                          >
                            <DialogIcon name="chevron-down" size={11} />
                          </button>
                        ) : (
                          <span className="tk-md-outline-toggle-spacer" aria-hidden="true" />
                        )}
                        <button
                          type="button"
                          ref={(el) => {
                            if (el) outlineItemRefs.current.set(h.index, el)
                            else outlineItemRefs.current.delete(h.index)
                          }}
                          className={`tk-md-outline-item${h.index === activeH ? ' is-active' : ''}`}
                          {...tipProps({ text: h.text, placement: 'right' })}
                          onClick={() => jumpTo(h)}
                        >
                          {h.text}
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="tk-dt-note tk-md-outline-empty">{t('toolbox.mdOutlineEmpty')}</p>
                  )}
                </div>
                <div
                  className={`tk-md-resizer${resizingOutline ? ' is-dragging' : ''}`}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t('toolbox.mdOutlineResize')}
                  aria-valuemin={OUTLINE_MIN_W}
                  aria-valuemax={OUTLINE_MAX_W}
                  aria-valuenow={outlineWidth}
                  tabIndex={0}
                  {...tipProps({ text: t('toolbox.mdOutlineResize'), placement: 'right' })}
                  onPointerDown={onOutlineResizeStart}
                  onPointerMove={onOutlineResizeMove}
                  onPointerUp={onOutlineResizeEnd}
                  onPointerCancel={onOutlineResizeEnd}
                  onLostPointerCapture={() => {
                    resizeDragRef.current = null
                    setResizingOutline(false)
                  }}
                  onDoubleClick={() => applyOutlineWidth(OUTLINE_DEFAULT_W)}
                  onKeyDown={onOutlineResizeKeyDown}
                />
              </aside>

              <section className="tk-md-pane is-editor">
                <div className="tk-md-pane-head">
                  <DialogIcon name="text" size={12} />
                  <span>{t('toolbox.mdEditor')}</span>
                  <em>{t('toolbox.mdCharsN', { n: stats.chars })}</em>
                </div>
                <textarea
                  ref={areaRef}
                  className="tk-md-editor"
                  value={text}
                  onChange={handleChange}
                  onBeforeInput={(e) => {
                    const area = e.currentTarget
                    lastSelectionRef.current = {
                      start: area.selectionStart ?? 0,
                      end: area.selectionEnd ?? 0,
                    }
                  }}
                  onKeyDown={handleEditorKeyDown}
                  onScroll={onEditorScroll}
                  onSelect={syncActiveHeadingFromCaret}
                  onClick={syncActiveHeadingFromCaret}
                  onKeyUp={syncActiveHeadingFromCaret}
                  placeholder={t('toolbox.mdEditorPh')}
                  spellCheck={false}
                  aria-label={t('toolbox.mdEditor')}
                />
              </section>

              <section className="tk-md-pane is-preview">
                <div className="tk-md-pane-head">
                  <DialogIcon name="eye" size={12} />
                  <span>{t('toolbox.mdPreview')}</span>
                  <em>{t('toolbox.mdWordsN', { n: stats.words })}</em>
                </div>
                <div
                  ref={previewRef}
                  className="tk-md-preview"
                  onScroll={onPreviewScroll}
                  onClick={handlePreviewClick}
                >
                  {text.trim() ? (
                    <article className="tk-md-prose" dangerouslySetInnerHTML={{ __html: html }} />
                  ) : (
                    <div className="tk-dt-empty">{t('toolbox.mdPreviewEmpty')}</div>
                  )}
                </div>
              </section>

              {fileDrop.dragging ? (
                <div className="tx-dropmask tk-md-dropmask" aria-hidden="true">
                  <DialogIcon name="import" size={16} />
                  <span>{t('toolbox.mdDropHint')}</span>
                </div>
              ) : null}
            </div>

            <footer className="tk-s2t-card-foot tk-dt-card-foot tk-md-foot">
              <span>
                {t('toolbox.mdStats', {
                  chars: stats.chars,
                  lines: stats.lines,
                  words: stats.words,
                  h: stats.headings,
                })}
              </span>
              <span className="tk-s2t-grow" />
              <span className={`tk-md-save-state is-${saveState}`}>
                {saveState === 'saved'
                  ? t('toolbox.mdDraftSaved')
                  : saveState === 'saving'
                    ? t('toolbox.mdDraftSaving')
                    : t('toolbox.mdDraftError')}
              </span>
              <span>{t('toolbox.mdLocalNote')}</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  )
}