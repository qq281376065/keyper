import { useLineMatches, usePrettyJson } from '@/hooks/useJsonText'
import { TextReaderDialog } from '@/components/valueViewer/TextReader'
import { scrollBehavior } from '@/utils/motion'
import { ReadIssue, RowMenuMask } from '@/components/valueViewer/ValueViewerBits'
import { blocksKeyChange, confirmDiscard, reviewConflict, useDirtyKeys, readDraft, writeDraft, type ValueDraft } from '@/store/valueDrafts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DialogIcon } from '@/components/DialogIcon'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { FilterBox } from '@/components/FilterBox'
import { MemcachedBulkOpsPanel } from '@/components/MemcachedBulkOpsPanel'
import { MemcachedOverview } from '@/components/MemcachedOverview'
import { PromptDialog } from '@/components/PromptDialog'
import { VirtualStringLines } from '@/components/VirtualStringLines'
import { ValueFormatMenu } from '@/components/ValueFormatMenu'
import { ValueFormatView } from '@/components/ValueFormatView'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { api } from '@/api'
import { useRedis } from '@/store/useRedis'
import { useSessionStore } from '@/hooks/useSessionStore'
import { useTabBlur } from '@/hooks/useTabBlur'
import { useValueFormats } from '@/hooks/useValueFormats'
import { useObservable } from '@/store/subscription'
import { copyText } from '@/utils/clipboard'
import { emitMcKeysChanged, onMcKeysChanged } from '@/utils/memcachedEvents'
import { formatBytes, formatTtl, ttlTone } from '@/utils/format'
import type { TFunction } from '@shared/i18n'

/**
 * Memcached 单个键的值查看器。
 *
 * Memcached 只有一种值形态：一段不透明字节。因此这里等价于 Redis 的
 * string 分支，并完整复用它的交互外壳与内容组件：
 *   · 票根式头部（存根 + 压痕 + 水印）与右上角 ⋮ 操作菜单；
 *   · 分段式工具栏：格式 / JSON 美化 / 自动换行 / 刷新 / 更多（编辑、复制、原文阅读、导出）；
 *   · 值内容搜索（按行过滤 + 命中高亮）；
 *   · 逐行行号视图（VirtualStringLines）；
 *   · 双击值区域或点「编辑」进入行内编辑，Esc 取消、Ctrl+Enter 保存；
 *   · 底部提示行与琥珀色「只读」标签；
 *   · 底部键书签（方案 05）：固定详情 + 横向标签 + 更多面板。
 *
 * TTL 只有服务端支持 meta get（Memcached 1.6+）时才拿得到；
 * 拿不到时头部显示「—」，编辑保存会退化为永久键，并在提示文案里说明。
 */

interface LoadedValue {
  cas?: string
  key: string
  data: string
  bytes: number
  flags: number
  /** -1 = 永久；undefined = 服务端不支持 meta，无法读取 */
  ttl?: number
}

/** 书签的统计快照：TTL / 大小 / flags 在每次读到值后记下，供悬停卡展示 */
interface McTabStat {
  ttl?: number
  bytes?: number
  flags?: number
}

const MENU_WIDTH = 196

/**
 * 书签名渲染：中间省略（保留头尾），省略号单独包一层。
 * Memcached 键名常用于拼装命名空间 + 业务标识，区分度多在尾部；
 * 截断标记单独用三个点并着色，一眼能看出名字没显示全。
 */
function tabLabel(text: string, t: TFunction, head = 12, tail = 8): React.ReactNode {
  if (text.length <= head + tail + 1) return text
  return (
    <>
      {text.slice(0, head)}
      <span className="vt-ell" aria-label={t('memcachedValueViewer.nameTruncated')}>
        ...
      </span>
      {text.slice(-tail)}
    </>
  )
}

