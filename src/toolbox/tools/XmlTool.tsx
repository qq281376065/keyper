import { scrollBehavior } from '@/utils/motion'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { api, isElectron } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { useToastCopy } from './common'
import {
  findXmlTagPair,
  formatXml,
  jsonToXml,
  minifyXml,
  xmlToJson,
  type XmlResult,
} from './dev/utils'

const MAX_XML_FILE = 5 * 1024 * 1024
const TREE_ROW_H = 29
const TREE_OVERSCAN = 10
const MAX_PAIR_SCAN = 300_000
const XML_PREFS_KEY = 'toolbox.xml.prefs.v1'

const XML_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<users>
  <user id="1"><name>Alice</name><role>admin</role></user>
  <user id="2"><name>Bob</name><role>developer</role></user>
</users>`

type XmlAction = 'format' | 'minify' | 'validate' | 'toJson' | 'fromJson'
type XmlIndent = 2 | 4 | 'tab'

interface XmlAttr {
  name: string
  value: string
}

interface XmlTreeNode {
  key: string
  tag: string
  local: string
  prefix?: string
  ns?: string
  attrs: XmlAttr[]
  nsDecls: XmlAttr[]
  text: string
  children: XmlTreeNode[]
  xpath: string
}

interface XmlTreeStats {
  root: string
  elements: number
  depth: number
}

type XmlTreeResult =
  | {
      ok: true
      tree: XmlTreeNode
      stats: XmlTreeStats
      doc: Document
      keyByEl: Map<Element, string>
      nodeByKey: Map<string, XmlTreeNode>
      nsMap: Record<string, string>
    }
  | { ok: false; message: string }

interface XmlPrefs {
  indent: XmlIndent
  attrWrap: number
  sortAttrs: boolean
  selfCloseEmpty: boolean
  attrMode: 'prefix' | 'flat'
  textKey: '#text' | '$text'
  arrayMode: 'auto' | 'always'
  typeInference: boolean
  cdataMode: 'text' | 'marker'
  rootName: string
  exportBom: boolean
  exportCrlf: boolean
}

const DEFAULT_PREFS: XmlPrefs = {
  indent: 2,
  attrWrap: 0,
  sortAttrs: false,
  selfCloseEmpty: false,
  attrMode: 'prefix',
  textKey: '#text',
  arrayMode: 'auto',
  typeInference: false,
  cdataMode: 'text',
  rootName: '',
  exportBom: false,
  exportCrlf: false,
}

function loadXmlPrefs(): XmlPrefs {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PREFS
    const raw = localStorage.getItem(XML_PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    const p = JSON.parse(raw) as Partial<XmlPrefs>
    return {
      ...DEFAULT_PREFS,
      ...p,
      indent: p.indent === 4 || p.indent === 'tab' ? p.indent : 2,
      attrWrap:
        typeof p.attrWrap === 'number' ? Math.max(0, Math.min(400, Math.round(p.attrWrap))) : 0,
      sortAttrs: !!p.sortAttrs,
      selfCloseEmpty: !!p.selfCloseEmpty,
      attrMode: p.attrMode === 'flat' ? 'flat' : 'prefix',
      textKey: p.textKey === '$text' ? '$text' : '#text',
      arrayMode: p.arrayMode === 'always' ? 'always' : 'auto',
      typeInference: !!p.typeInference,
      cdataMode: p.cdataMode === 'marker' ? 'marker' : 'text',
      rootName: typeof p.rootName === 'string' ? p.rootName : '',
      exportBom: !!p.exportBom,
      exportCrlf: !!p.exportCrlf,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function saveXmlPrefs(prefs: XmlPrefs) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(XML_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略存储配额/隐私模式错误
  }
}

const ACTION_LIST: XmlAction[] = ['format', 'minify', 'validate', 'toJson', 'fromJson']

const ACTION_META: Record<XmlAction, { label: MsgKey; icon: DialogIconName }> = {
  format: { label: 'toolbox.xmlActionFormat', icon: 'text' },
  minify: { label: 'toolbox.xmlActionMinify', icon: 'collapse' },
  validate: { label: 'toolbox.xmlActionValidate', icon: 'shield' },
  toJson: { label: 'toolbox.xmlActionToJson', icon: 'braces' },
  fromJson: { label: 'toolbox.xmlActionFromJson', icon: 'convert' },
}

function buildXmlTree(src: string): XmlTreeResult {
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(src, 'application/xml')
    const perr = doc.querySelector('parsererror')
    if (perr) {
      return { ok: false, message: (perr.textContent || 'XML parse error').replace(/\s+/g, ' ').trim() }
    }
    const root = doc.documentElement
    if (!root) return { ok: false, message: '' }
    const nsMap: Record<string, string> = {}
    for (const m of src.matchAll(/\bxmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']+)["']/g)) {
      nsMap[m[1]] = m[2]
    }
    let elements = 0
    let maxDepth = 0
    const keyByEl = new Map<Element, string>()
    const nodeByKey = new Map<string, XmlTreeNode>()
    const walk = (el: Element, depth: number, key: string, xpath: string): XmlTreeNode => {
      elements++
      maxDepth = Math.max(maxDepth, depth)
      const attrs: XmlAttr[] = []
      const nsDecls: XmlAttr[] = []
      for (const a of Array.from(el.attributes)) {
        const item = { name: a.name, value: a.value }
        if (a.name === 'xmlns' || a.name.startsWith('xmlns:') || a.namespaceURI === 'http://www.w3.org/2000/xmlns/') {
          nsDecls.push(item)
        } else {
          attrs.push(item)
        }
      }
      const childEls = Array.from(el.children)
      const counts = new Map<string, number>()
      const children = childEls.map((child, idx) => {
        const ctag = child.tagName
        const n = (counts.get(ctag) || 0) + 1
        counts.set(ctag, n)
        const childXpath = `${xpath}/${ctag}[${n}]`
        return walk(child, depth + 1, `${key}.${idx}`, childXpath)
      })
      const text = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3 || n.nodeType === 4)
        .map((n) => n.textContent || '')
        .join('')
        .trim()
      const node: XmlTreeNode = {
        key,
        tag: el.tagName,
        local: el.localName || el.tagName,
        prefix: el.prefix || undefined,
        ns: el.namespaceURI || undefined,
        attrs,
        nsDecls,
        text,
        children,
        xpath,
      }
      keyByEl.set(el, key)
      nodeByKey.set(key, node)
      return node
    }
    const rootXpath = `/${root.tagName}`
    const tree = walk(root, 0, 'root', rootXpath)
    return {
      ok: true,
      tree,
      stats: { root: root.tagName, elements, depth: maxDepth + 1 },
      doc,
      keyByEl,
      nodeByKey,
      nsMap,
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}

function truncateText(value: string, max: number): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function xmlNodeMatches(node: XmlTreeNode, query: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  if (node.tag.toLowerCase().includes(q)) return true
  if (node.local.toLowerCase().includes(q)) return true
  if (node.ns && node.ns.toLowerCase().includes(q)) return true
  if (node.text.toLowerCase().includes(q)) return true
  if (node.nsDecls.some((a) => `${a.name}="${a.value}"`.toLowerCase().includes(q))) return true
  return node.attrs.some((attr) => `${attr.name}="${attr.value}"`.toLowerCase().includes(q))
}

function xmlNodeHasMatch(node: XmlTreeNode, query: string): boolean {
  if (!query) return true
  return xmlNodeMatches(node, query) || node.children.some((child) => xmlNodeHasMatch(child, query))
}

function lineSnippetAt(input: string, line: number, col: number): string {
  if (!line) return ''
  const raw = input.split('\n')[line - 1] ?? ''
  const text = raw.replace(/\t/g, '  ')
  if (text.length <= 140) return text
  const center = Math.max(0, Math.min(col - 1, text.length - 1))
  const start = Math.max(0, center - 55)
  const end = Math.min(text.length, center + 70)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

function escXmlText(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escXmlAttr(raw: string): string {
  return escXmlText(raw).replace(/"/g, '&quot;')
}

function serializeXmlTreeNode(node: XmlTreeNode, depth: number, unit: string): string {
  const pad = unit.repeat(depth)
  const attrs = [...node.nsDecls, ...node.attrs]
  const open = `<${node.tag}${attrs.length ? ' ' + attrs.map((a) => `${a.name}="${escXmlAttr(a.value)}"`).join(' ') : ''}`
  if (!node.children.length) {
    return node.text ? `${pad}${open}>${escXmlText(node.text)}</${node.tag}>` : `${pad}${open}/>`
  }
  const lines = [`${pad}${open}>`]
  for (const child of node.children) lines.push(serializeXmlTreeNode(child, depth + 1, unit))
  if (node.text) lines.push(`${unit.repeat(depth + 1)}${escXmlText(node.text)}`)
  lines.push(`${pad}</${node.tag}>`)
  return lines.join('\n')
}

interface FlatRow {
  key: string
  node: XmlTreeNode
  depth: number
  isRoot: boolean
  isHit: boolean
  isXPathHit: boolean
}

type XPathState =
  | { ok: true; query: string; count: number; keys: Set<string>; error?: undefined }
  | { ok: false; query: string; error: string; count?: undefined; keys?: undefined }

interface ToolbarAction {
  id: string
  label: string
  icon: DialogIconName
  onClick: () => void
  disabled?: boolean
  tone?: 'accent' | 'danger'
  active?: boolean
  push?: boolean
}

function ActionBar({ actions, menuLabel }: { actions: ToolbarAction[]; menuLabel: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLDivElement | null>(null)
  const moreMeasureRef = useRef<HTMLSpanElement | null>(null)
  const [visibleCount, setVisibleCount] = useState(actions.length)
  const [menuOpen, setMenuOpen] = useState(false)

  const recompute = useCallback(() => {
    const root = rootRef.current
    const measure = measureRef.current
    if (!root || !measure) return
    const items = Array.from(measure.querySelectorAll<HTMLElement>('[data-measure-action]'))
    if (items.length !== actions.length) return
    const widths = items.map((el) => el.offsetWidth)
    const avail = root.clientWidth
    if (!avail) return
    const gap = parseFloat(getComputedStyle(root).columnGap || getComputedStyle(root).gap) || 4
    const moreW = moreMeasureRef.current?.offsetWidth ?? 66
    const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1)
    let next = actions.length
    if (total > avail) {
      const limit = avail - moreW - gap
      let used = 0
      next = 0
      for (let i = 0; i < widths.length; i++) {
        const add = widths[i] + (i ? gap : 0)
        if (used + add > limit) break
        used += add
        next++
      }
      if (next >= actions.length) next = actions.length
    }
    setVisibleCount((prev) => (prev === next ? prev : next))
    if (next >= actions.length) setMenuOpen(false)
  }, [actions.length])

  useLayoutEffect(() => {
    recompute()
  })

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recompute) : null
    ro?.observe(root)
    window.addEventListener('resize', recompute)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', recompute)
    }
  }, [recompute])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const visible = actions.slice(0, visibleCount)
  const overflow = actions.slice(visibleCount)

  const actionClass = (action: ToolbarAction) =>
    `tk-xf-mini${action.tone === 'accent' ? ' is-accent' : ''}${action.tone === 'danger' ? ' is-danger' : ''}${action.active ? ' is-on' : ''}${action.push && !overflow.length ? ' is-push' : ''}`

  return (
    <div className="tk-xf-toolbar-actions tk-xf-actionbar" ref={rootRef}>
      {visible.map((action) => (
        <button
          key={action.id}
          type="button"
          className={actionClass(action)}
          disabled={action.disabled}
          onClick={action.onClick}
        >
          <DialogIcon name={action.icon} size={12} />
          <span>{action.label}</span>
        </button>
      ))}
      {overflow.length ? (
        <div className="tk-xf-more-wrap">
          <button
            type="button"
            className={`tk-xf-mini tk-xf-more-btn${menuOpen ? ' is-on' : ''}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <DialogIcon name="more" size={13} />
            <span>{menuLabel}</span>
            <DialogIcon name="chevron-down" size={10} />
          </button>
          {menuOpen ? (
            <div className="tk-xf-menu" role="menu" aria-label={menuLabel}>
              {overflow.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  role="menuitem"
                  className={`tk-xf-menu-item${action.tone === 'accent' ? ' is-accent' : ''}${action.tone === 'danger' ? ' is-danger' : ''}${action.active ? ' is-on' : ''}`}
                  disabled={action.disabled}
                  onClick={() => {
                    setMenuOpen(false)
                    action.onClick()
                  }}
                >
                  <DialogIcon name={action.icon} size={12} />
                  <span>{action.label}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="tk-xf-actionbar-measure" ref={measureRef} aria-hidden="true">
        {actions.map((action) => (
          <span key={action.id} data-measure-action className="tk-xf-mini">
            <DialogIcon name={action.icon} size={12} />
            <span>{action.label}</span>
          </span>
        ))}
        <span ref={moreMeasureRef} className="tk-xf-mini tk-xf-more-btn">
          <DialogIcon name="more" size={13} />
          <span>{menuLabel}</span>
          <DialogIcon name="chevron-down" size={10} />
        </span>
      </div>
    </div>
  )
}

export function XmlTool() {
  const { t } = useI18n()
  const copy = useToastCopy()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const treeBodyRef = useRef<HTMLDivElement | null>(null)

  const [prefs, setPrefs] = useState<XmlPrefs>(loadXmlPrefs)
  const [input, setInput] = useState(XML_SAMPLE)
  const [action, setAction] = useState<XmlAction>('format')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [treeQuery, setTreeQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [optsOpen, setOptsOpen] = useState(false)
  const [exportOptsOpen, setExportOptsOpen] = useState(false)
  const [cursorPos, setCursorPos] = useState(0)
  const [treeScrollTop, setTreeScrollTop] = useState(0)
  const [treeViewportH, setTreeViewportH] = useState(480)

  const updatePrefs = useCallback((patch: Partial<XmlPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }))
  }, [])

  useEffect(() => {
    saveXmlPrefs(prefs)
  }, [prefs])

  const deferredInput = useDeferredValue(input)
  const hasInput = input.trim().length > 0
  const computeHasInput = deferredInput.trim().length > 0
  const showIndent = action === 'format' || action === 'validate' || action === 'fromJson'

  const converted = useMemo<XmlResult>(() => {
    if (!computeHasInput) return { ok: true, out: '' }
    if (action === 'format' || action === 'validate') {
      return formatXml(deferredInput, prefs.indent, {
        attrWrap: prefs.attrWrap,
        sortAttrs: prefs.sortAttrs,
        selfCloseEmpty: prefs.selfCloseEmpty,
      })
    }
    if (action === 'minify') return minifyXml(deferredInput)
    if (action === 'toJson') {
      const json = xmlToJson(deferredInput, {
        attrMode: prefs.attrMode,
        textKey: prefs.textKey,
        arrayMode: prefs.arrayMode,
        typeInference: prefs.typeInference,
        cdataMode: prefs.cdataMode,
      })
      return json.ok
        ? { ok: true, out: json.out }
        : { ok: false, line: json.line, col: json.col, message: json.message }
    }
    return jsonToXml(deferredInput, { rootName: prefs.rootName, indent: prefs.indent })
  }, [computeHasInput, deferredInput, action, prefs])

  const result: XmlResult = input === deferredInput ? converted : { ok: true, out: '' }
  const treeSource = input !== deferredInput ? '' : action === 'fromJson' ? (result.ok ? result.out : '') : deferredInput
  const treeResult = useMemo<XmlTreeResult | null>(
    () => (treeSource.trim() ? buildXmlTree(treeSource) : null),
    [treeSource],
  )

  const nsDeclCount = useMemo(() => {
    if (!treeResult?.ok) return 0
    let count = 0
    const walk = (node: XmlTreeNode) => {
      count += node.nsDecls.length
      node.children.forEach(walk)
    }
    walk(treeResult.tree)
    return count
  }, [treeResult])

  const treeQueryNorm = treeQuery.trim()
  const xpathMode = /^(?:\/|\.\/|\(|@|\*)/.test(treeQueryNorm)
  const xpathQueryNorm = xpathMode ? treeQueryNorm : ''
  const xpathState = useMemo<XPathState | null>(() => {
    if (!treeResult?.ok || !xpathQueryNorm) return null
    const q = xpathQueryNorm
    try {
      const resolver = (prefix: string | null): string | null =>
        prefix ? (treeResult.nsMap[prefix] ?? null) : null
      const snap = treeResult.doc.evaluate(
        q,
        treeResult.doc,
        resolver,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null,
      )
      const keys = new Set<string>()
      for (let i = 0; i < snap.snapshotLength; i++) {
        const node = snap.snapshotItem(i)
        const el =
          node && node.nodeType === 1
            ? (node as Element)
            : node && node.parentElement
              ? node.parentElement
              : null
        if (!el) continue
        const key = treeResult.keyByEl.get(el)
        if (key) keys.add(key)
      }
      return { ok: true, query: q, count: snap.snapshotLength, keys }
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e)
      return {
        ok: false,
        query: q,
        error: raw.replace(/^Failed to execute 'evaluate' on 'Document':\s*/i, ''),
      }
    }
  }, [treeResult, xpathQueryNorm])

  const xpathVisibleKeys = useMemo(() => {
    if (!xpathState?.ok || !treeResult?.ok) return null
    const visible = new Set<string>()
    const addAncestors = (key: string) => {
      const parts = key.split('.')
      for (let i = 1; i <= parts.length; i++) visible.add(parts.slice(0, i).join('.'))
    }
    const addSubtree = (key: string, node: XmlTreeNode) => {
      visible.add(key)
      node.children.forEach((child, idx) => addSubtree(`${key}.${idx}`, child))
    }
    for (const key of xpathState.keys) {
      addAncestors(key)
      const node = treeResult.nodeByKey.get(key)
      if (node) addSubtree(key, node)
    }
    return visible
  }, [xpathState, treeResult])

  const flatRows = useMemo<FlatRow[]>(() => {
    if (!treeResult?.ok) return []
    const rows: FlatRow[] = []
    const kw = !xpathQueryNorm ? treeQueryNorm : ''
    const xpathActive = !!xpathQueryNorm
    const xpathOk = !!xpathState?.ok
    const matchKeys = xpathState?.ok ? xpathState.keys : null
    const walk = (node: XmlTreeNode, key: string, depth: number, isRoot: boolean) => {
      if (kw && !xmlNodeHasMatch(node, kw)) return
      if (xpathActive) {
        if (!xpathOk) return
        if (xpathVisibleKeys && !xpathVisibleKeys.has(key)) return
      }
      const hasChildren = node.children.length > 0
      const isCollapsed = !kw && !xpathActive && collapsed.has(key)
      rows.push({
        key,
        node,
        depth,
        isRoot,
        isHit: !!kw && xmlNodeMatches(node, kw),
        isXPathHit: !!matchKeys && matchKeys.has(key),
      })
      if (hasChildren && !isCollapsed) {
        node.children.forEach((child, idx) => walk(child, `${key}.${idx}`, depth + 1, false))
      }
    }
    walk(treeResult.tree, 'root', 0, true)
    return rows
  }, [treeResult, treeQueryNorm, xpathQueryNorm, xpathState, xpathVisibleKeys, collapsed])

  const treeKeys = useMemo(() => {
    if (!treeResult?.ok) return []
    const keys: string[] = []
    const walk = (node: XmlTreeNode, key: string) => {
      if (node.children.length) keys.push(key)
      node.children.forEach((child, idx) => walk(child, `${key}.${idx}`))
    }
    walk(treeResult.tree, 'root')
    return keys
  }, [treeResult])

  const out = result.ok ? result.out : ''
  const inputLines = input ? input.split('\n').length : 0
  const outputLines = out ? out.split('\n').length : 0
  const actionLabel = t(ACTION_META[action].label)
  const indentUnit = prefs.indent === 'tab' ? '\t' : ' '.repeat(prefs.indent)

  const status = useMemo<{ kind: 'ok' | 'err'; label: string; text: string } | null>(() => {
    if (!hasInput) return null
    if (!result.ok) {
      const text =
        result.line > 0 && result.col
          ? t('toolbox.xmlErrPos', { line: result.line, col: result.col, msg: result.message })
          : result.line > 0
            ? t('toolbox.xmlErrLine', { line: result.line, msg: result.message })
            : t('toolbox.xmlErr', { msg: result.message })
      return { kind: 'err', label: t('toolbox.xmlStatusLabelErr'), text }
    }
    if (action === 'validate') {
      return {
        kind: 'ok',
        label: t('toolbox.xmlStatusLabelValidate'),
        text: t('toolbox.xmlValid'),
      }
    }
    if (action === 'minify') {
      return {
        kind: 'ok',
        label: t('toolbox.xmlStatusLabelMinify'),
        text: t('toolbox.xmlDoneMinify', { n: out.length }),
      }
    }
    if (action === 'toJson') {
      return {
        kind: 'ok',
        label: t('toolbox.xmlStatusLabelToJson'),
        text: t('toolbox.xmlDoneJson', { n: out.length }),
      }
    }
    if (action === 'fromJson') {
      return {
        kind: 'ok',
        label: t('toolbox.xmlStatusLabelFromJson'),
        text: t('toolbox.xmlDoneFromJson', { n: out.length }),
      }
    }
    return {
      kind: 'ok',
      label: t('toolbox.xmlStatusLabelFormat'),
      text: t('toolbox.xmlDone', { n: out.length }),
    }
  }, [hasInput, result, action, out.length, t])

  const statusText = status ? status.text : t('toolbox.xmlStatusWait', { name: actionLabel })

  const badgeTone = !hasInput || !status ? '' : status.kind === 'ok' ? ' is-ok' : ' is-err'
  const badgeText =
    !hasInput || !status
      ? t('toolbox.xmlBadgeReady')
      : status.kind !== 'ok'
        ? t('toolbox.xmlBadgeErr')
        : action === 'validate'
          ? t('toolbox.xmlBadgeValid')
          : t('toolbox.xmlBadgeDone')

  const inputTitle = action === 'fromJson' ? t('toolbox.xmlInputTitleJson') : t('toolbox.xmlInputTitle')
  const inputPh = action === 'fromJson' ? t('toolbox.xmlInputPhJson') : t('toolbox.xmlInputPh')
  const inputSub =
    action === 'format'
      ? t('toolbox.xmlInputSubFormat')
      : action === 'minify'
        ? t('toolbox.xmlInputSubMinify')
        : action === 'validate'
          ? t('toolbox.xmlInputSubValidate')
          : action === 'toJson'
            ? t('toolbox.xmlInputSubToJson')
            : t('toolbox.xmlInputSubFromJson')

  const outputSub =
    action === 'format'
      ? prefs.indent === 'tab'
        ? t('toolbox.xmlOutputSubFormatTab')
        : t('toolbox.xmlOutputSubFormat', { n: prefs.indent })
      : action === 'minify'
        ? t('toolbox.xmlOutputSubMinify')
        : action === 'validate'
          ? t('toolbox.xmlOutputSubValidate')
          : action === 'toJson'
            ? t('toolbox.xmlOutputSubToJson')
            : t('toolbox.xmlOutputSubFromJson')

  const tone = status ? (status.kind === 'ok' ? ' is-ok' : ' is-err') : ''
  const heroTitle = status
    ? status.kind === 'ok'
      ? status.label
      : t('toolbox.xmlHeroErr')
    : t('toolbox.xmlHeroWait')
  const heroIcon: DialogIconName = status
    ? status.kind === 'err'
      ? 'warning'
      : 'check'
    : 'shield'

  const errorLine = !result.ok && result.line > 0 ? result.line : 0
  const errorCol = !result.ok ? result.col ?? 1 : 1
  const errorSnippet = errorLine ? lineSnippetAt(input, errorLine, errorCol) : ''

  const treeHasError = !!hasInput && (status?.kind === 'err' || (treeResult !== null && !treeResult.ok))
  const treeErrorText =
    status?.kind === 'err'
      ? status.text
      : treeResult && !treeResult.ok
        ? treeResult.message || t('toolbox.xmlTreeErrFallback')
        : ''

  const pairInfo = useMemo(() => {
    if (!deferredInput || deferredInput.length > MAX_PAIR_SCAN) return null
    return findXmlTagPair(deferredInput, cursorPos)
  }, [deferredInput, cursorPos])

  const selectedNode = useMemo<XmlTreeNode | null>(() => {
    if (!treeResult?.ok || !selectedKey) return null
    return treeResult.nodeByKey.get(selectedKey) ?? null
  }, [treeResult, selectedKey])

  const treeEmptyReason = useMemo<'xpath-err' | 'xpath-none' | 'kw-none' | null>(() => {
    if (!treeResult?.ok) return null
    if (xpathQueryNorm) {
      if (xpathState && !xpathState.ok) return 'xpath-err'
      if (xpathState?.ok && xpathState.count === 0) return 'xpath-none'
      return null
    }
    if (treeQueryNorm && !flatRows.length) return 'kw-none'
    return null
  }, [treeResult, xpathQueryNorm, xpathState, treeQueryNorm, flatRows.length])

  const showTreeBody = !!treeResult?.ok && !!hasInput && !treeEmptyReason && flatRows.length > 0
  const exportXPathDisabled = !treeResult?.ok || !xpathState?.ok || xpathState.count === 0

  useEffect(() => {
    if (!showTreeBody) return
    const el = treeBodyRef.current
    if (!el) return
    const update = () => setTreeViewportH(el.clientHeight || 480)
    update()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [showTreeBody])

  const lastXPathScrollRef = useRef('')
  useEffect(() => {
    if (!xpathState?.ok || !xpathState.keys.size) return
    const sig = xpathState.query + '|' + Array.from(xpathState.keys).join(',')
    if (lastXPathScrollRef.current === sig) return
    const idx = flatRows.findIndex((row) => xpathState.keys.has(row.key))
    if (idx < 0) return
    const el = treeBodyRef.current
    if (!el) return
    lastXPathScrollRef.current = sig
    const top = Math.max(0, idx * TREE_ROW_H - el.clientHeight / 2 + TREE_ROW_H / 2)
    el.scrollTo({ top, behavior: scrollBehavior() })
  }, [xpathState, flatRows])

  const applyInput = useCallback((value: string) => {
    setInput(value)
    setCollapsed(new Set())
    setSelectedKey(null)
    setTreeScrollTop(0)
    setCursorPos(0)
    lastXPathScrollRef.current = ''
    if (treeBodyRef.current) treeBodyRef.current.scrollTop = 0
  }, [])

  const focusInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const jumpToError = useCallback(() => {
    if (!errorLine || !inputRef.current) return
    const lines = input.split('\n')
    const lineIdx = Math.max(0, Math.min(errorLine - 1, lines.length - 1))
    let start = 0
    for (let i = 0; i < lineIdx; i++) start += lines[i].length + 1
    const end = start + lines[lineIdx].length
    const el = inputRef.current
    el.focus()
    el.setSelectionRange(start, end)
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18
    el.scrollTop = Math.max(0, lineIdx * lineHeight - el.clientHeight / 3)
    setCursorPos(start)
  }, [input, errorLine])

  const jumpToPair = useCallback(() => {
    if (!pairInfo || !inputRef.current) return
    const el = inputRef.current
    let pos = pairInfo.openPos
    let line = pairInfo.openLine
    if (pairInfo.role === 'open' && pairInfo.closePos !== undefined) {
      pos = pairInfo.closePos
      line = pairInfo.closeLine ?? pairInfo.openLine
    } else if (pairInfo.role === 'close') {
      pos = pairInfo.openPos
      line = pairInfo.openLine
    }
    const lineEnd = input.indexOf('>', pos)
    const end = lineEnd >= 0 ? lineEnd + 1 : Math.min(input.length, pos + 1)
    el.focus()
    el.setSelectionRange(pos, end)
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18
    el.scrollTop = Math.max(0, (line - 1) * lineHeight - el.clientHeight / 3)
    setCursorPos(pos)
  }, [input, pairInfo])

  const loadFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_XML_FILE) {
        globalActions.notify('err', t('toolbox.xmlFileTooLarge'))
        return
      }
      try {
        const text = await file.text()
        applyInput(text)
        globalActions.notify('ok', t('toolbox.xmlToastImported', { name: file.name }))
        focusInput()
      } catch {
        globalActions.notify('err', t('toolbox.xmlImportFail'))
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
      const file = e.dataTransfer.files[0]
      if (file) void loadFile(file)
    },
    [loadFile],
  )

  const prepareExportContent = useCallback(
    (raw: string) => {
      let content = raw
      if (prefs.exportCrlf) content = content.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
      if (prefs.exportBom) content = '\uFEFF' + content
      return content
    },
    [prefs.exportBom, prefs.exportCrlf],
  )

  const saveFile = useCallback(
    async (raw: string, name: string, kind: 'xml' | 'json') => {
      try {
        const res = await api.file.saveText({
          suggestedName: name,
          content: prepareExportContent(raw),
          filters:
            kind === 'json'
              ? [
                  { name: 'JSON', extensions: ['json'] },
                  { name: t('ipc.allFiles'), extensions: ['*'] },
                ]
              : [
                  { name: 'XML', extensions: ['xml'] },
                  { name: t('ipc.allFiles'), extensions: ['*'] },
                ],
        })
        if (!res.ok) {
          globalActions.notify('err', res.error || t('toolbox.xmlExportFail'))
          return
        }
        if (!res.data.saved) {
          globalActions.notify('ok', t('common.exportCancelled'))
          return
        }
        if (isElectron) {
          globalActions.notify(
            'ok',
            t('common.exportedPath', { path: res.data.path ?? t('common.localFile') }),
          )
        } else {
          globalActions.notify('ok', t('toolbox.xmlToastDownloaded', { name }))
        }
      } catch {
        globalActions.notify('err', t('toolbox.xmlExportFail'))
      }
    },
    [prepareExportContent, t],
  )

  const downloadOut = useCallback(async () => {
    if (!out) return
    const isJson = action === 'toJson'
    const name = isJson
      ? 'converted.json'
      : action === 'minify'
        ? 'minified.xml'
        : action === 'validate'
          ? 'validated.xml'
          : action === 'fromJson'
            ? 'converted.xml'
            : 'formatted.xml'
    await saveFile(out, name, isJson ? 'json' : 'xml')
  }, [action, out, saveFile])

  const exportSelectedNode = useCallback(async () => {
    if (!selectedNode) return
    const raw = serializeXmlTreeNode(selectedNode, 0, indentUnit) + '\n'
    const safe = selectedNode.local.replace(/[^\w.-]/g, '_') || 'node'
    await saveFile(raw, `selected-${safe}.xml`, 'xml')
  }, [indentUnit, saveFile, selectedNode])

  const exportXPathResult = useCallback(async () => {
    if (!treeResult?.ok || !xpathState?.ok || xpathState.count === 0) return
    const blocks: string[] = []
    for (const key of xpathState.keys) {
      const node = treeResult.nodeByKey.get(key)
      if (node) blocks.push(serializeXmlTreeNode(node, 1, indentUnit))
    }
    if (!blocks.length) {
      globalActions.notify('err', t('toolbox.xmlExportXpathEmpty'))
      return
    }
    const raw = `<results>\n${blocks.join('\n')}\n</results>\n`
    await saveFile(raw, 'xpath-results.xml', 'xml')
  }, [indentUnit, saveFile, t, treeResult, xpathState])

  const pasteInput = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        globalActions.notify('err', t('toolbox.xmlToastPasteEmpty'))
        return
      }
      applyInput(text)
      globalActions.notify('ok', t('toolbox.xmlToastPasted'))
      focusInput()
    } catch {
      globalActions.notify('err', t('toolbox.pasteFailed'))
    }
  }, [applyInput, focusInput, t])

  const fillSample = useCallback(() => {
    if (action === 'fromJson') applyInput('{"name":"demo","roles":["admin","user"]}')
    else applyInput(XML_SAMPLE)
    globalActions.notify('ok', t('toolbox.xmlToastSample'))
    focusInput()
  }, [action, applyInput, focusInput, t])

  const clearInput = useCallback(() => {
    applyInput('')
    focusInput()
  }, [applyInput, focusInput])

  const swapToInput = useCallback(() => {
    if (!out) return
    applyInput(out)
    globalActions.notify('ok', t('toolbox.xmlToastSwap'))
    focusInput()
  }, [applyInput, focusInput, out, t])

  const toggleCollapsed = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const expandAll = useCallback(() => setCollapsed(new Set()), [])
  const collapseAll = useCallback(() => setCollapsed(new Set(treeKeys)), [treeKeys])

  const handleInputKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key !== '>' || e.ctrlKey || e.metaKey || e.altKey) return
      const ta = e.currentTarget
      const start = ta.selectionStart
      const end = ta.selectionEnd
      if (start !== end) return
      const before = input.slice(0, start)
      const lt = before.lastIndexOf('<')
      const gt = before.lastIndexOf('>')
      if (lt <= gt) return
      const frag = before.slice(lt)
      if (/^<(?:\/|!|\?)/.test(frag)) return
      if (/\/\s*$/.test(frag)) return
      const m = /^<([A-Za-z_][\w:.-]*)(?:\s[\s\S]*)?$/.exec(frag)
      if (!m) return
      const after = input.slice(start)
      if (after.startsWith('>') || after.startsWith('</') || after.startsWith(`</${m[1]}`)) return
      e.preventDefault()
      const tag = m[1]
      const next = input.slice(0, start) + '>' + `</${tag}>` + input.slice(end)
      applyInput(next)
      setCursorPos(start + 1)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.setSelectionRange(start + 1, start + 1)
      })
    },
    [applyInput, input],
  )

  const totalRows = flatRows.length
  const startIdx = Math.max(0, Math.floor(treeScrollTop / TREE_ROW_H) - TREE_OVERSCAN)
  const endIdx = Math.min(totalRows, Math.ceil((treeScrollTop + treeViewportH) / TREE_ROW_H) + TREE_OVERSCAN)
  const visibleRows = flatRows.slice(startIdx, endIdx)

  let xpathCountText = ''
  let xpathCountTone = ''
  let xpathCountTip = ''
  if (xpathQueryNorm) {
    if (xpathState && !xpathState.ok) {
      xpathCountText = t('toolbox.xmlXpathErrShort')
      xpathCountTone = ' is-err'
      xpathCountTip = xpathState.error
    } else if (xpathState?.ok) {
      xpathCountText = t('toolbox.xmlXpathHits', { n: xpathState.count })
      xpathCountTone = xpathState.count ? ' is-ok' : ' is-empty'
    }
  }

  const renderRow = (row: FlatRow, absoluteIdx: number): ReactNode => {
    const { node, key, depth, isRoot, isHit, isXPathHit } = row
    const hasChildren = node.children.length > 0
    const isCollapsed = !treeQueryNorm && !xpathQueryNorm && collapsed.has(key)
    const isSelected = selectedKey === key
    return (
      <div
        key={key}
        className={`tk-xf-tree-row${isRoot ? ' is-root' : ''}${isHit ? ' is-hit' : ''}${isXPathHit ? ' is-xpath-hit' : ''}${isSelected ? ' is-selected' : ''}`}
        style={{ '--d': depth, top: absoluteIdx * TREE_ROW_H } as CSSProperties}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onClick={() => setSelectedKey((prev) => (prev === key ? null : key))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setSelectedKey((prev) => (prev === key ? null : key))
          }
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            className={`tk-xf-tree-caret${isCollapsed ? ' is-collapsed' : ''}`}
            aria-expanded={!isCollapsed}
            aria-label={t('toolbox.xmlTreeToggle')}
            onClick={(e) => {
              e.stopPropagation()
              toggleCollapsed(key)
            }}
          >
            <DialogIcon name="chevron-down" size={10} />
          </button>
        ) : (
          <span className="tk-xf-tree-caret is-leaf" aria-hidden="true">
            <span className="tk-xf-tree-dot" />
          </span>
        )}
        <span
          className="tk-xf-tree-tag"
          {...(node.ns ? tipProps(`${node.tag} · ${node.ns}`) : {})}
        >
          {`<${node.tag}>`}
        </span>
        {node.nsDecls.length ? (
          <span
            className="tk-xf-tree-ns"
            {...tipProps(node.nsDecls.map((d) => `${d.name}="${d.value}"`).join('\n'))}
          >
            <DialogIcon name="database" size={9} />
            <span>
              {node.nsDecls.length === 1
                ? node.nsDecls[0].name
                : t('toolbox.xmlNsCount', { n: node.nsDecls.length })}
            </span>
          </span>
        ) : null}
        {node.attrs.map((attr, idx) => {
          const full = `${attr.name}="${attr.value}"`
          const shown = `${attr.name}="${truncateText(attr.value, 18)}"`
          return (
            <span
              key={idx}
              className="tk-xf-tree-attr"
              {...(shown !== full ? tipProps(full) : {})}
            >
              {shown}
            </span>
          )
        })}
        <span className="tk-xf-tree-meta">
          {hasChildren ? (
            <span className="tk-xf-tree-count">
              {t('toolbox.xmlTreeChildren', { n: node.children.length })}
            </span>
          ) : node.text ? (
            <span
              className="tk-xf-tree-text"
              {...(truncateText(node.text, 26) !== node.text ? tipProps(node.text) : {})}
            >
              {truncateText(node.text, 26)}
            </span>
          ) : (
            <span className="tk-xf-tree-count">{t('toolbox.xmlTreeEmptyNode')}</span>
          )}
          <button
            type="button"
            className="tk-xf-tree-xpath"
            aria-label={t('toolbox.xmlCopyXpath')}
            {...tipProps(t('toolbox.xmlCopyXpath'))}
            onClick={(e) => {
              e.stopPropagation()
              void copy(node.xpath)
            }}
          >
            <DialogIcon name="copy" size={10} />
          </button>
        </span>
      </div>
    )
  }

  const indentOptions: Array<{ value: XmlIndent; label: MsgKey; icon: DialogIconName }> = [
    { value: 2, label: 'toolbox.xmlIndent2', icon: 'list' },
    { value: 4, label: 'toolbox.xmlIndent4', icon: 'list' },
    { value: 'tab', label: 'toolbox.xmlIndentTab', icon: 'list' },
  ]

  const inputActions: ToolbarAction[] = [
    {
      id: 'import',
      label: t('toolbox.xmlImport'),
      icon: 'folder-open',
      tone: 'accent',
      onClick: pickFile,
    },
    {
      id: 'paste',
      label: t('toolbox.paste'),
      icon: 'import',
      onClick: () => void pasteInput(),
    },
    {
      id: 'sample',
      label: t('toolbox.devSample'),
      icon: 'bolt',
      onClick: fillSample,
    },
    {
      id: 'clear',
      label: t('toolbox.clear'),
      icon: 'trash',
      tone: 'danger',
      onClick: clearInput,
      push: true,
    },
  ]

  const outputActions: ToolbarAction[] = [
    {
      id: 'copy',
      label: t('toolbox.ksCopyResult'),
      icon: 'copy',
      tone: 'accent',
      disabled: !out,
      onClick: () => void copy(out),
    },
    {
      id: 'export',
      label: t('toolbox.xmlExport'),
      icon: 'export',
      disabled: !out,
      onClick: () => void downloadOut(),
    },
    {
      id: 'exportOpts',
      label: t('toolbox.xmlOptionsExport'),
      icon: 'sliders',
      active: exportOptsOpen,
      onClick: () => setExportOptsOpen((v) => !v),
    },
    ...(action !== 'toJson' && action !== 'fromJson'
      ? [
          {
            id: 'swap',
            label: t('toolbox.ksSwapToInput'),
            icon: 'convert' as DialogIconName,
            disabled: !out,
            onClick: swapToInput,
          },
        ]
      : []),
  ]

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-xf-app">
        <section className="tk-s2t-shell tk-xf-top-shell">
          <div className="tk-s2t-face tk-xf-top-face">
            <div className="tk-xf-top-row">
              <div className="tk-xf-brand">
                <span className="tk-xf-mark" aria-hidden="true">
                  <DialogIcon name="code" size={18} />
                </span>
                <div className="tk-xf-brand-text">
                  <span className="tk-xf-kicker">MARKUP · XML</span>
                  <h1>{t('toolbox.xmlfmt')}</h1>
                </div>
                <span className={`tk-xf-badge${badgeTone}`}>{badgeText}</span>
              </div>

              <div className="tk-xf-controls">
                <div className="tk-xf-pills" role="tablist" aria-label={t('toolbox.xmlGroupAction')}>
                  {ACTION_LIST.map((item) => {
                    const meta = ACTION_META[item]
                    return (
                      <button
                        key={item}
                        type="button"
                        role="tab"
                        aria-selected={action === item}
                        className={`tk-xf-pill${action === item ? ' on' : ''}`}
                        onClick={() => setAction(item)}
                      >
                        <DialogIcon name={meta.icon} size={14} />
                        <span>{t(meta.label)}</span>
                      </button>
                    )
                  })}
                </div>

                {showIndent ? (
                  <div className="tk-xf-indent">
                    <span className="tk-xf-indent-label">{t('toolbox.xmlGroupIndent')}</span>
                    <div
                      className="tk-xf-seg"
                      style={{ '--cols': 3 } as CSSProperties}
                      role="group"
                      aria-label={t('toolbox.xmlIndent')}
                    >
                      {indentOptions.map((opt) => (
                        <button
                          key={String(opt.value)}
                          type="button"
                          className={`tk-xf-seg-btn${prefs.indent === opt.value ? ' on' : ''}`}
                          aria-pressed={prefs.indent === opt.value}
                          onClick={() => updatePrefs({ indent: opt.value })}
                        >
                          <DialogIcon name={opt.icon} size={12} />
                          <span>{t(opt.label)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {action === 'fromJson' ? (
                  <label className="tk-xf-root-field">
                    <span className="tk-xf-indent-label">{t('toolbox.xmlRootName')}</span>
                    <input
                      type="text"
                      value={prefs.rootName}
                      onChange={(e) => updatePrefs({ rootName: e.target.value })}
                      placeholder={t('toolbox.xmlRootAuto')}
                      aria-label={t('toolbox.xmlRootName')}
                      spellCheck={false}
                    />
                  </label>
                ) : null}

                {action === 'format' || action === 'validate' || action === 'toJson' ? (
                  <button
                    type="button"
                    className={`tk-xf-opt-toggle${optsOpen ? ' on' : ''}`}
                    aria-expanded={optsOpen}
                    onClick={() => setOptsOpen((v) => !v)}
                  >
                    <DialogIcon name="sliders" size={13} />
                    <span>
                      {action === 'toJson'
                        ? t('toolbox.xmlOptionsJson')
                        : t('toolbox.xmlOptionsFormat')}
                    </span>
                  </button>
                ) : null}

                <span className="tk-xf-live">
                  <DialogIcon name="bolt" size={12} />
                  <span>{t('toolbox.xmlLive')}</span>
                </span>
              </div>
            </div>

            {optsOpen && (action === 'format' || action === 'validate') ? (
              <div className="tk-xf-opts-panel">
                <div className="tk-xf-opt-group">
                  <span className="tk-xf-indent-label">{t('toolbox.xmlOptAttrWrap')}</span>
                  <div
                    className="tk-xf-seg is-sm"
                    style={{ '--cols': 3 } as CSSProperties}
                    role="group"
                    aria-label={t('toolbox.xmlOptAttrWrap')}
                  >
                    {[
                      { value: 0, label: t('toolbox.xmlOptAttrWrapOff') },
                      { value: 80, label: '80' },
                      { value: 120, label: '120' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`tk-xf-seg-btn${prefs.attrWrap === opt.value ? ' on' : ''}`}
                        aria-pressed={prefs.attrWrap === opt.value}
                        onClick={() => updatePrefs({ attrWrap: opt.value })}
                      >
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="tk-xf-opt-toggles">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.sortAttrs}
                    className={`tk-xf-toggle-pill${prefs.sortAttrs ? ' on' : ''}`}
                    onClick={() => updatePrefs({ sortAttrs: !prefs.sortAttrs })}
                  >
                    <span className="tk-xf-toggle-track" aria-hidden="true">
                      <i />
                    </span>
                    <span>{t('toolbox.xmlOptSortAttrs')}</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.selfCloseEmpty}
                    className={`tk-xf-toggle-pill${prefs.selfCloseEmpty ? ' on' : ''}`}
                    onClick={() => updatePrefs({ selfCloseEmpty: !prefs.selfCloseEmpty })}
                  >
                    <span className="tk-xf-toggle-track" aria-hidden="true">
                      <i />
                    </span>
                    <span>{t('toolbox.xmlOptSelfClose')}</span>
                  </button>
                  <span className="tk-xf-opt-hint">{t('toolbox.xmlOptRemember')}</span>
                </div>
              </div>
            ) : null}

            {optsOpen && action === 'toJson' ? (
              <div className="tk-xf-opts-panel">
                <div className="tk-xf-opt-group">
                  <span className="tk-xf-indent-label">{t('toolbox.xmlOptAttrMode')}</span>
                  <div className="tk-xf-seg is-sm" role="group" aria-label={t('toolbox.xmlOptAttrMode')}>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.attrMode === 'prefix' ? ' on' : ''}`}
                      aria-pressed={prefs.attrMode === 'prefix'}
                      onClick={() => updatePrefs({ attrMode: 'prefix' })}
                    >
                      <span>{t('toolbox.xmlOptAttrPrefix')}</span>
                    </button>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.attrMode === 'flat' ? ' on' : ''}`}
                      aria-pressed={prefs.attrMode === 'flat'}
                      onClick={() => updatePrefs({ attrMode: 'flat' })}
                    >
                      <span>{t('toolbox.xmlOptAttrFlat')}</span>
                    </button>
                  </div>
                </div>
                <div className="tk-xf-opt-group">
                  <span className="tk-xf-indent-label">{t('toolbox.xmlOptTextKey')}</span>
                  <div className="tk-xf-seg is-sm" role="group" aria-label={t('toolbox.xmlOptTextKey')}>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.textKey === '#text' ? ' on' : ''}`}
                      aria-pressed={prefs.textKey === '#text'}
                      onClick={() => updatePrefs({ textKey: '#text' })}
                    >
                      <span>#text</span>
                    </button>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.textKey === '$text' ? ' on' : ''}`}
                      aria-pressed={prefs.textKey === '$text'}
                      onClick={() => updatePrefs({ textKey: '$text' })}
                    >
                      <span>$text</span>
                    </button>
                  </div>
                </div>
                <div className="tk-xf-opt-group">
                  <span className="tk-xf-indent-label">{t('toolbox.xmlOptArrayMode')}</span>
                  <div className="tk-xf-seg is-sm" role="group" aria-label={t('toolbox.xmlOptArrayMode')}>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.arrayMode === 'auto' ? ' on' : ''}`}
                      aria-pressed={prefs.arrayMode === 'auto'}
                      onClick={() => updatePrefs({ arrayMode: 'auto' })}
                    >
                      <span>{t('toolbox.xmlOptArrayAuto')}</span>
                    </button>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.arrayMode === 'always' ? ' on' : ''}`}
                      aria-pressed={prefs.arrayMode === 'always'}
                      onClick={() => updatePrefs({ arrayMode: 'always' })}
                    >
                      <span>{t('toolbox.xmlOptArrayAlways')}</span>
                    </button>
                  </div>
                </div>
                <div className="tk-xf-opt-group">
                  <span className="tk-xf-indent-label">{t('toolbox.xmlOptCdata')}</span>
                  <div className="tk-xf-seg is-sm" role="group" aria-label={t('toolbox.xmlOptCdata')}>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.cdataMode === 'text' ? ' on' : ''}`}
                      aria-pressed={prefs.cdataMode === 'text'}
                      onClick={() => updatePrefs({ cdataMode: 'text' })}
                    >
                      <span>{t('toolbox.xmlOptCdataText')}</span>
                    </button>
                    <button
                      type="button"
                      className={`tk-xf-seg-btn${prefs.cdataMode === 'marker' ? ' on' : ''}`}
                      aria-pressed={prefs.cdataMode === 'marker'}
                      onClick={() => updatePrefs({ cdataMode: 'marker' })}
                    >
                      <span>{t('toolbox.xmlOptCdataMarker')}</span>
                    </button>
                  </div>
                </div>
                <div className="tk-xf-opt-toggles">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.typeInference}
                    className={`tk-xf-toggle-pill${prefs.typeInference ? ' on' : ''}`}
                    onClick={() => updatePrefs({ typeInference: !prefs.typeInference })}
                  >
                    <span className="tk-xf-toggle-track" aria-hidden="true">
                      <i />
                    </span>
                    <span>{t('toolbox.xmlOptInfer')}</span>
                  </button>
                  <span className="tk-xf-opt-hint">{t('toolbox.xmlOptRemember')}</span>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <div className="tk-xf-grid">
          <section
            className={`tk-s2t-shell tk-xf-card${dragOver ? ' is-drop' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
            }}
            onDrop={onDrop}
          >
            <div className="tk-s2t-face tk-xf-face">
              <header className="tk-s2t-card-head tk-xf-card-head">
                <span className="tk-s2t-card-ic is-blue">
                  <DialogIcon name={action === 'fromJson' ? 'braces' : 'text'} size={15} />
                </span>
                <div className="tk-xf-card-titles">
                  <h3>{inputTitle}</h3>
                  <p>{inputSub}</p>
                </div>
              </header>

              <div className="tk-xf-toolbar" role="toolbar" aria-label={t('toolbox.xmlGroupAction')}>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="tk-xf-file"
                  accept=".xml,.svg,.xhtml,.json,text/xml,application/xml,application/json,image/svg+xml"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void loadFile(file)
                    e.target.value = ''
                  }}
                />
                <ActionBar actions={inputActions} menuLabel={t('toolbox.xmlMore')} />
              </div>

              <textarea
                ref={inputRef}
                className="tk-xf-code"
                value={input}
                onChange={(e) => {
                  applyInput(e.target.value)
                  setCursorPos(e.target.selectionStart ?? e.target.value.length)
                }}
                onKeyDown={handleInputKeyDown}
                onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
                onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
                onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
                placeholder={inputPh}
                aria-label={inputTitle}
                spellCheck={false}
                wrap="soft"
              />

              <footer className="tk-xf-card-foot">
                <span className="tk-xf-charcount">
                  <DialogIcon name="text" size={12} />
                  <span>{t('toolbox.xmlCharsN', { n: input.length.toLocaleString() })}</span>
                </span>
                {pairInfo ? (
                  <button
                    type="button"
                    className="tk-xf-pair-chip"
                    onClick={jumpToPair}
                    {...tipProps(t('toolbox.xmlPairJump'))}
                  >
                    <DialogIcon name="code" size={11} />
                    <span>
                      {pairInfo.self
                        ? t('toolbox.xmlPairSelf', { tag: pairInfo.tag, line: pairInfo.openLine })
                        : t('toolbox.xmlPairChip', {
                            tag: pairInfo.tag,
                            a: pairInfo.openLine,
                            b: pairInfo.closeLine ?? pairInfo.openLine,
                          })}
                    </span>
                  </button>
                ) : null}
                <span className="tk-xf-foot-meta">
                  {t('toolbox.xmlFootMeta', { n: inputLines })}
                </span>
              </footer>
            </div>
          </section>

          <section className="tk-s2t-shell tk-xf-card">
            <div className="tk-s2t-face tk-xf-face">
              <header className="tk-s2t-card-head tk-xf-card-head">
                <span className="tk-s2t-card-ic is-amber">
                  <DialogIcon name="tree" size={15} />
                </span>
                <div className="tk-xf-card-titles">
                  <h3>{t('toolbox.xmlTreeTitle')}</h3>
                  <p>{t('toolbox.xmlTreeSub')}</p>
                </div>
                <span className="tk-s2t-grow" />
                <div className="tk-xf-actions">
                  {nsDeclCount ? (
                    <span className="tk-xf-tree-ns-top">{t('toolbox.xmlNsCount', { n: nsDeclCount })}</span>
                  ) : null}
                  <span className="tk-xf-charcount">
                    <DialogIcon name="bolt" size={12} />
                    <span>{t('toolbox.xmlTreeLive')}</span>
                  </span>
                </div>
              </header>

              <div className="tk-xf-tree-wrap">
                {!hasInput ? (
                  <div className="tk-xf-tree-empty">
                    <span className="tk-xf-tree-empty-ic">
                      <DialogIcon name="tree" size={16} />
                    </span>
                    <span>{t('toolbox.xmlTreeEmpty')}</span>
                  </div>
                ) : treeHasError ? (
                  <div className="tk-xf-tree-empty is-err">
                    <span className="tk-xf-tree-empty-ic">
                      <DialogIcon name="warning" size={16} />
                    </span>
                    <span>
                      <strong>{t('toolbox.xmlTreeErrTitle')}</strong>
                      <br />
                      {treeErrorText}
                    </span>
                  </div>
                ) : treeResult && treeResult.ok ? (
                  <>
                    <div className="tk-xf-tree-tools">
                      <span className={`tk-xf-tree-search${xpathMode ? ' is-xpath' : ''}`}>
                        {xpathMode ? (
                          <span className="tk-xf-xpath-prefix">XPath</span>
                        ) : (
                          <DialogIcon name="search" size={12} />
                        )}
                        <input
                          type="text"
                          value={treeQuery}
                          onChange={(e) => setTreeQuery(e.target.value)}
                          placeholder={
                            xpathMode
                              ? t('toolbox.xmlXpathPh')
                              : t('toolbox.xmlTreeSearchPh')
                          }
                          aria-label={
                            xpathMode
                              ? t('toolbox.xmlXpathAria')
                              : t('toolbox.xmlTreeSearchAria')
                          }
                          spellCheck={false}
                        />
                        {treeQuery ? (
                          <button
                            type="button"
                            className="tk-xf-tree-search-clear"
                            aria-label={t('toolbox.clear')}
                            onClick={() => setTreeQuery('')}
                          >
                            <DialogIcon name="close" size={11} />
                          </button>
                        ) : null}
                      </span>
                      <button type="button" className="tk-xf-tree-tool" onClick={expandAll}>
                        {t('toolbox.xmlTreeExpandAll')}
                      </button>
                      <button type="button" className="tk-xf-tree-tool" onClick={collapseAll}>
                        {t('toolbox.xmlTreeCollapseAll')}
                      </button>
                      <button
                        type="button"
                        className="tk-xf-tree-tool is-icon"
                        disabled={!selectedNode}
                        aria-label={t('toolbox.xmlExportSelected')}
                        {...tipProps(t('toolbox.xmlExportSelected'))}
                        onClick={() => void exportSelectedNode()}
                      >
                        <DialogIcon name="export" size={12} />
                      </button>
                    </div>
                    {xpathQueryNorm ? (
                      <div className="tk-xf-xpath-bar">
                        <span
                          className={`tk-xf-xpath-count${xpathCountTone}`}
                          {...(xpathCountTip ? tipProps(xpathCountTip) : {})}
                        >
                          {xpathCountText || '—'}
                        </span>
                        <button
                          type="button"
                          className="tk-xf-tree-tool is-icon"
                          disabled={exportXPathDisabled}
                          aria-label={t('toolbox.xmlExportXpath')}
                          {...tipProps(t('toolbox.xmlExportXpath'))}
                          onClick={() => void exportXPathResult()}
                        >
                          <DialogIcon name="export" size={12} />
                        </button>
                      </div>
                    ) : null}
                    {treeEmptyReason ? (
                      <div className="tk-xf-tree-empty">
                        <span className="tk-xf-tree-empty-ic">
                          <DialogIcon name="search" size={16} />
                        </span>
                        <span>
                          {treeEmptyReason === 'xpath-err'
                            ? t('toolbox.xmlXpathErr', {
                                msg: xpathState && !xpathState.ok ? xpathState.error : '',
                              })
                            : treeEmptyReason === 'xpath-none'
                              ? t('toolbox.xmlXpathNoMatch')
                              : t('toolbox.xmlTreeNoMatch')}
                        </span>
                      </div>
                    ) : (
                      <div
                        ref={treeBodyRef}
                        className="tk-xf-tree-body"
                        onScroll={(e) => setTreeScrollTop(e.currentTarget.scrollTop)}
                      >
                        <div
                          className="tk-xf-tree-vlist"
                          style={{ height: totalRows * TREE_ROW_H }}
                        >
                          {visibleRows.map((row, idx) => renderRow(row, startIdx + idx))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="tk-xf-tree-empty">
                    <span className="tk-xf-tree-empty-ic">
                      <DialogIcon name="tree" size={16} />
                    </span>
                    <span>{t('toolbox.xmlTreeNone')}</span>
                  </div>
                )}
              </div>
              {treeResult && treeResult.ok ? (
                <footer className="tk-xf-tree-foot">
                  <span
                    className="tk-xf-sum-chip"
                    {...tipProps(
                      treeResult.stats.root +
                        (selectedNode ? ` · ${selectedNode.xpath}` : ''),
                    )}
                  >
                    <DialogIcon name="code" size={12} />
                    <span>{t('toolbox.xmlTreeRoot', { name: treeResult.stats.root })}</span>
                  </span>
                  <span className="tk-xf-sum-chip">
                    <DialogIcon name="list" size={12} />
                    <span>{t('toolbox.xmlTreeElements', { n: treeResult.stats.elements })}</span>
                  </span>
                  <span className="tk-xf-sum-chip">
                    <DialogIcon name="tree" size={12} />
                    <span>{t('toolbox.xmlTreeDepth', { n: treeResult.stats.depth })}</span>
                  </span>
                </footer>
              ) : null}
            </div>
          </section>

          <section className="tk-s2t-shell tk-xf-card">
            <div className={`tk-s2t-face tk-xf-face tk-xf-result-face${tone}`}>
              <header className="tk-s2t-card-head tk-xf-card-head">
                <span className="tk-s2t-card-ic">
                  <DialogIcon name="document" size={15} />
                </span>
                <div className="tk-xf-card-titles">
                  <h3>{t('toolbox.xmlOutputTitle')}</h3>
                  <p>{outputSub}</p>
                </div>
              </header>

              <div className="tk-xf-toolbar" role="toolbar" aria-label={t('toolbox.xmlGroupAction')}>
                <ActionBar actions={outputActions} menuLabel={t('toolbox.xmlMore')} />
              </div>

              {exportOptsOpen ? (
                <div className="tk-xf-export-opts">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.exportBom}
                    className={`tk-xf-toggle-pill${prefs.exportBom ? ' on' : ''}`}
                    onClick={() => updatePrefs({ exportBom: !prefs.exportBom })}
                  >
                    <span className="tk-xf-toggle-track" aria-hidden="true">
                      <i />
                    </span>
                    <span>{t('toolbox.xmlOptBom')}</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.exportCrlf}
                    className={`tk-xf-toggle-pill${prefs.exportCrlf ? ' on' : ''}`}
                    onClick={() => updatePrefs({ exportCrlf: !prefs.exportCrlf })}
                  >
                    <span className="tk-xf-toggle-track" aria-hidden="true">
                      <i />
                    </span>
                    <span>{t('toolbox.xmlOptCrlf')}</span>
                  </button>
                </div>
              ) : null}

              <div
                className={`tk-xf-hero${tone}${errorLine ? ' is-jump' : ''}`}
                role={errorLine ? 'button' : undefined}
                tabIndex={errorLine ? 0 : undefined}
                onClick={errorLine ? jumpToError : undefined}
                onKeyDown={
                  errorLine
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          jumpToError()
                        }
                      }
                    : undefined
                }
              >
                <span className="tk-xf-hero-ic">
                  <DialogIcon name={heroIcon} size={15} />
                </span>
                <span className="tk-xf-hero-text">
                  <strong>{heroTitle}</strong>
                  <span>{statusText}</span>
                  {errorSnippet ? <code className="tk-xf-err-line">{errorSnippet}</code> : null}
                </span>
              </div>

              <textarea
                className="tk-xf-code"
                value={out}
                readOnly
                placeholder={t('toolbox.xmlOutputPh')}
                aria-label={t('toolbox.xmlOutputTitle')}
                spellCheck={false}
                wrap="soft"
              />

              <div className="tk-xf-metrics">
                <div className="tk-xf-metric">
                  <span>{t('toolbox.xmlStatOut')}</span>
                  <strong>{out ? out.length.toLocaleString() : '—'}</strong>
                </div>
                <div className="tk-xf-metric">
                  <span>{t('toolbox.xmlStatLines')}</span>
                  <strong>{out ? outputLines.toLocaleString() : '—'}</strong>
                </div>
                <div className="tk-xf-metric">
                  <span>{t('toolbox.xmlStatAction')}</span>
                  <strong>{actionLabel}</strong>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}