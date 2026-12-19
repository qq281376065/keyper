import type { DialogIconName } from '@/components/DialogIcon'
import type { MsgKey } from '@/i18n'

/** WebSocket 调试工具：常量、模板、演示数据与纯函数工具 */

export type WsDirection = 'send' | 'recv' | 'event'

export interface WsMessage {
  id: number
  dir: WsDirection
  text: string
  time: number
  bytes: number
  /** 系统事件错误态（仅 dir === 'event' 使用） */
  tone?: 'err'
}

export interface WsHistoryItem {
  payload: string
  time: number
}

export interface WsTemplate {
  id: string
  icon: DialogIconName
  label: MsgKey
  payload: () => string
}

export interface WsToken {
  text: string
  cls: '' | 'key' | 'str' | 'num' | 'bool' | 'null'
}

export interface WsTextPart {
  text: string
  hit: boolean
}

export const WS_MAX_MESSAGES = 400
export const WS_MAX_HISTORY = 20
export const WS_DEFAULT_URL = 'wss://echo.websocket.events'
export const WS_HEARTBEAT_MS = 15_000
export const WS_CONNECT_TIMEOUT_MS = 5_000
export const WS_MAX_RECONNECT = 5

export const WS_TEMPLATES: WsTemplate[] = [
  { id: 'ping', icon: 'activity', label: 'toolbox.wsTplPing', payload: () => '{"type":"ping"}' },
  { id: 'pong', icon: 'arrow-left', label: 'toolbox.wsTplPong', payload: () => '{"type":"pong"}' },
  {
    id: 'heart',
    icon: 'clock',
    label: 'toolbox.wsTplHeart',
    payload: () => JSON.stringify({ type: 'heartbeat', ts: Date.now() }),
  },
  {
    id: 'sub',
    icon: 'bell',
    label: 'toolbox.wsTplSub',
    payload: () => '{"op":"subscribe","channel":"ticker","symbol":"BTC-USDT"}',
  },
  {
    id: 'unsub',
    icon: 'cancel',
    label: 'toolbox.wsTplUnsub',
    payload: () => '{"op":"unsubscribe","channel":"ticker","symbol":"BTC-USDT"}',
  },
  {
    id: 'auth',
    icon: 'key',
    label: 'toolbox.wsTplAuth',
    payload: () => '{"type":"auth","token":"YOUR_TOKEN_HERE"}',
  },
  { id: 'text', icon: 'text', label: 'toolbox.wsTplText', payload: () => 'hello websocket' },
  {
    id: 'test',
    icon: 'test',
    label: 'toolbox.wsTplTest',
    payload: () => '{"type":"test","data":{"id":1,"tags":["a","b"],"active":true}}',
  },
  {
    id: 'rpc',
    icon: 'code',
    label: 'toolbox.wsTplRpc',
    payload: () => '{"jsonrpc":"2.0","method":"getBalance","params":["0x0000"],"id":1}',
  },
]

