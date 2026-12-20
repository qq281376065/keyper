import { useEffect, useRef } from 'react'
import { globalActions } from '@/store/global'

export type ToolTargetId =
  | 'base64'
  | 'md5'
  | 'encoding'
  | 'json'
  | 'yamljson'
  | 'mask'
  | 'batchtext'
  | 'textdiff'
  | 'jsondiff'
  | 'qrcode'
  | 'ttl'

type Listener = (text: string) => void

const listeners = new Map<string, Listener[]>()
const pending = new Map<string, string>()

function dispatch(): void {
  for (const [target, text] of pending) {
    const list = listeners.get(target)
    if (list) {
      pending.delete(target)
      for (const listener of Array.from(list)) listener(text)
    }
  }
}

/** 把文本发送到指定工具并打开该工具页签；目标尚未挂载时先暂存，挂载后立即投递 */
export function sendToTool(target: ToolTargetId, text: string): boolean {
  if (!text) return false
  pending.set(target, text)
  globalActions.openToolTab(target)
  window.setTimeout(dispatch, 0)
  window.setTimeout(dispatch, 80)
  return true
}

/** 目标工具订阅“发送到”的文本；挂载时自动消费尚未投递的暂存内容 */
export function useIncomingText(target: ToolTargetId, onText: (text: string) => void): void {
  const handlerRef = useRef(onText)
  handlerRef.current = onText
  useEffect(() => {
    const listener: Listener = (text) => handlerRef.current(text)
    let set = listeners.get(target)
    if (!set) {
      set = []
      listeners.set(target, set)
    }
    set.push(listener)
    if (pending.has(target)) {
      const text = pending.get(target)!
      pending.delete(target)
      listener(text)
    }
    return () => {
      const current = listeners.get(target)
      if (!current) return
      const index = current.indexOf(listener)
      if (index >= 0) current.splice(index, 1)
      if (current.length === 0) listeners.delete(target)
    }
  }, [target])
}