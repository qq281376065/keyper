import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { api, isElectron } from '@/api'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n, type MsgKey } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import {
  WS_CONNECT_TIMEOUT_MS,
  WS_DEFAULT_URL,
  WS_HEARTBEAT_MS,
  WS_MAX_HISTORY,
  WS_MAX_MESSAGES,
  WS_MAX_RECONNECT,
  WS_TEMPLATES,
  byteSize,
  demoWelcomeMessage,
  fmtBytes,
  formatLogs,
  isJsonStr,
  jsonTokens,
  makeDemoReply,
  nextDemoMessage,
  shortTime,
  splitSearchHits,
  timeLabel,
  tryParseJson,
  uptimeLabel,
  type WsDirection,
  type WsHistoryItem,
  type WsMessage,
  type WsTemplate,
} from './dev/ws'

type WsStatus = 'idle' | 'connecting' | 'open' | 'error'
type WsSendTab = 'msgs' | 'hist'

function draftJsonWarning(value: string): boolean {
  const text = value.trim()
  if (!text || (text[0] !== '{' && text[0] !== '[')) return false
  return !isJsonStr(text)
}

export function WebSocketTool() {
  const { t } = useI18n()

  /* ---- 连接状态（同时维护 ref，供 socket 回调 / 定时器读取最新值） ---- */
  const [status, setStatusState] = useState<WsStatus>('idle')
  const statusRef = useRef<WsStatus>('idle')
  const [connectedAt, setConnectedAt] = useState(0)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [reconnectWait, setReconnectWait] = useState(false)
  const reconnectAttemptsRef = useRef(0)

  /* ---- 配置 ---- */
  const [url, setUrlState] = useState(WS_DEFAULT_URL)
  const urlRef = useRef(WS_DEFAULT_URL)
  const [demo, setDemoState] = useState(false)
  const demoRef = useRef(false)
  const [autoReconnect, setAutoReconnectState] = useState(false)
  const autoReconnectRef = useRef(false)
  const [heartbeat, setHeartbeatState] = useState(false)
  const heartbeatRef = useRef(false)
  const [showTs, setShowTs] = useState(true)

  /* ---- 消息 / 历史 / 暂停缓存 ---- */
  const [messages, setMessages] = useState<WsMessage[]>([])
  const [history, setHistory] = useState<WsHistoryItem[]>([])
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set())
  const [paused, setPausedState] = useState(false)
  const pausedRef = useRef(false)
  const [buffer, setBuffer] = useState<WsMessage[]>([])
  const [hbCount, setHbCount] = useState(0)
  const nextIdRef = useRef(1)

  /* ---- 交互状态 ---- */
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [tplOpen, setTplOpen] = useState(false)
  const [sendTab, setSendTab] = useState<WsSendTab>('msgs')

  /* ---- 元素引用 ---- */
  const rootRef = useRef<HTMLDivElement | null>(null)
  const urlInputRef = useRef<HTMLInputElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const tplWrapRef = useRef<HTMLDivElement | null>(null)
  const sentListRef = useRef<HTMLUListElement | null>(null)
  const recvListRef = useRef<HTMLUListElement | null>(null)
  const sentStickyRef = useRef(true)
  const recvStickyRef = useRef(true)

  /* ---- 运行时对象（不触发渲染） ---- */
  const wsRef = useRef<WebSocket | null>(null)
  const timersRef = useRef<Set<number>>(new Set())
  const connTimerRef = useRef<number | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const heartbeatTimerRef = useRef<number | null>(null)
  const demoStartTimerRef = useRef<number | null>(null)
  const demoStreamTimerRef = useRef<number | null>(null)

  function applyStatus(next: WsStatus) {
    statusRef.current = next
    setStatusState(next)
  }
  function applyPaused(next: boolean) {
    pausedRef.current = next
    setPausedState(next)
  }
  function applyDemo(next: boolean) {
    demoRef.current = next
    setDemoState(next)
  }
  function applyAutoReconnect(next: boolean) {
    autoReconnectRef.current = next
    setAutoReconnectState(next)
  }
  function applyHeartbeat(next: boolean) {
    heartbeatRef.current = next
    setHeartbeatState(next)
  }

  function later(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id)
      fn()
    }, ms)
    timersRef.current.add(id)
    return id
  }
  function cancelTimer(id: number | null) {
    if (id == null) return
    window.clearTimeout(id)
    window.clearInterval(id)
    timersRef.current.delete(id)
  }
  function clearAllTimers() {
    timersRef.current.forEach((id) => {
      window.clearTimeout(id)
      window.clearInterval(id)
    })
    timersRef.current.clear()
    connTimerRef.current = null
    reconnectTimerRef.current = null
    heartbeatTimerRef.current = null
    demoStartTimerRef.current = null
    demoStreamTimerRef.current = null
  }
  function closeCurrentSocket() {
    const ws = wsRef.current
    wsRef.current = null
    if (!ws) return
    try {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'client close')
      }
    } catch {
      /* socket 已失效时忽略关闭异常 */
    }
  }

  function appendMessage(dir: WsDirection, text: string, tone?: 'err') {
    const raw = String(text)
    const msg: WsMessage = {
      id: nextIdRef.current++,
      dir,
      text: raw,
      time: Date.now(),
      bytes: byteSize(raw),
      ...(tone ? { tone } : {}),
    }
    if (dir === 'recv' && pausedRef.current) {
      setBuffer((prev) => [...prev, msg])
      return
    }
    setMessages((prev) => {
      const next = [...prev, msg]
      return next.length > WS_MAX_MESSAGES ? next.slice(next.length - WS_MAX_MESSAGES) : next
    })
  }

  function pushHistory(payload: string, time: number) {
    setHistory((prev) => [{ payload, time }, ...prev].slice(0, WS_MAX_HISTORY))
  }

  function stopHeartbeat() {
    if (heartbeatTimerRef.current != null) {
      cancelTimer(heartbeatTimerRef.current)
      heartbeatTimerRef.current = null
    }
  }

  function sendHeartbeat() {
    if (statusRef.current !== 'open') return
    const payload = JSON.stringify({ type: 'ping', ts: Date.now() })
    let sent = false
    if (demoRef.current) {
      sent = true
    } else {
      const ws = wsRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(payload)
          sent = true
        } catch {
          /* 连接刚关闭时静默忽略，由 onclose 处理状态 */
        }
      }
    }
    if (sent) setHbCount((count) => count + 1)
  }

  function startHeartbeat() {
    stopHeartbeat()
    if (!heartbeatRef.current) return
    sendHeartbeat()
    const id = window.setInterval(sendHeartbeat, WS_HEARTBEAT_MS)
    heartbeatTimerRef.current = id
    timersRef.current.add(id)
  }

  function startDemoStream() {
    if (demoStreamTimerRef.current != null) return
    const tick = () => {
      demoStreamTimerRef.current = null
      if (statusRef.current !== 'open' || !demoRef.current) return
      appendMessage('recv', nextDemoMessage())
      demoStreamTimerRef.current = later(tick, 2800 + Math.random() * 1800)
    }
    demoStreamTimerRef.current = later(tick, 2800 + Math.random() * 1800)
  }

  function startDemo(target: string) {
    clearAllTimers()
    closeCurrentSocket()
    applyStatus('connecting')
    appendMessage('event', t('toolbox.wsMsgDemoConnecting', { url: target }))
    demoStartTimerRef.current = later(() => {
      demoStartTimerRef.current = null
      if (statusRef.current !== 'connecting' || !demoRef.current) return
      applyStatus('open')
      const started = Date.now()
      setConnectedAt(started)
      setNowTick(started)
      appendMessage('event', t('toolbox.wsMsgDemoConnected', { url: target }))
      startHeartbeat()
      startDemoStream()
      later(() => {
        if (statusRef.current === 'open' && demoRef.current) {
          appendMessage('recv', demoWelcomeMessage())
        }
      }, 450)
      globalActions.notify('ok', t('toolbox.wsToastConnected'))
    }, 600)
  }

  function scheduleReconnect() {
    if (!autoReconnectRef.current || reconnectAttemptsRef.current >= WS_MAX_RECONNECT) {
      setReconnectWait(false)
      return
    }
    reconnectAttemptsRef.current += 1
    const attempt = reconnectAttemptsRef.current
    const wait = Math.min(1000 * Math.pow(2, attempt - 1), 15_000)
    setReconnectWait(true)
    appendMessage('event', t('toolbox.wsMsgReconnect', { s: wait / 1000, n: attempt }))
    reconnectTimerRef.current = later(() => {
      reconnectTimerRef.current = null
      setReconnectWait(false)
      connect(true)
    }, wait)
  }

  function connect(fromReconnect = false) {
    if (statusRef.current === 'connecting' || statusRef.current === 'open') return
    const target = urlRef.current.trim()
    if (!target) {
      globalActions.notify('err', t('toolbox.wsConnEmpty'))
      urlInputRef.current?.focus()
      return
    }
    if (!fromReconnect) {
      reconnectAttemptsRef.current = 0
      cancelTimer(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
    setReconnectWait(false)
    clearAllTimers()
    closeCurrentSocket()

    if (demoRef.current) {
      startDemo(target)
      return
    }

    applyStatus('connecting')
    appendMessage('event', t('toolbox.wsMsgConnecting', { url: target }))

    let settled = false
    let ws: WebSocket
    try {
      ws = new WebSocket(target)
    } catch (err) {
      applyStatus('error')
      appendMessage(
        'event',
        t('toolbox.wsMsgInvalid', { msg: err instanceof Error ? err.message : String(err) }),
        'err',
      )
      globalActions.notify('err', t('toolbox.wsStError'))
      return
    }
    wsRef.current = ws

    connTimerRef.current = later(() => {
      connTimerRef.current = null
      if (settled) return
      settled = true
      try {
        ws.onopen = null
        ws.onmessage = null
        ws.onerror = null
        ws.onclose = null
        ws.close()
      } catch {
        /* ignore */
      }
      if (wsRef.current === ws) wsRef.current = null
      applyStatus('error')
      setConnectedAt(0)
      appendMessage('event', t('toolbox.wsMsgTimeout'), 'err')
      globalActions.notify('err', t('toolbox.wsStError'))
    }, WS_CONNECT_TIMEOUT_MS)

    ws.onopen = () => {
      if (settled || wsRef.current !== ws) return
      settled = true
      cancelTimer(connTimerRef.current)
      connTimerRef.current = null
      applyStatus('open')
      const started = Date.now()
      setConnectedAt(started)
      setNowTick(started)
      appendMessage('event', t('toolbox.wsMsgConnected', { url: target }))
      reconnectAttemptsRef.current = 0
      startHeartbeat()
      globalActions.notify('ok', t('toolbox.wsToastConnected'))
    }

    ws.onmessage = (event: MessageEvent) => {
      if (wsRef.current !== ws) return
      const data = typeof event.data === 'string' ? event.data : '[Blob / ArrayBuffer]'
      appendMessage('recv', data)
    }

    ws.onerror = () => {
      if (settled) return
      settled = true
      cancelTimer(connTimerRef.current)
      connTimerRef.current = null
      try {
        ws.onopen = null
        ws.onmessage = null
        ws.onerror = null
        ws.onclose = null
        ws.close()
      } catch {
        /* ignore */
      }
      if (wsRef.current === ws) wsRef.current = null
      stopHeartbeat()
      applyStatus('error')
      setConnectedAt(0)
      appendMessage('event', t('toolbox.wsMsgFail'), 'err')
      globalActions.notify('err', t('toolbox.wsStError'))
    }

    ws.onclose = (event: CloseEvent) => {
      if (wsRef.current !== ws) return
      wsRef.current = null
      stopHeartbeat()
      setConnectedAt(0)
      setHbCount(0)
      applyStatus('idle')
      appendMessage('event', t('toolbox.wsMsgClosed', { code: event.code }))
      scheduleReconnect()
    }
  }

  function disconnect(manual = true, silent = false) {
    const prev = statusRef.current
    const hadWs = wsRef.current !== null
    const hadTimer = timersRef.current.size > 0
    if (prev === 'idle' && !hadWs && !hadTimer) return
    const wasDemo = demoRef.current
    clearAllTimers()
    closeCurrentSocket()
    setReconnectWait(false)
    applyStatus('idle')
    setConnectedAt(0)
    setHbCount(0)
    reconnectAttemptsRef.current = 0
    if (manual && !silent) {
      appendMessage('event', t(wasDemo ? 'toolbox.wsMsgDemoClosed' : 'toolbox.wsMsgManual'))
      globalActions.notify('ok', t('toolbox.wsToastDisconnected'))
    }
  }

  function togglePause() {
    if (pausedRef.current) {
      applyPaused(false)
      if (buffer.length) {
        const queued = buffer
        setMessages((prev) => {
          const next = [...prev, ...queued]
          return next.length > WS_MAX_MESSAGES ? next.slice(next.length - WS_MAX_MESSAGES) : next
        })
        setBuffer([])
        globalActions.notify('ok', t('toolbox.wsResumedN', { n: queued.length }))
      } else {
        globalActions.notify('ok', t('toolbox.wsResumed'))
      }
    } else {
      applyPaused(true)
      globalActions.notify('ok', t('toolbox.wsPaused'))
    }
  }

  function toggleDemo() {
    const next = !demoRef.current
    applyDemo(next)
    if (statusRef.current !== 'idle' || wsRef.current || timersRef.current.size > 0) {
      disconnect(true, true)
      globalActions.notify('ok', t('toolbox.wsModeSwitched'))
    } else {
      globalActions.notify('ok', t(next ? 'toolbox.wsDemoOn' : 'toolbox.wsDemoOff'))
    }
  }

  function toggleAutoReconnect() {
    const next = !autoReconnectRef.current
    applyAutoReconnect(next)
    if (!next && reconnectTimerRef.current != null) {
      cancelTimer(reconnectTimerRef.current)
      reconnectTimerRef.current = null
      reconnectAttemptsRef.current = 0
      setReconnectWait(false)
      appendMessage('event', t('toolbox.wsReconnectCancelled'))
      globalActions.notify('ok', t('toolbox.wsReconnectCancelled'))
    }
  }

  function toggleHeartbeat() {
    const next = !heartbeatRef.current
    applyHeartbeat(next)
    if (next && statusRef.current === 'open') startHeartbeat()
    else stopHeartbeat()
  }

  /* ---- 派生数据 ---- */
  const searchQ = search.trim()
  const query = searchQ.toLowerCase()
  const matches = (m: WsMessage) => !query || m.text.toLowerCase().includes(query)

  const sentList = useMemo(
    () => messages.filter((m) => m.dir === 'send').slice().sort((a, b) => a.time - b.time),
    [messages],
  )
  const recvList = useMemo(
    () =>
      messages
        .filter((m) => m.dir === 'recv' || m.dir === 'event')
        .slice()
        .sort((a, b) => a.time - b.time),
    [messages],
  )
  const recvMsgs = useMemo(() => messages.filter((m) => m.dir === 'recv'), [messages])
  const filteredSent = sentList.filter(matches)
  const filteredRecv = recvList.filter(matches)
  const searchCount = query ? messages.filter((m) => m.dir !== 'event' && matches(m)).length : 0

  const sentCount = sentList.length
  const recvCount = recvMsgs.length
  const totalCount = sentCount + recvCount
  const uptimeMs = status === 'open' ? Math.max(0, nowTick - connectedAt) : 0
  const totalBytes = messages.reduce((sum, m) => sum + (m.dir === 'event' ? 0 : m.bytes), 0)
  const rate = status === 'open' && uptimeMs > 0
    ? ((totalCount / (Math.max(1, uptimeMs / 1000) / 60))).toFixed(1)
    : '0.0'

  const statItems: Array<{ key: string; label: MsgKey; value: string }> = [
    { key: 'uptime', label: 'toolbox.wsStatUptime', value: uptimeLabel(uptimeMs) },
    { key: 'total', label: 'toolbox.wsStatTotal', value: String(totalCount) },
    { key: 'send', label: 'toolbox.wsStatSend', value: String(sentCount) },
    { key: 'recv', label: 'toolbox.wsStatRecv', value: String(recvCount) },
    { key: 'hb', label: 'toolbox.wsStatHb', value: String(hbCount) },
    { key: 'bytes', label: 'toolbox.wsStatBytes', value: fmtBytes(totalBytes) },
    { key: 'rate', label: 'toolbox.wsStatRate', value: t('toolbox.wsRatePerMin', { v: rate }) },
  ]

  const statusLabel =
    status === 'open'
      ? t(demo ? 'toolbox.wsStDemo' : 'toolbox.wsStOpen')
      : status === 'connecting'
        ? t('toolbox.wsStConnecting')
        : status === 'error'
          ? t('toolbox.wsStError')
          : t('toolbox.wsStIdle')
  const statusTone =
    status === 'open' ? ' is-on' : status === 'connecting' ? ' is-connecting' : status === 'error' ? ' is-err' : ''
  const canConnect = status === 'idle' || status === 'error'
  const canDisconnect = status === 'connecting' || status === 'open' || reconnectWait

  const draftBytes = fmtBytes(byteSize(draft))
  const showJsonWarn = draftJsonWarning(draft)

  /* ---- 副作用：时钟 / 搜索弹层外部点击 / 自动滚动 / 卸载清理 ---- */
  useEffect(() => {
    if (status !== 'open') return
    setNowTick(Date.now())
    const id = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [status])

  useEffect(() => {
    if (!tplOpen) return
    const onDown = (event: MouseEvent) => {
      if (tplWrapRef.current && !tplWrapRef.current.contains(event.target as Node)) setTplOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [tplOpen])

  useEffect(() => {
    if (sendTab !== 'msgs') return
    const el = sentListRef.current
    if (el && sentStickyRef.current) el.scrollTop = el.scrollHeight
  }, [messages, sendTab])

  useEffect(() => {
    const el = recvListRef.current
    if (el && recvStickyRef.current) el.scrollTop = el.scrollHeight
  }, [messages, buffer.length, paused])

  useEffect(() => {
    return () => {
      const ws = wsRef.current
      wsRef.current = null
      if (ws) {
        try {
          ws.onopen = null
          ws.onmessage = null
          ws.onerror = null
          ws.onclose = null
          ws.close()
        } catch {
          /* ignore */
        }
      }
      timersRef.current.forEach((id) => {
        window.clearTimeout(id)
        window.clearInterval(id)
      })
      timersRef.current.clear()
    }
  }, [])

  /* ---- 文本 / JSON 渲染 ---- */
  function renderHighlighted(text: string, q: string): ReactNode {
    return splitSearchHits(text, q).map((part, index) =>
      part.hit ? (
        <mark key={index} className="tk-ws-hit">
          {part.text}
        </mark>
      ) : (
        <span key={index}>{part.text}</span>
      ),
    )
  }

  function renderJson(text: string): ReactNode {
    return jsonTokens(text).map((token, index) =>
      token.cls === '' ? (
        <span key={index}>{token.text}</span>
      ) : (
        <span key={index} className={`tk-ws-tok is-${token.cls}`}>
          {token.text}
        </span>
      ),
    )
  }

  function previewContent(m: WsMessage): ReactNode {
    const raw = m.text.length > 240 ? `${m.text.slice(0, 240)}…` : m.text
    if (searchQ) return renderHighlighted(raw, searchQ)
    if (m.dir !== 'event' && isJsonStr(m.text)) return renderJson(raw)
    return raw
  }

  function detailContent(m: WsMessage): ReactNode {
    if (!isJsonStr(m.text)) return renderHighlighted(m.text, searchQ)
    const parsed = tryParseJson(m.text)
    if (parsed !== undefined) {
      const pretty = JSON.stringify(parsed, null, 2) ?? m.text
      return renderJson(pretty)
    }
    return renderHighlighted(m.text, searchQ)
  }

  /* ---- 操作 ---- */
  async function copyWithToast(text: string, okMessage: string) {
    if (!text) return
    const ok = await copyText(text)
    globalActions.notify(ok ? 'ok' : 'err', ok ? okMessage : t('toolbox.wsCopyFail'))
  }

  function focusCompose() {
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  function fillDraft(text: string) {
    setDraft(text)
    if (sendTab === 'hist') setSendTab('msgs')
    setTplOpen(false)
    focusCompose()
    globalActions.notify('ok', t('toolbox.wsFilled'))
  }

  function applyTemplate(tpl: WsTemplate) {
    setDraft(tpl.payload())
    setTplOpen(false)
    focusCompose()
    globalActions.notify('ok', t('toolbox.wsFillTpl', { name: t(tpl.label) }))
  }

  function sendText(payload?: string, fromCompose = true): boolean {
    const text = String(payload ?? draft).trim()
    if (!text) {
      globalActions.notify('err', t('toolbox.wsSendEmpty'))
      if (fromCompose) textareaRef.current?.focus()
      return false
    }
    if (statusRef.current !== 'open') {
      globalActions.notify('err', t('toolbox.wsNotOpen'))
      return false
    }
    if (!demoRef.current) {
      const ws = wsRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        globalActions.notify('err', t('toolbox.wsClosedSend'))
        return false
      }
      try {
        ws.send(text)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        appendMessage('event', t('toolbox.wsMsgSendFail', { msg }), 'err')
        globalActions.notify('err', t('toolbox.wsMsgSendFail', { msg }))
        return false
      }
    }
    const time = Date.now()
    sentStickyRef.current = true
    appendMessage('send', text)
    pushHistory(text, time)
    if (fromCompose) {
      setDraft('')
      setTplOpen(false)
      focusCompose()
    }
    if (demoRef.current) {
      later(() => {
        if (statusRef.current === 'open' && demoRef.current) {
          appendMessage('recv', makeDemoReply(text))
        }
      }, 480 + Math.random() * 320)
    }
    return true
  }

  function resendLast() {
    const last = sentList[sentList.length - 1]
    if (!last) {
      globalActions.notify('err', t('toolbox.wsNoSend'))
      return
    }
    if (sendText(last.text, false)) globalActions.notify('ok', t('toolbox.wsResendOk'))
  }

  function resendOne(text: string) {
    if (sendText(text, false)) globalActions.notify('ok', t('toolbox.wsResendOk'))
  }

  function copyAllSent() {
    if (!sentList.length) {
      globalActions.notify('err', t('toolbox.wsNoSendCopy'))
      return
    }
    void copyWithToast(
      sentList.map((m) => m.text).join('\n'),
      t('toolbox.wsCopiedN', { n: sentList.length }),
    )
  }

  function clearSend() {
    if (!sentList.length) {
      globalActions.notify('err', t('toolbox.wsSendEmptyList'))
      return
    }
    setMessages((prev) => prev.filter((m) => m.dir !== 'send'))
    globalActions.notify('ok', t('toolbox.wsClearedSend'))
  }

  function copyAllHistory() {
    if (!history.length) {
      globalActions.notify('err', t('toolbox.wsNoHistCopy'))
      return
    }
    void copyWithToast(
      history.map((item) => item.payload).join('\n'),
      t('toolbox.wsCopiedN', { n: history.length }),
    )
  }

  function clearHistory() {
    if (!history.length) {
      globalActions.notify('err', t('toolbox.wsHistEmpty'))
      return
    }
    setHistory([])
    globalActions.notify('ok', t('toolbox.wsClearedHist'))
  }

  function copyHistoryItem(index: number) {
    const item = history[index]
    if (item) void copyWithToast(item.payload, t('toolbox.wsCopied'))
  }

  function removeHistoryItem(index: number) {
    if (!history[index]) return
    setHistory((prev) => prev.filter((_, i) => i !== index))
    globalActions.notify('ok', t('toolbox.wsDelHist'))
  }

  function toggleMessage(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function removeMessage(id: number) {
    setMessages((prev) => prev.filter((m) => m.id !== id))
    setExpandedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    globalActions.notify('ok', t('toolbox.wsDelMsg'))
  }

  function copyLastRecv() {
    const last = recvMsgs[recvMsgs.length - 1]
    if (!last) {
      globalActions.notify('err', t('toolbox.wsNoRecv'))
      return
    }
    void copyWithToast(last.text, t('toolbox.wsCopiedLast'))
  }

  function clearRecv() {
    if (!recvMsgs.length && !buffer.length) {
      globalActions.notify('err', t('toolbox.wsRecvEmptyList'))
      return
    }
    setMessages((prev) => prev.filter((m) => m.dir !== 'recv'))
    setBuffer([])
    globalActions.notify('ok', t('toolbox.wsClearedRecv'))
  }

  async function saveLogs(mode: 'all' | 'recv') {
    const target =
      mode === 'recv'
        ? recvMsgs.slice().sort((a, b) => a.time - b.time)
        : messages
            .filter((m) => m.dir !== 'event')
            .slice()
            .sort((a, b) => a.time - b.time)
    if (!target.length) {
      globalActions.notify('err', t(mode === 'recv' ? 'toolbox.wsNoExport' : 'toolbox.wsNoExportAll'))
      return
    }
    const name = `ws-${mode === 'recv' ? 'recv' : 'all'}-${Date.now()}.txt`
    try {
      const res = await api.file.saveText({
        suggestedName: name,
        content: formatLogs(target),
        filters: [
          { name: 'TXT', extensions: ['txt'] },
          { name: t('ipc.allFiles'), extensions: ['*'] },
        ],
      })
      if (!res.ok) {
        globalActions.notify('err', res.error || t('toolbox.wsExportFail'))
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
        globalActions.notify('ok', t('toolbox.wsExported', { n: target.length }))
      }
    } catch {
      globalActions.notify('err', t('toolbox.wsExportFail'))
    }
  }

  function handleComposeKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      sendText()
    }
  }

  /* ---- 单条消息 ---- */
  function renderMessageItem(m: WsMessage) {
    if (m.dir === 'event') {
      return (
        <li key={m.id} className={`tk-ws-msg is-event${m.tone === 'err' ? ' is-err' : ''}`}>
          <div className="tk-ws-msgrow is-static">
            <span className="tk-ws-dir is-event">SYS</span>
            {showTs && <span className="tk-ws-time">{timeLabel(m.time)}</span>}
            <span className="tk-ws-msgtext is-event">{previewContent(m)}</span>
          </div>
        </li>
      )
    }
    const open = expandedIds.has(m.id)
    const json = isJsonStr(m.text)
    const toggleLabel = open ? t('toolbox.wsOpCollapse') : t('toolbox.wsOpExpand')
    return (
      <li key={m.id} className={`tk-ws-msg is-${m.dir}${open ? ' is-open' : ''}`}>
        <div className="tk-ws-msgrow">
          <button
            type="button"
            className="tk-ws-msgmain"
            aria-expanded={open}
            onClick={() => toggleMessage(m.id)}
          >
            <span className={`tk-ws-dir is-${m.dir}`}>{m.dir === 'send' ? 'SEND' : 'RECV'}</span>
            {showTs && <span className="tk-ws-time">{timeLabel(m.time)}</span>}
            <span className="tk-ws-msgtext">{previewContent(m)}</span>
            {json && <span className="tk-ws-jsonpill">JSON</span>}
            <span className="tk-ws-bytes">{fmtBytes(m.bytes)}</span>
          </button>
          <span className="tk-ws-msgops">
            <button
              type="button"
              className="tk-ws-msgop"
              aria-label={t('toolbox.wsOpCopy')}
              {...tipProps(t('toolbox.wsOpCopy'))}
              onClick={() => void copyWithToast(m.text, t('toolbox.wsCopied'))}
            >
              <DialogIcon name="copy" size={13} />
            </button>
            {m.dir === 'send' ? (
              <button
                type="button"
                className="tk-ws-msgop"
                aria-label={t('toolbox.wsOpResend')}
                {...tipProps(t('toolbox.wsOpResend'))}
                onClick={() => resendOne(m.text)}
              >
                <DialogIcon name="refresh" size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="tk-ws-msgop"
                aria-label={t('toolbox.wsOpFill')}
                {...tipProps(t('toolbox.wsOpFill'))}
                onClick={() => fillDraft(m.text)}
              >
                <DialogIcon name="arrow-right" size={13} />
              </button>
            )}
            <button
              type="button"
              className="tk-ws-msgop is-danger"
              aria-label={t('toolbox.wsOpRemove')}
              {...tipProps(t('toolbox.wsOpRemove'))}
              onClick={() => removeMessage(m.id)}
            >
              <DialogIcon name="trash" size={13} />
            </button>
          </span>
          <button
            type="button"
            className="tk-ws-msgtoggle"
            aria-label={toggleLabel}
            aria-expanded={open}
            {...tipProps(toggleLabel)}
            onClick={() => toggleMessage(m.id)}
          >
            <DialogIcon name="chevron-right" size={12} />
          </button>
        </div>
        {open && (
          <div className="tk-ws-detail">
            <pre>{detailContent(m)}</pre>
          </div>
        )}
      </li>
    )
  }

  function renderEmpty(icon: DialogIconName, title: string, desc: string) {
    return (
      <li className="tk-ws-empty">
        <span className="tk-ws-empty-ic">
          <DialogIcon name={icon} size={18} />
        </span>
        <strong>{title}</strong>
        <span>{desc}</span>
      </li>
    )
  }

  function renderToggle(
    key: 'demo' | 'autoReconnect' | 'heartbeat' | 'showTs',
    label: string,
    on: boolean,
    onClick: () => void,
  ) {
    return (
      <button
        key={key}
        type="button"
        className={`tk-dc-toggle-pill${on ? ' on' : ''}`}
        role="switch"
        aria-checked={on}
        onClick={onClick}
      >
        <span className="tk-dc-toggle-track" aria-hidden="true">
          <i />
        </span>
        <span>{label}</span>
      </button>
    )
  }

  const composer = (
    <div className="tk-ws-compose">
      <div className="tk-ws-compose-wrap" ref={tplWrapRef}>
        {tplOpen && (
          <div className="tk-ws-tplpop" role="dialog" aria-label={t('toolbox.wsTplTitle')}>
            <div className="tk-ws-tplpop-head">
              <strong>{t('toolbox.wsTplTitle')}</strong>
              <span>{t('toolbox.wsTplHint')}</span>
            </div>
            <div className="tk-ws-tplgrid">
              {WS_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="tk-ws-tplchip"
                  onClick={() => applyTemplate(tpl)}
                >
                  <DialogIcon name={tpl.icon} size={13} />
                  <span>{t(tpl.label)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="tk-ws-compose-box">
          <div className="tk-ws-compose-head">
            <span className="tk-ws-compose-label">{t('toolbox.wsComposeLabel')}</span>
            <span className="tk-ws-compose-meta">
              <span>{draftBytes}</span>
              {showJsonWarn && <span className="tk-ws-warn">{t('toolbox.wsJsonWarn')}</span>}
            </span>
          </div>
          <textarea
            ref={textareaRef}
            className="tk-ws-textarea"
            rows={2}
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposeKeyDown}
            placeholder={t('toolbox.wsComposePh')}
            aria-label={t('toolbox.wsComposeLabel')}
          />
          <div className="tk-ws-compose-foot">
            <button
              type="button"
              className="tk-ws-btn is-ghost is-small"
              aria-expanded={tplOpen}
              onClick={() => setTplOpen((value) => !value)}
            >
              <DialogIcon name="bolt" size={13} />
              <span>{t('toolbox.wsBtnTpl')}</span>
              <DialogIcon name="chevron-down" size={12} />
            </button>
            <span className="tk-ws-kbd-hint">
              <kbd>Enter</kbd> {t('toolbox.wsKbdSend')} · <kbd>Shift</kbd>+<kbd>Enter</kbd>{' '}
              {t('toolbox.wsKbdNewline')}
            </span>
            <button
              type="button"
              className="tk-ws-btn is-primary is-small"
              disabled={status !== 'open'}
              onClick={() => sendText()}
            >
              <DialogIcon name="arrow-up" size={13} />
              <span>{t('toolbox.wsBtnSend')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div
      ref={rootRef}
      className="tk-scroll tk-ws-scroll"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setTplOpen(false)
      }}
    >
      <div className="tk-wrap tk-dc-app tk-ws-app">
        <section className="tk-s2t-shell tk-ws-top">
          <div className="tk-s2t-face tk-ws-top-face">
            <div className="tk-ws-brandrow">
              <span className="tk-dc-mark" aria-hidden="true">
                <DialogIcon name="link" size={20} />
              </span>
              <div className="tk-ws-brandtext">
                <span className="tk-dc-kicker">{t('toolbox.wsBrandKicker')}</span>
                <h1>{t('toolbox.websocket')}</h1>
              </div>
              <span className={`tk-ws-status${statusTone}`}>
                <span className="tk-ws-dot" />
                <span>{statusLabel}</span>
              </span>
              <div className="tk-ws-top-actions">
                <button
                  type="button"
                  className="tk-ws-btn is-ghost is-small"
                  onClick={() => void saveLogs('all')}
                >
                  <DialogIcon name="export" size={13} />
                  <span>{t('toolbox.wsOpExportAll')}</span>
                </button>
              </div>
            </div>

            <div className="tk-ws-connrow">
              <label className="tk-ws-field">
                <DialogIcon name="link" size={14} />
                <input
                  ref={urlInputRef}
                  type="text"
                  spellCheck={false}
                  placeholder={t('toolbox.wsUrlPh')}
                  aria-label={t('toolbox.wsUrlAria')}
                  value={url}
                  onChange={(event) => {
                    urlRef.current = event.target.value
                    setUrlState(event.target.value)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      connect()
                    }
                  }}
                />
              </label>
              <button
                type="button"
                className="tk-ws-btn is-primary"
                disabled={!canConnect}
                onClick={() => connect()}
              >
                <DialogIcon name="link" size={14} />
                <span>{t('toolbox.wsBtnConnect')}</span>
              </button>
              <button
                type="button"
                className="tk-ws-btn is-danger"
                disabled={!canDisconnect}
                onClick={() => disconnect(true)}
              >
                <DialogIcon name="power" size={14} />
                <span>{t('toolbox.wsBtnDisconnect')}</span>
              </button>
            </div>

            <div className="tk-ws-options">
              {renderToggle('demo', t('toolbox.wsOptDemo'), demo, toggleDemo)}
              {renderToggle('autoReconnect', t('toolbox.wsOptReconnect'), autoReconnect, toggleAutoReconnect)}
              {renderToggle('heartbeat', t('toolbox.wsOptHeartbeat'), heartbeat, toggleHeartbeat)}
              {renderToggle('showTs', t('toolbox.wsOptTimestamp'), showTs, () => setShowTs((value) => !value))}
              <div className="tk-ws-searchbox">
                <DialogIcon name="search" size={13} />
                <input
                  type="text"
                  spellCheck={false}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('toolbox.wsSearchPh')}
                  aria-label={t('toolbox.wsSearchPh')}
                />
                {searchQ && <span className="tk-ws-searchcount">{t('toolbox.wsMatches', { n: searchCount })}</span>}
                {search && (
                  <button
                    type="button"
                    className="tk-ws-searchclear"
                    aria-label={t('toolbox.wsSearchClear')}
                    {...tipProps(t('toolbox.wsSearchClear'))}
                    onClick={() => setSearch('')}
                  >
                    <DialogIcon name="cancel" size={11} />
                  </button>
                )}
              </div>
            </div>

            <div className="tk-ws-stats">
              {statItems.map((item) => (
                <span className="tk-ws-stat" key={item.key}>
                  <b>{item.value}</b>
                  <span>{t(item.label)}</span>
                </span>
              ))}
            </div>
          </div>
        </section>

        <div className="tk-ws-split">
          <section className="tk-s2t-shell tk-ws-panel">
            <div className="tk-s2t-face tk-ws-panel-face">
              <div className="tk-ws-phead">
                <span className="tk-dc-card-ic">
                  <DialogIcon name="arrow-up" size={15} />
                </span>
                <div className="tk-dc-card-titles tk-ws-ptitles">
                  <h3>{t('toolbox.wsPanelSend')}</h3>
                  <p>{t('toolbox.wsPanelSendSub')}</p>
                </div>
                <div className="tk-dc-card-actions tk-ws-phead-tools">
                  {sendTab === 'msgs' ? (
                    <>
                      <button
                        type="button"
                        className="tk-dc-mini tk-ws-mini"
                        aria-label={t('toolbox.wsOpResendLast')}
                        {...tipProps(t('toolbox.wsOpResendLast'))}
                        onClick={resendLast}
                      >
                        <DialogIcon name="refresh" size={13} />
                      </button>
                      <button
                        type="button"
                        className="tk-dc-mini tk-ws-mini"
                        aria-label={t('toolbox.wsOpCopySendAll')}
                        {...tipProps(t('toolbox.wsOpCopySendAll'))}
                        onClick={copyAllSent}
                      >
                        <DialogIcon name="copy" size={13} />
                      </button>
                      <button
                        type="button"
                        className="tk-dc-mini tk-ws-mini"
                        aria-label={t('toolbox.wsOpClearSend')}
                        {...tipProps(t('toolbox.wsOpClearSend'))}
                        onClick={clearSend}
                      >
                        <DialogIcon name="trash" size={13} />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="tk-dc-mini tk-ws-mini"
                        aria-label={t('toolbox.wsOpCopyHistAll')}
                        {...tipProps(t('toolbox.wsOpCopyHistAll'))}
                        onClick={copyAllHistory}
                      >
                        <DialogIcon name="copy" size={13} />
                      </button>
                      <button
                        type="button"
                        className="tk-dc-mini tk-ws-mini"
                        aria-label={t('toolbox.wsOpClearHist')}
                        {...tipProps(t('toolbox.wsOpClearHist'))}
                        onClick={clearHistory}
                      >
                        <DialogIcon name="trash" size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="tk-ws-tabs" role="tablist" aria-label={t('toolbox.wsPanelSend')}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sendTab === 'msgs'}
                  className={`tk-ws-tab${sendTab === 'msgs' ? ' on' : ''}`}
                  onClick={() => {
                    sentStickyRef.current = true
                    setSendTab('msgs')
                  }}
                >
                  <span>{t('toolbox.wsTabMsgs')}</span>
                  <span className="tk-ws-tabcnt">{sentCount}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sendTab === 'hist'}
                  className={`tk-ws-tab${sendTab === 'hist' ? ' on' : ''}`}
                  onClick={() => setSendTab('hist')}
                >
                  <span>{t('toolbox.wsTabHist')}</span>
                  <span className="tk-ws-tabcnt">{history.length}</span>
                </button>
              </div>

              {sendTab === 'msgs' ? (
                <>
                  <ul
                    ref={sentListRef}
                    className="tk-ws-list"
                    aria-label={t('toolbox.wsTabMsgs')}
                    onScroll={(event) => {
                      const el = event.currentTarget
                      sentStickyRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
                    }}
                  >
                    {filteredSent.length
                      ? filteredSent.map(renderMessageItem)
                      : searchQ
                        ? renderEmpty('search', t('toolbox.wsEmptySearchT'), t('toolbox.wsEmptySearchS'))
                        : renderEmpty('arrow-up', t('toolbox.wsEmptySendT'), t('toolbox.wsEmptySendS'))}
                  </ul>
                  {composer}
                </>
              ) : (
                <ul className="tk-ws-list tk-ws-histlist" aria-label={t('toolbox.wsTabHist')}>
                  {history.length ? (
                    history.map((item, index) => (
                      <li className="tk-ws-hitem" key={`${item.time}-${index}`}>
                        <span className="tk-ws-hnum">#{index + 1}</span>
                        <div
                          className="tk-ws-hcontent"
                          role="button"
                          tabIndex={0}
                          onClick={() => fillDraft(item.payload)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              fillDraft(item.payload)
                            }
                          }}
                        >
                          <div className="tk-ws-htext">{item.payload}</div>
                          <div className="tk-ws-hmeta">{shortTime(item.time)}</div>
                        </div>
                        <span className="tk-ws-hops">
                          <button
                            type="button"
                            className="tk-ws-msgop"
                            aria-label={t('toolbox.wsOpCopy')}
                            {...tipProps(t('toolbox.wsOpCopy'))}
                            onClick={() => copyHistoryItem(index)}
                          >
                            <DialogIcon name="copy" size={13} />
                          </button>
                          <button
                            type="button"
                            className="tk-ws-msgop is-danger"
                            aria-label={t('toolbox.wsOpRemove')}
                            {...tipProps(t('toolbox.wsOpRemove'))}
                            onClick={() => removeHistoryItem(index)}
                          >
                            <DialogIcon name="trash" size={13} />
                          </button>
                        </span>
                      </li>
                    ))
                  ) : (
                    renderEmpty('clock', t('toolbox.wsEmptyHistT'), t('toolbox.wsEmptyHistS'))
                  )}
                </ul>
              )}
            </div>
          </section>

          <section className="tk-s2t-shell tk-ws-panel tk-ws-panel-recv">
            <div className="tk-s2t-face tk-ws-panel-face">
              <div className="tk-ws-phead">
                <span className="tk-dc-card-ic is-blue">
                  <DialogIcon name="activity" size={15} />
                </span>
                <div className="tk-dc-card-titles tk-ws-ptitles">
                  <h3>{t('toolbox.wsPanelRecv')}</h3>
                  <p>{t('toolbox.wsPanelRecvSub')}</p>
                </div>
                <div className="tk-dc-card-actions tk-ws-phead-tools">
                  <button
                    type="button"
                    className={`tk-dc-mini tk-ws-mini${paused ? ' is-on' : ''}`}
                    aria-label={t(paused ? 'toolbox.wsOpResume' : 'toolbox.wsOpPause')}
                    {...tipProps(t(paused ? 'toolbox.wsOpResume' : 'toolbox.wsOpPause'))}
                    onClick={togglePause}
                  >
                    <DialogIcon name={paused ? 'play' : 'pause'} size={13} />
                  </button>
                  <button
                    type="button"
                    className="tk-dc-mini tk-ws-mini"
                    aria-label={t('toolbox.wsOpCopyLast')}
                    {...tipProps(t('toolbox.wsOpCopyLast'))}
                    onClick={copyLastRecv}
                  >
                    <DialogIcon name="copy" size={13} />
                  </button>
                  <button
                    type="button"
                    className="tk-dc-mini tk-ws-mini"
                    aria-label={t('toolbox.wsOpExportRecv')}
                    {...tipProps(t('toolbox.wsOpExportRecv'))}
                    onClick={() => void saveLogs('recv')}
                  >
                    <DialogIcon name="export" size={13} />
                  </button>
                  <button
                    type="button"
                    className="tk-dc-mini tk-ws-mini"
                    aria-label={t('toolbox.wsOpClearRecv')}
                    {...tipProps(t('toolbox.wsOpClearRecv'))}
                    onClick={clearRecv}
                  >
                    <DialogIcon name="trash" size={13} />
                  </button>
                </div>
              </div>

              <ul
                ref={recvListRef}
                className="tk-ws-list"
                aria-label={t('toolbox.wsPanelRecv')}
                onScroll={(event) => {
                  const el = event.currentTarget
                  recvStickyRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
                }}
              >
                {paused && (
                  <li className="tk-ws-pausedbar">
                    <DialogIcon name="pause" size={13} />
                    <span>
                      {buffer.length
                        ? t('toolbox.wsPausedBanner', { n: buffer.length })
                        : t('toolbox.wsPausedBannerZero')}
                    </span>
                    <button type="button" onClick={togglePause}>
                      {t('toolbox.wsOpResume')}
                    </button>
                  </li>
                )}
                {filteredRecv.length
                  ? filteredRecv.map(renderMessageItem)
                  : searchQ
                    ? renderEmpty('search', t('toolbox.wsEmptySearchT'), t('toolbox.wsEmptySearchS'))
                    : renderEmpty('activity', t('toolbox.wsEmptyRecvT'), t('toolbox.wsEmptyRecvS'))}
              </ul>

              <div className={`tk-ws-pfoot${paused ? ' is-paused' : ''}`}>
                <span className="tk-ws-pdot" />
                <span>
                  {paused
                    ? t('toolbox.wsFootPaused')
                    : status === 'open'
                      ? t('toolbox.wsFootLive')
                      : t('toolbox.wsFootClosed')}
                </span>
                <span className="tk-ws-pfoot-right">
                  {paused && buffer.length
                    ? t('toolbox.wsFootBuffered', { n: buffer.length })
                    : t('toolbox.wsFootRecvN', { n: recvCount })}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

export default WebSocketTool