import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'

const PREFIX = 'keyper.toolbox.v1'

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    /* 存储不可用或空间已满时静默降级为仅内存状态 */
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function draftKey(toolId: string, field: string): string {
  return `${PREFIX}:draft:${toolId}:${field}`
}

export function clearToolDraft(toolId: string, field: string): void {
  storageSet(draftKey(toolId, field), null)
}

export function clearToolHistory(toolId: string): void {
  storageSet(`${PREFIX}:history:${toolId}`, null)
}

/**
 * 工具草稿：自动把输入/参数写入 localStorage，下次打开工具时恢复。
 * enabled=false 时不读写（用于敏感内容或用户关闭草稿的场景）。
 */
export function usePersistentState<T>(
  toolId: string,
  field: string,
  initial: T | (() => T),
  enabled = true,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const getInitial = useCallback(
    () => (typeof initial === 'function' ? (initial as () => T)() : initial),
    // initial 只在首次挂载时求值；调用方传入的字面量变化不应重置草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const [value, setValue] = useState<T>(() => {
    if (!enabled) return getInitial()
    const raw = storageGet(draftKey(toolId, field))
    if (raw === null) return getInitial()
    try {
      const parsed = JSON.parse(raw) as unknown
      const base = getInitial()
      if (isPlainObject(base) && isPlainObject(parsed)) {
        return { ...base, ...parsed } as T
      }
      return parsed as T
    } catch {
      return getInitial()
    }
  })

  useEffect(() => {
    if (!enabled) return
    const timer = window.setTimeout(() => {
      try {
        storageSet(draftKey(toolId, field), JSON.stringify(value))
      } catch {
        /* 忽略不可序列化值 */
      }
    }, 240)
    return () => window.clearTimeout(timer)
  }, [enabled, field, toolId, value])

  const reset = useCallback(() => {
    storageSet(draftKey(toolId, field), null)
    setValue(getInitial())
  }, [field, getInitial, toolId])

  return [value, setValue, reset]
}

export interface HistoryItem<T> {
  id: string
  at: number
  label: string
  preview: string
  payload: T
}

interface HistoryStore<T> {
  items: HistoryItem<T>[]
}

export interface HistoryDescriptor {
  label: string
  preview?: string
}

/**
 * 最近记录：输入稳定后自动记录（去重、最多 max 条），保存在当前工具本地。
 * payload 为 null 时不记录。
 */
export function useToolHistory<T>(
  toolId: string,
  payload: T | null,
  describe: (payload: T) => HistoryDescriptor,
  options: { enabled?: boolean; debounceMs?: number; max?: number } = {},
) {
  const { enabled = true, debounceMs = 1100, max = 8 } = options
  const key = `${PREFIX}:history:${toolId}`
  const describeRef = useRef(describe)
  describeRef.current = describe
  const [items, setItems] = useState<HistoryItem<T>[]>(() => {
    if (!enabled) return []
    const raw = storageGet(key)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as HistoryStore<T>
      return Array.isArray(parsed.items) ? parsed.items.slice(0, max) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    if (!enabled || payload === null) return
    let descriptor: HistoryDescriptor
    let signature: string
    try {
      signature = JSON.stringify(payload)
    } catch {
      return
    }
    if (!signature || signature === '""' || signature === '[]' || signature === '{}') return
    if (signature.length > 80000) return
    descriptor = describeRef.current(payload)
    if (!descriptor.preview && !descriptor.label) return
    const timer = window.setTimeout(() => {
      setItems((prev) => {
        const topSignature = prev[0] ? JSON.stringify(prev[0].payload) : null
        if (topSignature === signature) return prev
        const withoutDuplicate = prev.filter((item) => {
          try {
            return JSON.stringify(item.payload) !== signature
          } catch {
            return true
          }
        })
        const next: HistoryItem<T>[] = [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            at: Date.now(),
            label: descriptor.label,
            preview: descriptor.preview ?? '',
            payload,
          },
          ...withoutDuplicate,
        ].slice(0, max)
        try {
          const serialized = JSON.stringify({ items: next })
          if (serialized.length <= 120000) storageSet(key, serialized)
        } catch {
          /* ignore */
        }
        return next
      })
    }, debounceMs)
    return () => window.clearTimeout(timer)
  }, [debounceMs, enabled, key, max, payload])

  const clear = useCallback(() => {
    setItems([])
    storageSet(key, null)
  }, [key])

  return { items, clear }
}