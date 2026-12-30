import { useEffect, useMemo, useState } from 'react'
import { prettyJson } from '@/utils/jsonText'
import { LARGE_TEXT } from '@/utils/jsonWork'
import { runJsonWorker } from '@/utils/jsonWorker'

export function usePrettyJson(raw: string) {
  const [result, setResult] = useState<{ raw: string; ok: boolean; text: string } | null>(null)
  const large = raw.length >= LARGE_TEXT
  useEffect(() => {
    if (!large) { setResult(null); return }
    const controller = new AbortController()
    void runJsonWorker({ action: 'format', text: raw, indent: 2 }, controller.signal).then(reply => {
      if (controller.signal.aborted) return
      setResult(reply?.action === 'format' ? { raw, ok: reply.ok, text: reply.text } : null)
    })
    return () => controller.abort()
  }, [large, raw])
  return useMemo(() => !large ? prettyJson(raw)
    : result?.raw === raw && result.ok ? result : { ok: false, text: raw }, [large, raw, result])
}

export function useLineMatches<T extends { text: string }>(rows: T[], keyword: string, length: number) {
  const [matches, setMatches] = useState<{ rows: T[]; keyword: string; hits: T[] } | null>(null)
  const background = !!keyword && length >= LARGE_TEXT
  useEffect(() => {
    if (!background) { setMatches(null); return }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const reply = await runJsonWorker({ action: 'search', keyword, rows: rows.map(row => row.text) }, controller.signal)
      if (controller.signal.aborted) return
      const hits = reply?.action === 'search' ? reply.indices.map(i => rows[i]!)
        : rows.filter(row => row.text.toLowerCase().includes(keyword))
      setMatches({ rows, keyword, hits })
    }, 120)
    return () => { clearTimeout(timer); controller.abort() }
  }, [rows, keyword, background])
  return useMemo(() => {
    if (!keyword) return rows
    if (!background) return rows.filter(row => row.text.toLowerCase().includes(keyword))
    return matches?.rows === rows && matches.keyword === keyword ? matches.hits : []
  }, [rows, keyword, background, matches])
}