export function MemcachedValueViewer({ connectionId }: { connectionId: string }) {
  const { t } = useI18n()
  const { state, notify, askConfirm, markSelected, toggleFavorite } = useRedis()
  const activeConnection = state.connections.find((item) => item.id === connectionId)
  /*
   * 必须订阅本会话的 store，不能只靠 useRedis()。
   *
   * useRedis() 返回的 state 是个代理：在标签树外读的是全局 store。
   * 少了这一行订阅，左栏写入 selectedKey 后本组件不会重渲染 ——
   * 表现为"点了键，右边一直是概览"。ValueViewer 用的是同一套模式。
   */
  useObservable(useSessionStore())
  const selectedKey = state.selectedKey

  const [value, setValue] = useState<LoadedValue | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ message?: string } | null>(null)
  const [reloading, setReloading] = useState(false)

  const raw = value?.data ?? ''
  const parsed = usePrettyJson(raw)
  const valueFormats = useValueFormats(
    value?.key ?? '',
    raw,
    connectionId,
    'memcached',
    parsed.ok,
  )
  const detectionText =
    valueFormats.detected.length > 0
      ? t('valueFormats.detectedStatus', {
          formats: valueFormats.detected
            .map((item) =>
              item === 'tree'
                ? t('valueFormats.tree')
                : item === 'jwt'
                  ? t('valueFormats.jwt')
                  : item === 'base64'
                    ? t('valueFormats.base64')
                    : t('valueFormats.php'),
            )
            .join(' / '),
        })
      : null

  const [wrap, setWrap] = useState(true)
  const [pretty, setPretty] = useState(true)
  const [filter, setFilter] = useState('')
  /** string「更多」菜单：收纳编辑 / 复制 / 原文阅读 / 导出 */
  const [stringMenu, setStringMenu] = useState<{ top: number; left: number } | null>(null)
  /** 原文阅读快照：打开时冻结原文，后台刷新不改变正在查看的内容 */
  const [readerSnapshot, setReaderSnapshot] = useState<{ text: string } | null>(null)

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [renaming, setRenaming] = useState(false)

  /* ---------------- 底部键书签（方案 05） ----------------
   * 每个连接的 Workspace 各自挂载一个本组件，书签因此天然按连接隔离：
   * 切换连接就是切换 Workspace，两个实例的集合不会混排。
   */
  const dirty = useDirtyKeys(state.activeId, state.activeDb)
  function guardKeys(keys: string[]) {
    return confirmDiscard(askConfirm, { ids: [state.activeId ?? ''], db: state.activeDb, keys })
  }
  const openTabs = state.openKeyTabs
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [tabStats, setTabStats] = useState<Record<string, McTabStat>>({})
  const [tabMenuOpen, setTabMenuOpen] = useState(false)
  const [tabQuery, setTabQuery] = useState('')
  const [tabArrows, setTabArrows] = useState({ left: false, right: false })
  const [tabHover, setTabHover] = useState<{
    key: string
    left: number
    top: number
    side: 'above' | 'below'
    caret: number
  } | null>(null)

  const tabStripRef = useRef<HTMLDivElement | null>(null)
  const tabMenuInputRef = useRef<HTMLInputElement | null>(null)
  const tabHoverTimer = useRef<number | null>(null)

  const editRef = useRef<HTMLTextAreaElement | null>(null)
  /** 广播回调里要判断"是否正在编辑"；用 ref 避免每次编辑切换都重订阅事件 */
  const baseline = useRef<ValueDraft | null>(null)
  const draftTarget = { id: connectionId, db: state.activeDb, key: selectedKey ?? '' }
  const editingRef = useRef(false)
  editingRef.current = editing
  const readSeq = useRef(0)

  useEffect(() => {
    const seq = ++readSeq.current
    setReloading(false)
    setStringMenu(null)
    setReaderSnapshot(null)
    if (!selectedKey) {
      setLoading(false)
      setValue(null)
      setError(null)
      setEditing(false)
      setDraft('')
      return
    }
    setLoading(true)
    setError(null)
    setFilter('')
    const saved = readDraft(draftTarget)
    baseline.current = saved ?? null
    setEditing(!!saved)
    setDraft(saved?.text ?? '')
    if (saved) notify('ok', t('safeEdit.restored'))
    /* 切到另一个键时先撤下旧值：否则加载期间头部与内容仍是上一个键，容易误删 */
    setValue((prev) => (prev && prev.key === selectedKey ? prev : null))
    void (async () => {
      try {
        await readValue(selectedKey, seq)
      } catch (err) {
        if (seq === readSeq.current) setError({ message: err instanceof Error ? err.message : t('common.loadFailed') })
      } finally {
        if (seq === readSeq.current) setLoading(false)
      }
    })()
    return () => {
      readSeq.current++
    }
  }, [connectionId, selectedKey])

  async function readValue(key: string, seq: number): Promise<boolean> {
    const res = await api.memcached.get(connectionId, key)
    if (seq !== readSeq.current || state.selectedKey !== key || state.activeId !== connectionId) return false
    if (!res.ok) throw new Error(res.error)
    if (!res.data.found) {
      setValue(null)
      setError({})
      return false
    }
    setError(null)
    setValue({
      key,
      data: res.data.data, cas: res.data.cas,
      bytes: res.data.bytes,
      flags: res.data.flags,
      ttl: res.data.ttl,
    })
    return true
  }

  /* 左栏覆盖写入同一个键时 selectedKey 不变，值区需要收到广播后自行重读 */
  useEffect(() => {
    if (!selectedKey) return
    return onMcKeysChanged(connectionId, 'value', () => {
      /* 重命名刚把 selectedKey 改到新键：旧闭包不能再读旧键 */
      if (state.selectedKey !== selectedKey || !state.selectedKey) return
      /* 编辑中的草稿优先，不能被后台刷新覆盖 */
      if (editingRef.current) return
      void refreshValue(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, selectedKey])

  async function refreshValue(silent = false): Promise<void> {
    if (!selectedKey) return
    const seq = ++readSeq.current
    setReloading(true)
    try {
      if (!await readValue(selectedKey, seq)) return
      if (!silent) notify('ok', t('memcachedValueViewer.refreshed'))
    } catch (err) {
      if (seq !== readSeq.current) return
      const message = err instanceof Error ? err.message : t('memcachedValueViewer.refreshFailed')
      if (state.selectedKey === selectedKey && !value) setError({ message })
      notify('err', message)
    } finally {
      if (seq === readSeq.current) {
        setLoading(false)
        setReloading(false)
      }
    }
  }

  /* ---------------------------------------------------------------- 底部键书签 */

  /** 外部选键（左栏 / 搜索 / 新建键）：打开并激活对应书签 */
  useEffect(() => {
    if (!selectedKey) {
      setActiveTab(null)
      return
    }
    setActiveTab(selectedKey)
  }, [selectedKey])

  /** 值读取成功后记下统计快照：书签悬停卡用，切到别的键后仍然保留 */
  useEffect(() => {
    if (!value) return
    setTabStats((prev) => ({
      ...prev,
      [value.key]: { ttl: value.ttl, bytes: value.bytes, flags: value.flags },
    }))
  }, [value])

  /** 标签失焦（切到其它连接标签）：收起悬停卡与「更多」面板，避免浮层残留 */
  useTabBlur(() => {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    setStringMenu(null)
    setReaderSnapshot(null)
  })

  useEffect(() => {
    if (!stringMenu) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setStringMenu(null)
    }
    const onResize = (): void => setStringMenu(null)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [stringMenu])

  useEffect(() => {
    if (tabMenuOpen) tabMenuInputRef.current?.focus()
  }, [tabMenuOpen])

  useEffect(() => {
    if (!tabMenuOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setTabMenuOpen(false)
        setTabQuery('')
        cancelTabHover()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tabMenuOpen])

  useEffect(
    () => () => {
      if (tabHoverTimer.current) window.clearTimeout(tabHoverTimer.current)
    },
    [],
  )

  /** 页面滚动 / 窗口变化时收起悬停卡，避免卡片悬在旧位置 */
  useEffect(() => {
    const cancel = (): void => cancelTabHover()
    window.addEventListener('scroll', cancel, true)
    window.addEventListener('resize', cancel)
    return () => {
      window.removeEventListener('scroll', cancel, true)
      window.removeEventListener('resize', cancel)
    }
  }, [])

  /** 滚轮 → 横向滚动 + 容器尺寸变化时刷新箭头可用态 */
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return
    const onWheel = (event: WheelEvent): void => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY
    }
    strip.addEventListener('wheel', onWheel, { passive: false })
    const observer = new ResizeObserver(() => syncTabArrows())
    observer.observe(strip)
    syncTabArrows()
    return () => {
      strip.removeEventListener('wheel', onWheel)
      observer.disconnect()
    }
  }, [connectionId, openTabs.length])

  /** 激活标签滚进可视区：只动横向，不带动整页滚动 */
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return
    syncTabArrows()
    if (activeTab === null) return
    const target = Array.from(strip.children).find(
      (child) => (child as HTMLElement).dataset.vtab === activeTab,
    ) as HTMLElement | undefined
    if (!target) return
    /*
     * 用视口坐标换算滚动位置：offsetLeft 的参照物是最近的定位祖先
     * （.viewer-tabs，包含「详情」和箭头），直接拿来滚会多滚一截。
     */
    const rect = target.getBoundingClientRect()
    const stripRect = strip.getBoundingClientRect()
    const left = rect.left - stripRect.left + strip.scrollLeft
    const right = left + rect.width
    if (left < strip.scrollLeft) {
      strip.scrollTo({ left: left - 2, behavior: scrollBehavior() })
    } else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: right - strip.clientWidth + 2, behavior: scrollBehavior() })
    }
  }, [activeTab, openTabs])

  function syncTabArrows(): void {
    const strip = tabStripRef.current
    if (!strip) {
      setTabArrows({ left: false, right: false })
      return
    }
    const left = strip.scrollLeft > 1
    const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
    setTabArrows((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }

  function scrollTabs(direction: -1 | 1): void {
    const strip = tabStripRef.current
    if (!strip) return
    strip.scrollBy({ left: direction * Math.max(88, strip.clientWidth * 0.72), behavior: scrollBehavior() })
  }

  /** 书签的统计快照：没有读到过值的书签回退为空对象（悬停卡显示 —） */
  function tabStat(key: string): McTabStat {
    return tabStats[key] ?? {}
  }

  function activateTab(key: string): void {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    setActiveTab(key)
    if (state.selectedKey !== key) markSelected(key)
  }

  function showDetailTab(): void {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    setActiveTab(null)
    /*
     * Memcached 左栏用 markSelected（没有 selectKey 的「重复选中可重开」语义），
     * 因此回详情时一并清空选中：再点同一个键才能重新打开它的书签。
     */
    if (state.selectedKey) markSelected(null)
  }

  /** 关闭书签：关的是当前项就切到邻近项，全关则回详情 */
  async function closeTab(key: string): Promise<void> {
    const pending = guardKeys([key])
    if (pending && !await pending) return
    cancelTabHover()
    const index = openTabs.indexOf(key)
    const next = openTabs[index + 1] ?? openTabs[index - 1] ?? null
    const rest = openTabs.filter((item) => item !== key)
    state.openKeyTabs = rest
    setTabStats((prev) => {
      if (!(key in prev)) return prev
      const stats = { ...prev }
      delete stats[key]
      return stats
    })
    if (!rest.length) {
      setTabMenuOpen(false)
      setTabQuery('')
    }
    /*
     * 当前查看的就是这个键（activeTab 或 selectedKey 任一命中）才切走。
     * 删除键的场景里两者短暂不一致，不能只看 activeTab。
     */
    if (activeTab !== key && state.selectedKey !== key) return
    if (next && rest.includes(next)) {
      setActiveTab(next)
      markSelected(next)
    } else {
      setActiveTab(null)
      markSelected(null)
    }
  }

  /** 更多菜单的批量关闭：详情页时视为“没有当前键”，关闭全部 */
  async function runTabBulk(action: 'others' | 'right' | 'all'): Promise<void> {
    cancelTabHover()
    setTabMenuOpen(false)
    setTabQuery('')
    const index = activeTab === null ? -1 : openTabs.indexOf(activeTab)
    const pending = guardKeys(action === 'all' || index < 0 ? openTabs
      : action === 'others' ? openTabs.filter((key) => key !== activeTab) : openTabs.slice(index + 1))
    if (pending && !await pending) return
    if (action === 'all' || activeTab === null || index < 0) {
      state.openKeyTabs = []
      setTabStats({})
      setActiveTab(null)
      markSelected(null)
      return
    }
    if (action === 'others') {
      state.openKeyTabs = [activeTab]
      setTabStats((prev) => (prev[activeTab] ? { [activeTab]: prev[activeTab] } : {}))
      return
    }
    const kept = openTabs.slice(0, index + 1)
    state.openKeyTabs = kept
    setTabStats((prev) => {
      const stats: Record<string, McTabStat> = {}
      for (const key of kept) if (prev[key]) stats[key] = prev[key]
      return stats
    })
  }

  function cancelTabHover(): void {
    if (tabHoverTimer.current) {
      window.clearTimeout(tabHoverTimer.current)
      tabHoverTimer.current = null
    }
    setTabHover(null)
  }

  /** 悬停 90ms 后展示统计卡：带卡片尺寸的视口内钳制 */
  function queueTabHover(key: string, el: HTMLElement): void {
    cancelTabHover()
    if (tabMenuOpen) return
    tabHoverTimer.current = window.setTimeout(() => {
      const rect = el.getBoundingClientRect()
      if (!rect.width) return
      const width = 268
      const left = Math.min(
        Math.max(8, rect.left + rect.width / 2 - width / 2),
        window.innerWidth - width - 8,
      )
      const side: 'above' | 'below' = rect.top > 180 ? 'above' : 'below'
      setTabHover({
        key,
        left,
        top: side === 'above' ? rect.top - 8 : rect.bottom + 8,
        side,
        caret: Math.min(Math.max(14, rect.left + rect.width / 2 - left), width - 14),
      })
    }, 90)
  }

  /* ---------------------------------------------------------------- 视图派生 */

  /** JSON 美化只影响展示；不合法 JSON 或关闭时原样显示 */
  const displayText = pretty && parsed.ok ? parsed.text : raw

  const lines = useMemo(
    () => (displayText ? displayText.split('\n').map((text, index) => ({ no: index + 1, text })) : []),
    [displayText],
  )

  const keyword = filter.trim().toLowerCase()
  const filteredLines = useLineMatches(lines, keyword, displayText.length)

  /** 命中片段拆分：不用 dangerouslySetInnerHTML，避免把值内容当 HTML 注入 */
  function highlightSegments(line: string): React.ReactNode[] {
    if (!keyword) return [line]
    const lower = line.toLowerCase()
    const out: React.ReactNode[] = []
    let from = 0
    let index = lower.indexOf(keyword, from)
    // 仅限制单行高亮节点数，尾部文本仍完整显示。
    while (index >= 0 && out.length < 512) {
      if (index > from) out.push(line.slice(from, index))
      out.push(
        <mark key={index} className="hit">
          {line.slice(index, index + keyword.length)}
        </mark>,
      )
      from = index + keyword.length
      index = lower.indexOf(keyword, from)
    }
    if (from < line.length) out.push(line.slice(from))
    return out
  }

  /* ---------------------------------------------------------------- 行内编辑 */

  function enterEdit(): void {
    if (!value) return
    /* 这次点击是拖选文本（复制场景），不要误入编辑态 */
    if (window.getSelection()?.toString()) return
    setFilter('')
    baseline.current = { original: value.data, initial: displayText, text: displayText, cas: value.cas }
    setDraft(displayText)
    setEditing(true)
    requestAnimationFrame(() => editRef.current?.focus())
  }

  function enterEditExplicit(): void {
    /* 双击会默认选中击处单词；清掉选区，避免被拖选守卫误拦 */
    window.getSelection()?.removeAllRanges()
    enterEdit()
  }

  /** 打开 string「更多」菜单：按触发按钮位置定位，窄屏自动贴边/向上翻转 */
  function toggleStringMenu(event: React.MouseEvent): void {
    if (stringMenu) {
      setStringMenu(null)
      return
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const width = 200
    const height = 192
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = rect.bottom + 6 + height > window.innerHeight - 8
      ? Math.max(8, rect.top - height - 6)
      : rect.bottom + 6
    setStringMenu({ top, left })
  }

  async function requestCancel() {
    const pending = guardKeys([draftTarget.key])
    if (!pending || await pending) cancelEdit()
  }

  function cancelEdit(): void {
    writeDraft(draftTarget, null)
    baseline.current = null
    setEditing(false)
    setDraft('')
  }

  async function saveEdit(): Promise<void> {
    if (!value || saving) return
    const base = baseline.current
    if (!base || !base.cas || base.cas === '0') {
      notify('err', t('safeEdit.noCas'))
      return
    }
    if (draft === base.initial) {
      cancelEdit()
      return
    }
    setSaving(true)
    try {
      if (value.ttl === undefined && !await askConfirm({
        scene: 'field', force: true, danger: true,
        title: t('safeEdit.unknownTtl'), message: t('safeEdit.makePermanent'), confirmText: t('common.save'),
      })) return
      const stillHere = () => state.activeId === connectionId && state.selectedKey === value.key && baseline.current === base
      if (!stillHere()) return
      const write = (expectedCas: string) => api.memcached.set(connectionId, value.key, draft, {
        mode: 'replace', expectedCas, allowPermanent: value.ttl === undefined,
      })
      let res = await write(base.cas)
      if (res.ok && res.data.conflict && stillHere()) {
        const latest = await api.memcached.get(connectionId, value.key)
        if (latest.ok && latest.data.found && latest.data.cas && stillHere()) {
          if (!await reviewConflict(askConfirm, draftTarget, base.original, latest.data.data, draft) || !stillHere()) return
          res = await write(latest.data.cas)
        }
      }
      if (!res.ok) throw new Error(res.error)
      if (!res.data.ok) throw new Error(res.data.message ?? t('memcachedKeyDialog.writeFailed'))
      notify('ok', value.ttl === undefined ? t('memcachedValueViewer.saved') : t('common.saved'))
      if (state.selectedKey !== value.key || baseline.current !== base) {
        writeDraft(draftTarget, null)
        return
      }
      cancelEdit()
      emitMcKeysChanged(connectionId, 'value')
      await refreshValue(true)
    } catch (err) {
      notify('err', err instanceof Error ? err.message : t('common.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  /* ---------------------------------------------------------------- 值操作 */

  async function copyValue(): Promise<void> {
    if (!displayText) {
      notify('err', t('memcachedValueViewer.contentEmpty'))
      return
    }
    const done = await copyText(displayText)
    notify(done ? 'ok' : 'err', done ? t('memcachedValueViewer.copied', { count: displayText.length }) : t('common.copyFailedCheckClipboardPermissions'))
  }

  async function copyKeyName(): Promise<void> {
    if (!value) return
    const done = await copyText(value.key)
    notify(done ? 'ok' : 'err', done ? t('common.copiedKeyName') : t('common.copyFailedCheckClipboardPermissions'))
  }

  async function exportValue(): Promise<void> {
    if (!value) return
    /* 键名可能含 : / * ? 等不适合做文件名的字符，统一替换 */
    const suggested = `${value.key.replace(/[\\/:*?"<>|]/g, '_')}.txt`
    const res = await api.file.saveText({ suggestedName: suggested, content: displayText })
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.saved) {
      notify('ok', t('common.exportCancelled'))
      return
    }
    notify('ok', t('common.exportedPath', { path: res.data.path ?? t('common.localFile') }))
  }

  /**
   * 删除键。
   *
   * 与 Redis 的 deleteKeys 同一套二次确认：键名 + 过期 + 大小 + flags 的结构化明细，
   * 不可撤销的明确提示，并尊重设置里的「删除键前确认」开关。
   * 删除成功后同步关掉对应书签（有邻近书签就切过去，否则回详情）。
   */
  async function remove(): Promise<void> {
    if (!value) return
    const key = value.key
    if (blocksKeyChange(notify, connectionId, [key])) return
    const details = [
      { label: t('common.keyName'), copyable: true, value: key, mono: true },
      ...(value.ttl !== undefined
        ? [{ label: t('common.expiration'), value: formatTtl(value.ttl), ttlSeconds: value.ttl, mono: true, tone: 'muted' as const }]
        : []),
      { label: t('common.size'), value: formatBytes(value.bytes), mono: true, tone: 'muted' as const },
      { label: 'flags', value: String(value.flags), mono: true, tone: 'muted' as const },
    ]
    await askConfirm({
      scene: 'delete',
      force: false,
      target: { connectionId },
      title: t('common.deleteKey'),
      message: t('memcachedKeyBrowser.keyRemovedCurrentInstance'),
      details,
      warning: t('common.actionCannotUndoneKeyAll'),
      confirmText: t('common.delete'),
      danger: true,
    }, async () => {
      const res = await api.memcached.remove(connectionId, key)
      if (res.ok && res.data.ok) {
        notify('ok', res.data.message ?? t('common.deleted'))
        setValue(null)
        /* 先把选中切走再广播：否则本组件的广播回调会去重读刚删掉的键 */
        closeTab(key)
        emitMcKeysChanged(connectionId, 'value')
      } else {
        notify('err', res.ok ? (res.data.message ?? t('common.deleteFailed')) : res.error)
      }
    })
  }

  /**
   * 重命名键。
   *
   * Memcached 没有 RENAME 命令，主进程用「读取 → 写入新键 → 删除旧键」组合实现，
   * 目标键已存在时拒绝，不会静默覆盖。重命名后把选中态切到新键。
   */
  async function handleRename(next: string): Promise<void> {
    setRenaming(false)
    if (!value) return
    const target = next.trim()
    if (!target || target === value.key || blocksKeyChange(notify, connectionId, [value.key, target])) return
    const res = await api.memcached.rename(connectionId, value.key, target)
    if (!res.ok) {
      notify('err', res.error)
      return
    }
    if (!res.data.ok) {
      notify('err', res.data.message ?? t('common.renameFailed'))
      return
    }
    notify('ok', res.data.message ?? t('common.renamed'))
    const from = value.key
    /* 书签原地改名，保留位置与激活态；统计快照跟着迁移 */
    state.openKeyTabs = Array.from(new Set(state.openKeyTabs.map((key) => (key === from ? target : key))))
    setTabStats((prev) => {
      const stat = prev[from]
      if (!stat) return prev
      const stats = { ...prev }
      delete stats[from]
      stats[target] = stat
      return stats
    })
    markSelected(target)
    emitMcKeysChanged(connectionId, 'value')
  }

  const tabKeyword = tabQuery.trim().toLowerCase()
  const visibleTabs = tabKeyword
    ? openTabs.filter((key) => key.toLowerCase().includes(tabKeyword))
    : openTabs
  const hoverStat = tabHover ? tabStat(tabHover.key) : null

  /*
   * 底部键书签（方案 05）：固定「详情」+ 左右箭头 + 横向书签 + 更多面板。
   * 与 Redis ValueViewer 同构；Memcached 只有一种值形态，统一用 string 类型色。
   */
  const tabBar = (
    <div
      className="viewer-tabs"
      role="tablist"
      aria-label={t('memcachedValueViewer.openKeys')}
      style={{ ['--vt-tc' as string]: 'var(--badge-string-fg)' }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === null}
        className={`vt-home${activeTab === null ? ' active' : ''}`}
        onClick={showDetailTab}
        {...tipProps(t('memcachedValueViewer.currentConnectionDetails'))}
      >
        <DialogIcon name="home" size={13} />
        <span>{t('common.details')}</span>
      </button>

      <button
        type="button"
        className="vt-arrow"
        disabled={!tabArrows.left}
        onClick={() => scrollTabs(-1)}
        aria-label={t('common.scrollLeft')}
        {...tipProps(t('common.scrollLeft'))}
      >
        ‹
      </button>

      <div
        className="vt-strip"
        ref={tabStripRef}
        onScroll={syncTabArrows}
        onMouseLeave={cancelTabHover}
      >
        {openTabs.length === 0 ? (
          <span className="vt-empty">{t('memcachedValueViewer.noKeyOpenSelectOne')}</span>
        ) : (
          openTabs.map((key) => {
            const isActive = activeTab === key
            return (
              <div
                key={key}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                data-vtab={key}
                className={`vt-tab${isActive ? ' active' : ''}`}
                onMouseEnter={(event) => queueTabHover(key, event.currentTarget)}
                onClick={() => activateTab(key)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    activateTab(key)
                  }
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault()
                    closeTab(key)
                  }
                }}
              >
                <span className="vt-dot" />
                {/* 不加 title / tipProps：书签悬停已有统计卡（含完整键名） */}
                <span className="vt-name">
                  {dirty(key) && <span aria-label={t('safeEdit.unsaved')}>● </span>}{tabLabel(key, t)}
                </span>
                <button
                  type="button"
                  className="vt-x"
                  {...tipProps(t('common.close'))}
                  aria-label={t('memcachedValueViewer.closeKey', { key })}
                  onClick={(event) => {
                    event.stopPropagation()
                    closeTab(key)
                  }}
                >
                  ×
                </button>
              </div>
            )
          })
        )}
      </div>

      <button
        type="button"
        className="vt-arrow"
        disabled={!tabArrows.right}
        onClick={() => scrollTabs(1)}
        aria-label={t('common.scrollRight')}
        {...tipProps(t('common.scrollRight'))}
      >
        ›
      </button>

      <button
        type="button"
        className={`vt-more${tabMenuOpen ? ' on' : ''}`}
        disabled={!openTabs.length}
        onClick={() => {
          cancelTabHover()
          setTabMenuOpen((prev) => !prev)
          setTabQuery('')
        }}
        {...tipProps(t('common.moreActions'))}
      >
        ⋯
      </button>

      {tabMenuOpen && openTabs.length ? (
        <>
          <div
            className="popover-mask"
            onClick={() => {
              setTabMenuOpen(false)
              setTabQuery('')
            }}
          />
          <div className="vt-menu" role="menu">
            <div className="vt-menu-hd">
              <b className="mono">
                {tabKeyword ? `${visibleTabs.length} / ${openTabs.length}` : openTabs.length}
              </b>
              <span>{t('memcachedValueViewer.openKeysCountSuffix')}</span>
              <button
                type="button"
                className="vt-menu-x"
                {...tipProps(t('memcachedValueViewer.close'))}
                aria-label={t('common.close')}
                onClick={() => {
                  setTabMenuOpen(false)
                  setTabQuery('')
                }}
              >
                {/* 内联叉号：DialogIcon 的 close 是「退出」图标，语义不对 */}
                <svg viewBox="0 0 24 24" width={11} height={11} aria-hidden="true">
                  <path
                    d="m6 6 12 12M18 6 6 18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            <label className="vt-menu-search">
              <DialogIcon name="search" size={12} />
              <input
                ref={tabMenuInputRef}
                className="mono"
                value={tabQuery}
                spellCheck={false}
                placeholder={t('memcachedValueViewer.searchOpenKeys')}
                aria-label={t('memcachedValueViewer.searchOpenKeys')}
                onChange={(event) => setTabQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    const first = visibleTabs[0]
                    if (first) activateTab(first)
                  } else if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    const firstItem = document.querySelector<HTMLElement>('.vt-menu .vt-mi')
                    firstItem?.focus()
                  }
                }}
              />
            </label>

            <div className="vt-menu-list">
              {visibleTabs.length ? (
                visibleTabs.map((key) => (
                  <div
                    key={key}
                    role="menuitem"
                    tabIndex={0}
                    className={`vt-mi${activeTab === key ? ' active' : ''}`}
                    onMouseEnter={cancelTabHover}
                    onClick={() => activateTab(key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        activateTab(key)
                      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault()
                        const items = Array.from(
                          document.querySelectorAll<HTMLElement>('.vt-menu .vt-mi'),
                        )
                        const current = items.indexOf(event.currentTarget)
                        const next = items[current + (event.key === 'ArrowDown' ? 1 : -1)]
                        if (next) next.focus()
                        else if (event.key === 'ArrowUp') tabMenuInputRef.current?.focus()
                      }
                    }}
                  >
                    <span className="vt-t type-string">M</span>
                    <span className="vt-mi-k mono" {...tipProps(key)}>
                      {tabLabel(key, t, 20, 10)}
                    </span>
                    <button
                      type="button"
                      className="vt-mi-x"
                      {...tipProps(t('common.close'))}
                      aria-label={t('memcachedValueViewer.closeKey', { key })}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeTab(key)
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))
              ) : (
                <div className="vt-menu-empty">{t('common.noMatchingKeys')}</div>
              )}
            </div>

            <div className="vt-menu-acts">
              <button
                type="button"
                className="vt-act"
                disabled={openTabs.length < 2}
                onClick={() => runTabBulk('others')}
              >
                <DialogIcon name="clone" size={11} />
                <span>{t('memcachedValueViewer.closeOthers')}</span>
              </button>
              <button
                type="button"
                className="vt-act"
                disabled={
                  activeTab === null || openTabs.indexOf(activeTab) >= openTabs.length - 1
                }
                onClick={() => runTabBulk('right')}
              >
                <DialogIcon name="expand" size={11} />
                <span>{t('memcachedValueViewer.closeRight')}</span>
              </button>
              <button type="button" className="vt-act danger" onClick={() => runTabBulk('all')}>
                <DialogIcon name="trash" size={11} />
                <span>{t('memcachedValueViewer.closeAll')}</span>
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )

  /*
   * 书签悬停统计卡：挂到 body，避免被 .value-area 的 overflow 裁掉。
   * Memcached 没有 encoding / 元素个数，展示 TTL、大小、flags。
   */
  const tabHoverCard =
    tabHover && hoverStat
      ? createPortal(
          <div
            className="vt-pop"
            data-side={tabHover.side}
            role="tooltip"
            style={{
              left: `${tabHover.left}px`,
              top: `${tabHover.top}px`,
              ['--vt-caret' as string]: `${tabHover.caret}px`,
            }}
          >
            <div className="vp-k">
              <span className="vt-t type-string">M</span>
              <span className="vp-name mono">{tabHover.key}</span>
              <span className="vp-type">memcached</span>
            </div>

            <div className="vp-row">
              <i>TTL</i>
              <b className={`mono ${hoverStat.ttl !== undefined ? ttlTone(hoverStat.ttl) : ''}`}>
                {hoverStat.ttl !== undefined ? formatTtl(hoverStat.ttl) : '—'}
                {hoverStat.ttl !== undefined && ttlTone(hoverStat.ttl) === 'urgent' ? (
                  <span className="vp-chip">{t('memcachedValueViewer.expiringSoon')}</span>
                ) : null}
              </b>
            </div>

            <div className="vp-row">
              <i>{t('common.size')}</i>
              <b className="mono">{hoverStat.bytes != null ? formatBytes(hoverStat.bytes) : '—'}</b>
            </div>

            <div className="vp-row">
              <i>flags</i>
              <b className="mono">{hoverStat.flags != null ? hoverStat.flags : '—'}</b>
            </div>

            <div className="vp-hint">{t('memcachedValueViewer.clickSwitchCloseScroll')}</div>
          </div>,
          document.body,
        )
      : null

  /** 内容与底栏同处一个 section：详情页也保留书签，与 Redis 的结构一致 */
  function renderSection(content: React.ReactNode): React.ReactElement {
    return (
      <section className="viewer s-value-viewer mc-viewer">
        {content}
        {tabBar}
        {tabHoverCard}
      </section>
    )
  }

  /*
   * 批量任务优先于概览：面板占用值区，直到用户关闭或执行完成。
   * 与 Redis 的 ValueViewer 先判断 bulkTask 的顺序一致。
   */
  if (state.mcBulkTask) return renderSection(<MemcachedBulkOpsPanel />)

  /*
   * 未选中键时显示服务端概览，而不是一个空白占位。
   * 与 Redis 的行为一致（ValueViewer 在未选键时挂 ServerOverview）。
   */
  if (!selectedKey) return renderSection(<MemcachedOverview />)

  if (loading && !value) return renderSection(<McSkeleton />)

  if (error) {
    return renderSection(
      <ReadIssue
        name={selectedKey}
        message={error.message}
        hint={t('memcachedValueViewer.keyListSampledRefreshCheck')}
        busy={reloading}
        onRetry={() => void refreshValue(true)}
      />,
    )
  }

  if (!value) return null

  return renderSection(
    <>
      {/* 值区头部：胶囊类型 | key，与 Redis ValueViewer 同构 */}
      <header className="viewer-head" data-update-edit={saving || undefined}>
        <div className="key-line">
          <span className="type-badge type-bytes">bytes</span>
          <span className="key-name mono ellipsis" {...tipProps(value.key)}>
            {value.key}
          </span>
          <ConnectionEnvBadge
            environment={activeConnection?.environment}
            readOnlyProtected={activeConnection?.readOnlyProtected === true}
            className="viewer-env"
          />

          <span className="spacer" />

          <McValueActions
            onRename={() => setRenaming(true)}
            onCopyKey={copyKeyName}
            onRefresh={() => void refreshValue()}
            onDelete={remove}
            favorited={
              !!value &&
              state.favorites.some(
                (entry) => entry.key === value.key && entry.db === state.activeDb,
              )
            }
            onToggleFavorite={() => {
              if (value) void toggleFavorite(value.key)
            }}
          />
        </div>

        <div className="meta-line">
          <span {...tipProps(value.ttl === undefined ? t('memcachedValueViewer.serverNotSupportMeta') : t('memcachedValueViewer.remainingTtl'))}>
            TTL：<b className="mono">{value.ttl === undefined ? '—' : formatTtl(value.ttl)}</b>
          </span>
          <span className="sep">|</span>
          <span>
            {t('memcachedValueViewer.size')}
            <b className="mono">{formatBytes(value.bytes)}</b>
          </span>
          <span className="sep">|</span>
          <span>
            flags：<b className="mono">{value.flags}</b>
          </span>
        </div>
      </header>

      {!editing ? (
        <div className="value-toolbar">
          <div className="seg-group">
            <ValueFormatMenu
              format={valueFormats.format}
              onSelect={(next) => void valueFormats.select(next)}
            />
            <button
              className={`tool${pretty ? ' on' : ''}`}
              {...tipProps(pretty ? t('memcachedValueViewer.jsonFormattingClickViewRaw') : t('memcachedValueViewer.clickReformatJson'))}
              onClick={() => setPretty((prev) => !prev)}
            >
              <DialogIcon name="info" size={12} className="ti" />
              <span className="tool-label">{t('memcachedValueViewer.prettyPrintJson')}</span>
            </button>
            <button
              aria-pressed={wrap}
              className={`tool${wrap ? ' on' : ''}`}
              {...tipProps(wrap ? t('memcachedValueViewer.wordWrapClickSwitch') : t('memcachedValueViewer.clickRestoreWordWrap'))}
              onClick={() => setWrap((prev) => !prev)}
            >
              <DialogIcon name="text" size={12} className="ti" />
              <span className="tool-label">{t('memcachedValueViewer.wordWrap')}</span>
            </button>
            <button className="tool" disabled={reloading} {...tipProps(t('valueViewer.reloadKey'))} onClick={() => void refreshValue()}>
              <DialogIcon name="refresh" size={12} className="ti" />
              <span className="tool-label">{t('common.refresh')}</span>
            </button>
            <button
              type="button"
              className={`tool string-more-btn${stringMenu ? ' on' : ''}`}
              aria-label={t('common.more')}
              aria-haspopup="menu"
              aria-expanded={stringMenu !== null}
              {...tipProps(t('common.more'))}
              onClick={toggleStringMenu}
            >
              <DialogIcon name="more" size={12} className="ti" />
              <span className="tool-label">{t('common.more')}</span>
            </button>
          </div>
          <span className="spacer" />
          <FilterBox value={filter} onChange={setFilter} placeholder={t('memcachedValueViewer.searchValueContent')} className="string-filter" />
        </div>
      ) : null}

      <div className="value-area">
        {/* 树形格式时外层 padding 归零（与 Redis 侧同一规则），其他形态不变 */}
        <div className={`value-body${valueFormats.format === 'tree' ? ' value-body-tree' : ''}`}>
          {editing ? (
            <div className="text-edit-area">
              <div className="edit-actions">
                <span className="edit-hint">
                  {t('memcachedValueViewer.editingEscCancelCtrlEnter')}
                  {value.ttl === undefined ? ` · ${t('memcachedValueViewer.saveWithoutOriginalTtl')}` : ''}
                </span>
                <span className="spacer" />
                <button className="tool" disabled={saving} onClick={requestCancel}>
                  <DialogIcon name="cancel" size={12} className="ti" />
                  {t('common.cancel')}
                </button>
                <button className="tool primary" disabled={saving} onClick={() => void saveEdit()}>
                  <DialogIcon name="save" size={12} className="ti" />
                  {saving ? t('common.saving') : t('common.save')}
                </button>
              </div>
              <textarea
                ref={editRef}
                readOnly={saving}
                value={draft}
                onChange={(event) => {
                  const text = event.target.value
                  setDraft(text)
                  if (baseline.current) writeDraft(draftTarget, { ...baseline.current, text })
                }}
                className="text-edit mono"
                wrap={wrap ? 'soft' : 'off'}
                spellCheck={false}
                onKeyDown={(event) => {
                  if (saving) return
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    void requestCancel()
                  } else if (event.key === 'Enter' && event.ctrlKey) {
                    event.preventDefault()
                    void saveEdit()
                  }
                }}
              />
            </div>
          ) : !keyword && valueFormats.format ? (
            <ValueFormatView formats={valueFormats} keyName={value.key} />
          ) : keyword ? (
            filteredLines.length ? (
              <VirtualStringLines
                lines={filteredLines}
                filterKey={keyword}
                wrap={wrap}
                renderLine={(line) => highlightSegments(line.text)}
              />
            ) : (
              <p className="lines-empty">
                {t('memcachedValueViewer.noMatchingLinesClearSearch')}
                <button type="button" className="scope-hint-btn" onClick={() => setFilter('')}>{t('common.clear')}</button>
              </p>
            )
          ) : (
            <VirtualStringLines lines={lines} wrap={wrap} onDoubleClick={enterEditExplicit} />
          )}

          {/* 搜索态下不显示提示行：与 Redis 一致，且此时双击不会进入编辑 */}
          {!editing && !keyword ? (
            <p className="row-tip text-row-tip">
              <span className="tip-text">
                {valueFormats.format == null && detectionText
                  ? detectionText
                  : t('memcachedValueViewer.doubleClickTextEditUse')}
              </span>
              <span
                className="readonly-tag"
                {...tipProps(t('memcachedValueViewer.valueAreaReadOnlyModify'))}
              >
                {t('valueViewer.readOnly')}
              </span>
            </p>
          ) : null}
        </div>

        {/* 刷新当前键：值区居中 loading，不改变内部布局 */}
        {reloading ? (
          <div className="value-refreshing">
            <span className="spinner" />
            <span className="refresh-text">{t('memcachedValueViewer.refreshing')}</span>
          </div>
        ) : null}
      </div>

      {stringMenu ? (
        <RowMenuMask onClose={() => setStringMenu(null)}>
          <div
            className="row-menu s-value-viewer string-more-menu"
            role="menu"
            aria-label={t('common.more')}
            style={{ top: `${stringMenu.top}px`, left: `${stringMenu.left}px` }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rm-head">{t('common.moreActions')}</div>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              disabled={valueFormats.format != null}
              {...tipProps(
                valueFormats.format
                  ? t('valueFormats.editDisabled')
                  : t('memcachedValueViewer.enterEditMode'),
              )}
              onClick={() => {
                setStringMenu(null)
                enterEditExplicit()
              }}
            >
              <DialogIcon name="edit" size={13} className="rm-icon" />
              <span>{t('common.edit')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              aria-label={t('memcachedValueViewer.copyAllContent')}
              onClick={() => {
                setStringMenu(null)
                void copyValue()
              }}
            >
              <DialogIcon name="copy" size={13} className="rm-icon" />
              <span>{t('common.copy')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              onClick={() => {
                setStringMenu(null)
                setReaderSnapshot({ text: raw })
              }}
            >
              <DialogIcon name="eye" size={13} className="rm-icon" />
              <span>{t('valueViewer.reader')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="rm-item"
              aria-label={t('memcachedValueViewer.exportLocalFile')}
              onClick={() => {
                setStringMenu(null)
                void exportValue()
              }}
            >
              <DialogIcon name="export" size={13} className="rm-icon" />
              <span>{t('valueViewer.export')}</span>
            </button>
          </div>
        </RowMenuMask>
      ) : null}

      {readerSnapshot ? (
        <TextReaderDialog {...readerSnapshot} onClose={() => setReaderSnapshot(null)} />
      ) : null}

      {renaming ? (
        <PromptDialog
          title={t('common.renameKey')}
          label={t('common.newKeyName')}
          initialValue={value.key}
          placeholder={t('common.enterNewKeyName')}
          hint={t('memcachedValueViewer.memcachedNoRenameCommand')}
          confirmText={t('common.rename')}
          onConfirm={(next) => void handleRename(next)}
          onCancel={() => setRenaming(false)}
        />
      ) : null}
    </>,
  )
}

/** 骨架屏：读取中保留头部外壳与工具栏尺寸，避免内容出现时整块跳变 */
function McSkeleton() {
  return (
    <>
      <header className="viewer-head">
        <div className="key-line">
          <span className="sk sk-badge" />
          <span className="sk sk-title" />
        </div>
        <div className="meta-line">
          <span className="sk sk-meta" />
        </div>
      </header>

      <div className="value-toolbar">
        <span className="sk sk-tool" />
        <span className="sk sk-tool" />
        <span className="sk sk-tool" />
      </div>

      <div className="value-body">
        <div className="sk-table">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <span key={n} className="sk sk-row" style={{ animationDelay: `${n * 70}ms` }} />
          ))}
        </div>
      </div>
    </>
  )
}

