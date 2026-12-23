import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import { useI18n } from '@/i18n'
import type {
  ContentSearchHit,
  ContentSearchProgress,
  ContentSearchScope,
} from '@shared/types'

export type ContentSearchPhase = 'idle' | 'scanning' | 'done' | 'cancelled' | 'error'

export interface ContentSearchState {
  phase: ContentSearchPhase
  hits: ContentSearchHit[]
  scanned: number
  total: number
  found: number
  elapsedMs: number
  speed: number
  capped: boolean
  partial: boolean
  error: string
  stopping: boolean
  submittedPrefix: string
  submittedKeyword: string
  submittedScope: ContentSearchScope
}

export function formatSearchElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.00s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

const INITIAL_STATE: ContentSearchState = {
  phase: 'idle',
  hits: [],
  scanned: 0,
  total: 0,
  found: 0,
  elapsedMs: 0,
  speed: 0,
  capped: false,
  partial: false,
  error: '',
  stopping: false,
  submittedPrefix: '',
  submittedKeyword: '',
  submittedScope: 'all',
}

type NotifyKind = 'ok' | 'err'

interface UseContentSearchOptions {
  connectionId: string
  db: number
  connected: boolean
  notify: (kind: NotifyKind, message: string) => void
}

/**
 * 方案 A「搜索键与数据」状态机：
 *   - 草稿表单 / 已提交条件 / 搜索进度 / 命中列表 / 后台胶囊；
 *   - 订阅主进程 onContentSearchProgress，按 searchId 过滤过期事件，增量追加命中；
 *   - 收起面板后扫描继续，完成后发 toast；断开 / 切库 / 卸载会自动取消在途搜索。
 */
