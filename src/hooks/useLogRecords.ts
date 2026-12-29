import { useEffect, useMemo, useState } from 'react'
import { onActivity } from '@/utils/log'
import { api } from '@/api'
import { useRedis } from '@/store/useRedis'
import { createLogMatcher } from '@shared/log-query'
import { LOG_READ_LIMIT } from '@shared/limits'
import type { LogEntry, LogFileInfo, LogQuery } from '@shared/types'

const EMPTY: LogEntry[] = []

/** 日志目录和文件按需刷新，切换筛选时不重复读取完整文件。 */
export function useLogRecords(query: LogQuery) {
  const { notify } = useRedis()
  const [revision, setRevision] = useState(0)
  const [catalog, setCatalog] = useState<{ revision: number; dates: LogFileInfo[]; path: string }>()
  const [day, setDay] = useState<{ key: string; entries: LogEntry[] }>()
  const [matches, setMatches] = useState<{ key: string; entries: LogEntry[] }>()
  const { engine, connection, keyword } = query

  // 合并连续操作，等当前批次落盘后按原筛选重新读取。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = onActivity(() => {
      clearTimeout(timer)
      timer = setTimeout(() => setRevision((value) => value + 1), 250)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.all([api.log.dates(), api.log.dir()]).then(([dates, dir]) => {
      if (cancelled) return
      if (!dates.ok) notify('err', dates.error)
      if (!dir.ok) notify('err', dir.error)
      setCatalog({ revision, dates: dates.ok ? dates.data : [], path: dir.ok ? dir.data : '' })
    })
    return () => { cancelled = true }
  }, [revision, notify])

  const dates = catalog?.dates ?? []
  const date = dates.find((item) => item.date === query.date)?.date ?? dates[0]?.date
  const ready = catalog?.revision === revision
  const dayKey = `${revision}:${date}`
  useEffect(() => {
    if (!ready || !date) return
    let cancelled = false
    void api.log.read({ date }).then((res) => {
      if (cancelled) return
      if (!res.ok) notify('err', res.error)
      setDay({ key: dayKey, entries: res.ok ? res.data : EMPTY })
    })
    return () => { cancelled = true }
  }, [date, dayKey, ready, notify])

  const entries = day?.key === dayKey ? day.entries : EMPTY
  const capped = entries.length >= LOG_READ_LIMIT
  const remote = capped && Boolean(engine || connection || keyword)
  const matchKey = JSON.stringify([dayKey, engine, connection, keyword])
  useEffect(() => {
    if (!remote) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const res = await api.log.read({ date, engine, connection, keyword })
      if (cancelled) return
      if (!res.ok) notify('err', res.error)
      setMatches({ key: matchKey, entries: res.ok ? res.data : EMPTY })
    }, keyword ? 180 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remote, matchKey, date, engine, connection, keyword, notify])

  const filtered = useMemo(() => {
    if (remote) return matches?.key === matchKey ? matches.entries : EMPTY
    return entries.filter(createLogMatcher({ engine, connection, keyword }))
  }, [remote, matches, matchKey, entries, engine, connection, keyword])

  return {
    date, dates, path: catalog?.path ?? '', entries, filtered, capped,
    loading: !ready || (!!date && day?.key !== dayKey) || (remote && matches?.key !== matchKey),
    refresh: () => setRevision((value) => value + 1),
  }
}