/** 值区右上角「值操作」菜单：重命名 / 复制键名 / 刷新 / 删除键，与 Redis 的 ValueActions 同构 */
function McValueActions({
  onRename,
  onCopyKey,
  onRefresh,
  onDelete,
  favorited,
  onToggleFavorite,
}: {
  onRename: () => void
  onCopyKey: () => Promise<void>
  onRefresh: () => void
  onDelete: () => Promise<void>
  favorited: boolean
  onToggleFavorite: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  function toggleOpen(event: React.MouseEvent): void {
    event.stopPropagation()
    if (open) {
      setOpen(false)
      return
    }
    const rect = anchorRef.current?.getBoundingClientRect()
    if (rect) {
      /* 与 ValueActions 同一套「先渲染、下一帧按实际高度落位」逻辑 */
      setPosition({
        top: rect.bottom + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
      })
      setOpen(true)
      requestAnimationFrame(() => place(rect))
    } else {
      setOpen(true)
    }
  }

  function place(rect: DOMRect): void {
    const el = menuRef.current
    if (!el) return
    const height = el.offsetHeight
    let top = rect.bottom + 4
    if (top + height > window.innerHeight - 8) top = rect.top - height - 4
    setPosition({
      top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
    })
  }

  async function run(action: () => Promise<void> | void): Promise<void> {
    setOpen(false)
    await action()
  }

  return (
    <div ref={anchorRef} className="value-actions s-value-actions">
      <button className="more-btn" {...tipProps(t('memcachedValueViewer.valueActions'))} onClick={toggleOpen}>
        <DialogIcon name="more" size={15} />
      </button>

      {open
        ? createPortal(
            <>
              <div className="popover-mask" onClick={() => setOpen(false)} />
              <div
                ref={menuRef}
                className="menu"
                style={{ top: `${position.top}px`, left: `${position.left}px`, width: `${MENU_WIDTH}px` }}
              >
                <button className="menu-item" onClick={() => void run(onRename)}>
                  <DialogIcon name="refresh" size={13} className="mi-icon" />
                  <span>{t('memcachedValueViewer.renameKey')}</span>
                </button>

                <button className="menu-item" onClick={() => void run(onToggleFavorite)}>
                  <DialogIcon name="star" size={13} className="mi-icon" />
                  <span>{favorited ? t('favorites.remove') : t('favorites.add')}</span>
                </button>

                <div className="menu-sep" />

                <button className="menu-item" onClick={() => void run(onCopyKey)}>
                  <DialogIcon name="copy" size={13} className="mi-icon" />
                  <span>{t('common.copyKeyName')}</span>
                </button>

                <button className="menu-item" onClick={() => void run(onRefresh)}>
                  <DialogIcon name="refresh" size={13} className="mi-icon" />
                  <span>{t('common.refresh')}</span>
                </button>

                <div className="menu-sep" />

                <button className="menu-item danger" onClick={() => void run(onDelete)}>
                  <DialogIcon name="cancel" size={13} className="mi-icon" />
                  <span>{t('common.deleteKey')}</span>
                </button>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  )
}

export default MemcachedValueViewer