export function useContentSearch({
  connectionId,
  db,
  connected,
  notify,
}: UseContentSearchOptions) {
  const { t } = useI18n()
  const tRef = useRef(t)
  tRef.current = t
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const [open, setOpenState] = useState(false)
  const openRef = useRef(false)
  const setOpen = useCallback((next: boolean) => {
    openRef.current = next
    setOpenState(next)
  }, [])

  const [hasRun, setHasRun] = useState(false)
  const hasRunRef = useRef(false)
  const updateHasRun = (next: boolean): void => {
    hasRunRef.current = next
    setHasRun(next)
  }

  const [draftPrefix, setDraftPrefix] = useState('')
  const [draftKeyword, setDraftKeyword] = useState('')
  const [draftScope, setDraftScope] = useState<ContentSearchScope>('all')
  const draftRef = useRef({ prefix: '', keyword: '', scope: 'all' as ContentSearchScope })
  draftRef.current = { prefix: draftPrefix, keyword: draftKeyword, scope: draftScope }

  const [state, setState] = useState<ContentSearchState>(INITIAL_STATE)
  const stateRef = useRef(state)
  stateRef.current = state

  const connectionIdRef = useRef(connectionId)
  connectionIdRef.current = connectionId
  const dbRef = useRef(db)
  dbRef.current = db
  const connectedRef = useRef(connected)
  connectedRef.current = connected

  const searchIdRef = useRef('')
  const seqRef = useRef(0)

  const applyProgress = useCallback((progress: ContentSearchProgress) => {
    if (progress.connectionId !== connectionIdRef.current) return
    if (!searchIdRef.current || progress.searchId !== searchIdRef.current) return
    const newHits = progress.newHits ?? []
    setState((prev) => {
      if (prev.phase !== 'scanning' && prev.phase !== 'idle') {
        /* 结果已落地后仍可能收到最后一条 done 进度：只合并元信息，不回退状态 */
      }
      let hits = prev.hits
      if (newHits.length) {
        const seen = new Set(prev.hits.map((item) => item.key))
        const appended: ContentSearchHit[] = []
        for (const hit of newHits) {
          if (seen.has(hit.key)) continue
          seen.add(hit.key)
          appended.push(hit)
        }
        if (appended.length) hits = [...prev.hits, ...appended]
      }
      return {
        ...prev,
        hits,
        found: hits.length,
        scanned: progress.scanned,
        total: progress.total,
        elapsedMs: progress.elapsedMs,
        speed: progress.speed,
        capped: progress.capped,
        partial: progress.partial,
        stopping: progress.cancelled ? false : prev.stopping,
      }
    })
  }, [])

  useEffect(() => {
    const off = api.redis.onContentSearchProgress(applyProgress)
    return off
  }, [applyProgress])

  const start = useCallback(() => {
    const keyword = draftRef.current.keyword.trim()
    const prefix = draftRef.current.prefix.trim()
    const scope = draftRef.current.scope
    if (!connectedRef.current) return
    if (!keyword) {
      notifyRef.current('err', tRef.current('contentSearch.keywordRequired'))
      return
    }
    const searchId = `cs-${Date.now()}-${++seqRef.current}`
    searchIdRef.current = searchId
    updateHasRun(true)
    setState({
      ...INITIAL_STATE,
      phase: 'scanning',
      submittedPrefix: prefix,
      submittedKeyword: keyword,
      submittedScope: scope,
    })

    const activeConnectionId = connectionIdRef.current
    const activeDb = dbRef.current
    void (async () => {
      try {
        const response = await api.redis.contentSearch(activeConnectionId, {
          db: activeDb,
          prefix,
          keyword,
          scope,
          searchId,
        })
        if (searchIdRef.current !== searchId) return
        if (!response.ok) {
          const message = response.error || tRef.current('contentSearch.searchFailed')
          setState((prev) => ({
            ...prev,
            phase: 'error',
            error: message,
            stopping: false,
          }))
          notifyRef.current('err', message)
          return
        }
        const result = response.data
        const phase: ContentSearchPhase = result.cancelled ? 'cancelled' : 'done'
        setState((prev) => ({
          ...prev,
          phase,
          hits: result.hits,
          scanned: result.scanned,
          total: result.total,
          found: result.found,
          elapsedMs: result.elapsedMs,
          speed:
            result.elapsedMs > 0
              ? Math.round((result.scanned / result.elapsedMs) * 1000)
              : 0,
          capped: result.capped,
          partial: result.partial,
          stopping: false,
          error: '',
        }))
        if (phase === 'done' && !openRef.current) {
          notifyRef.current(
            'ok',
            tRef.current('contentSearch.backgroundDoneToast', {
              count: result.hits.length,
              elapsed: formatSearchElapsed(result.elapsedMs),
            }),
          )
        }
      } catch (error) {
        if (searchIdRef.current !== searchId) return
        const message =
          error instanceof Error && error.message
            ? error.message
            : tRef.current('contentSearch.searchFailed')
        setState((prev) => ({
          ...prev,
          phase: 'error',
          error: message,
          stopping: false,
        }))
        notifyRef.current('err', message)
      }
    })()
  }, [])

  const stop = useCallback(() => {
    if (stateRef.current.phase !== 'scanning') return
    setState((prev) => ({ ...prev, stopping: true }))
    void api.redis.contentSearchCancel(connectionIdRef.current)
  }, [])

  const clear = useCallback(() => {
    if (stateRef.current.phase === 'scanning') {
      void api.redis.contentSearchCancel(connectionIdRef.current)
    }
    searchIdRef.current = ''
    updateHasRun(false)
    const draft = draftRef.current
    setState({
      ...INITIAL_STATE,
      submittedPrefix: draft.prefix,
      submittedKeyword: draft.keyword,
      submittedScope: draft.scope,
    })
    setOpen(false)
  }, [setOpen])

  /* 切换连接 / 切库：取消旧连接在途搜索并清空结果，避免旧库命中挂在当前库下 */
  const scopeKey = `${connectionId}:${db}`
  const scopeKeyRef = useRef(scopeKey)
  const prevConnectionRef = useRef(connectionId)
  useEffect(() => {
    if (scopeKeyRef.current === scopeKey) return
    if (stateRef.current.phase === 'scanning') {
      void api.redis.contentSearchCancel(prevConnectionRef.current)
    }
    scopeKeyRef.current = scopeKey
    prevConnectionRef.current = connectionId
    searchIdRef.current = ''
    updateHasRun(false)
    setState({
      ...INITIAL_STATE,
      submittedPrefix: draftRef.current.prefix,
      submittedKeyword: draftRef.current.keyword,
      submittedScope: draftRef.current.scope,
    })
  }, [scopeKey, connectionId])

  /* 卸载：在途搜索一并取消，不留幽灵扫描 */
  useEffect(
    () => () => {
      if (stateRef.current.phase === 'scanning') {
        void api.redis.contentSearchCancel(connectionIdRef.current)
      }
    },
    [],
  )

  const dirty =
    draftPrefix.trim() !== state.submittedPrefix ||
    draftKeyword.trim() !== state.submittedKeyword ||
    draftScope !== state.submittedScope

  const background = !open && hasRun

  return {
    open,
    openPanel: () => setOpen(true),
    closePanel: () => setOpen(false),
    state,
    hasRun,
    background,
    dirty,
    draftPrefix,
    draftKeyword,
    draftScope,
    setDraftPrefix,
    setDraftKeyword,
    setDraftScope,
    start,
    stop,
    clear,
    formatElapsed: formatSearchElapsed,
  }
}