export function byteSize(str: string): number {
  try {
    return new TextEncoder().encode(String(str)).length
  } catch {
    return String(str).length
  }
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

export function isJsonStr(value: string): boolean {
  const text = String(value).trim()
  if (!text || (text[0] !== '{' && text[0] !== '[')) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

export function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch {
    return undefined
  }
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

export function timeLabel(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(
    d.getMilliseconds(),
    3,
  )}`
}

export function shortTime(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}`
}

export function uptimeLabel(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}`
}

/** 将 JSON 文本拆成可着色的片段（不依赖 innerHTML） */
export function jsonTokens(raw: string): WsToken[] {
  const out: WsToken[] = []
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false)\b|\bnull\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g
  let last = 0
  let match = re.exec(raw)
  while (match) {
    if (match.index > last) out.push({ text: raw.slice(last, match.index), cls: '' })
    const str = match[1]
    const colon = match[2]
    if (str) {
      if (colon) {
        out.push({ text: str, cls: 'key' })
        out.push({ text: colon, cls: '' })
      } else {
        out.push({ text: str, cls: 'str' })
      }
    } else if (match[0] === 'true' || match[0] === 'false') {
      out.push({ text: match[0], cls: 'bool' })
    } else if (match[0] === 'null') {
      out.push({ text: match[0], cls: 'null' })
    } else {
      out.push({ text: match[0], cls: 'num' })
    }
    last = match.index + match[0].length
    match = re.exec(raw)
  }
  if (last < raw.length) out.push({ text: raw.slice(last), cls: '' })
  return out
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 按搜索词切分文本，返回高亮片段 */
export function splitSearchHits(text: string, query: string): WsTextPart[] {
  const q = query.trim()
  if (!q) return [{ text, hit: false }]
  try {
    const pieces = text.split(new RegExp(`(${escapeRegExp(q)})`, 'gi'))
    const out: WsTextPart[] = []
    pieces.forEach((piece, index) => {
      if (!piece) return
      out.push({ text: piece, hit: index % 2 === 1 })
    })
    return out.length ? out : [{ text, hit: false }]
  } catch {
    return [{ text, hit: false }]
  }
}

/** 演示模式下随机生成的服务器推送消息 */
export function nextDemoMessage(): string {
  const pool: Array<() => string> = [
    () =>
      JSON.stringify({
        type: 'ticker',
        symbol: 'BTC-USDT',
        price: +(67_000 + Math.random() * 800).toFixed(2),
        ts: Date.now(),
      }),
    () =>
      JSON.stringify({
        type: 'heartbeat',
        seq: Math.floor(Math.random() * 9999),
        latency: +(10 + Math.random() * 60).toFixed(1),
      }),
    () =>
      JSON.stringify({
        channel: 'orderbook',
        data: {
          bids: [
            [67_000, 1.2],
            [66_990, 3.4],
          ],
          asks: [
            [67_100, 0.8],
            [67_110, 2.1],
          ],
        },
      }),
    () =>
      JSON.stringify({
        event: 'trade',
        side: Math.random() > 0.5 ? 'buy' : 'sell',
        qty: +(Math.random() * 2).toFixed(3),
        price: +(67_000 + Math.random() * 800).toFixed(2),
      }),
    () =>
      JSON.stringify({
        type: 'notice',
        level: 'info',
        msg: 'connection stable',
        uptime: Math.floor(Math.random() * 3600),
      }),
    () =>
      JSON.stringify({
        type: 'stats',
        online: Math.floor(Math.random() * 5000),
        orders: Math.floor(Math.random() * 200),
      }),
  ]
  return pool[Math.floor(Math.random() * pool.length)]()
}

/** 演示模式下的欢迎消息 */
export function demoWelcomeMessage(): string {
  return JSON.stringify({ type: 'welcome', message: 'demo session ready', ts: Date.now() })
}

/** 演示模式下按请求内容生成对应应答 */
export function makeDemoReply(text: string): string {
  const raw = text.trim()
  if (!isJsonStr(raw)) return `echo: ${raw.slice(0, 90)}`
  const parsed = tryParseJson(raw)
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>
    if (obj.type === 'ping') return JSON.stringify({ type: 'pong', latency: 16, ts: Date.now() })
    if (obj.type === 'heartbeat') {
      return JSON.stringify({ type: 'heartbeat', ack: true, seq: Math.floor(Math.random() * 9000) })
    }
    if (obj.op === 'subscribe') {
      return JSON.stringify({
        type: 'ack',
        op: 'subscribe',
        channel: typeof obj.channel === 'string' ? obj.channel : 'ticker',
        ok: true,
      })
    }
    if (obj.op === 'unsubscribe') {
      return JSON.stringify({
        type: 'ack',
        op: 'unsubscribe',
        channel: typeof obj.channel === 'string' ? obj.channel : 'ticker',
        ok: true,
      })
    }
    if (obj.type === 'auth') return JSON.stringify({ type: 'auth', ok: true, session: 'ws_8f3a' })
    if (typeof obj.method === 'string') {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: obj.id !== undefined ? obj.id : 1,
        result: obj.method === 'getBalance' ? '0x0000000000000001' : 'ok',
      })
    }
    if (obj.type === 'test') return JSON.stringify({ type: 'test', ok: true, data: obj.data ?? null })
    return JSON.stringify({ type: 'echo', received: true })
  }
  return JSON.stringify({ type: 'echo', received: true })
}

/** 导出日志文本：[时间] [方向] 内容 */
export function formatLogs(messages: readonly WsMessage[]): string {
  return messages
    .filter((m) => m.dir !== 'event')
    .slice()
    .sort((a, b) => a.time - b.time)
    .map((m) => `[${timeLabel(m.time)}] [${m.dir.toUpperCase()}] ${m.text}`)
    .join('\n')
}