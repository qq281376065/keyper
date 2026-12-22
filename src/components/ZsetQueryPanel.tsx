import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import { DialogIcon } from '@/components/DialogIcon'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { timestampHint } from '@/components/valueViewer/TimestampHint'
import { useI18n } from '@/i18n'
import type { MsgKey } from '@shared/i18n'
import {
  ZSET_LOOKUP_NEIGHBORS_RADIUS,
  ZSET_QUERY_PAGE_SIZE,
} from '@shared/limits'
import type {
  ZsetEntry,
  ZsetMemberLookupResult,
  ZsetRangeQueryOptions,
  ZsetRangeQueryResult,
} from '@shared/types'
import { fmtLocal, localParts, offsetText, pad, unixMillis } from '@/utils/timestamp'
import {
  computeZsetTimeBoundaries,
  formatLocalDateTimeInput,
  formatZsetBoundNotation,
  isValidZsetNumericRange,
  localDayRange,
  type ZsetTimeUnit,
} from '@/utils/zsetRange'

export type ZsetQueryMode = 'exact' | 'range'
type RangeKind = 'numeric' | 'time'

interface ZsetQueryPanelProps {
  connectionId: string
  db: number
  keyName: string
  mode: ZsetQueryMode
  /** 进入面板时沿用未裁剪的原筛选词，不将后续输入写回列表。 */
  initialMember?: string
  onExit: () => void
}

interface RangeSnapshot {
  kind: RangeKind
  unit?: ZsetTimeUnit
  min: string
  max: string
  minInclusive: boolean
  maxInclusive: boolean
  notation: string
  timezone?: string
  timeStart?: string
  timeEnd?: string
}

type ExactState =
  | { phase: 'idle' }
  | { phase: 'loading'; member: string }
  | {
      phase: 'ready'
      result: ZsetMemberLookupResult
      showNeighbors?: boolean
      neighborsLoading?: boolean
      neighborsError?: string
    }
  | { phase: 'error'; member: string; message: string }

type RangeState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; result: ZsetRangeQueryResult; last: RangeSnapshot }
  | { phase: 'error'; message: string }

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failureKey(status: string): MsgKey {
  switch (status) {
    case 'key-missing':
      return 'zsetQuery.statusKeyMissing'
    case 'wrong-type':
      return 'zsetQuery.statusWrongType'
    case 'permission':
      return 'zsetQuery.statusPermission'
    case 'timeout':
      return 'zsetQuery.statusTimeout'
    default:
      return 'zsetQuery.statusError'
  }
}

/**
 * ZSet 全局查询面板：与「筛选已加载」完全分开。
 *
 * 精确查成员用 ZSCORE + ZREVRANK（服务端不遍历集合），范围查询用 ZCOUNT 统计 +
 * 服务端分段读取当前页。切换连接/库/键/时间单位/范围类型时递增请求序号并清空旧结果，
 * 慢请求回来也不会覆盖新查询；退出面板由父组件恢复原筛选词与滚动位置。
 */
export function ZsetQueryPanel({ connectionId, db, keyName, mode, initialMember = '', onExit }: ZsetQueryPanelProps) {
  const { t } = useI18n()

  const lookupSeq = useRef(0)
  const rangeSeq = useRef(0)

  /* ------------------------------------------------------------ 精确查成员 */
  const [memberInput, setMemberInput] = useState(initialMember)
  const [exactState, setExactState] = useState<ExactState>({ phase: 'idle' })
  const lookupBusy = exactState.phase === 'loading' ||
    (exactState.phase === 'ready' && exactState.neighborsLoading === true)
  const canLookup = !!connectionId && keyName !== '' && !lookupBusy

  /* ------------------------------------------------------------ 按范围查询 */
  const initialToday = useMemo(() => localDayRange(new Date()), [])
  const [rangeKind, setRangeKind] = useState<RangeKind>('numeric')
  const [numericMin, setNumericMin] = useState('')
  const [numericMax, setNumericMax] = useState('')
  const [numericMinInclusive, setNumericMinInclusive] = useState(true)
  const [numericMaxInclusive, setNumericMaxInclusive] = useState(true)
  const [timeUnit, setTimeUnit] = useState<ZsetTimeUnit | ''>('')
  const [timeStart, setTimeStart] = useState(formatLocalDateTimeInput(initialToday.startMs))
  const [timeEnd, setTimeEnd] = useState(formatLocalDateTimeInput(initialToday.endMs))
  const [timeMinInclusive, setTimeMinInclusive] = useState(true)
  const [timeMaxInclusive, setTimeMaxInclusive] = useState(false)
  const [rangeState, setRangeState] = useState<RangeState>({ phase: 'idle' })
  const [moreLoading, setMoreLoading] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)

  /* 切换连接 / 库 / 键 / 查询类型：清掉旧结果并让在途慢请求失效 */
  useEffect(() => {
    lookupSeq.current += 1
    rangeSeq.current += 1
    setExactState({ phase: 'idle' })
    setRangeState({ phase: 'idle' })
    setMoreLoading(false)
    setMoreError(null)
  }, [connectionId, db, keyName, mode])

  useEffect(
    () => () => {
      lookupSeq.current += 1
      rangeSeq.current += 1
    },
    [],
  )

  const timeResult = useMemo(() => {
    if (!timeUnit) return null
    return computeZsetTimeBoundaries(timeStart, timeEnd, timeUnit)
  }, [timeStart, timeEnd, timeUnit])

  const numericValid = isValidZsetNumericRange(numericMin, numericMax)
  const timeValid = !!timeUnit && !!timeResult?.ok
  const rangeCanQuery =
    !!connectionId &&
    keyName !== '' &&
    rangeState.phase !== 'loading' &&
    (rangeKind === 'numeric' ? numericValid : timeValid)

  function unitLabel(unit: ZsetTimeUnit | '') {
    return unit === 's' ? t('zsetQuery.timeUnitSeconds') : unit === 'ms' ? t('zsetQuery.timeUnitMilliseconds') : ''
  }

  function clearRangeResult() {
    rangeSeq.current += 1
    setRangeState({ phase: 'idle' })
    setMoreLoading(false)
    setMoreError(null)
  }

  function chooseRangeKind(next: RangeKind) {
    if (next === rangeKind) return
    clearRangeResult()
    setRangeKind(next)
  }

  function chooseTimeUnit(next: ZsetTimeUnit) {
    if (next === timeUnit) return
    // R04.5：切换单位必须清理旧结果，并让旧单位下尚未返回的请求失效
    clearRangeResult()
    setTimeUnit(next)
  }

  function applyToday() {
    const range = localDayRange(new Date())
    clearRangeResult()
    setTimeStart(formatLocalDateTimeInput(range.startMs))
    setTimeEnd(formatLocalDateTimeInput(range.endMs))
    setTimeMinInclusive(true)
    setTimeMaxInclusive(false)
  }

  /* ------------------------------------------------------------ 精确查询动作 */
  function changeMember(next: string) {
    // 修改输入即作废旧结果，也包括尚未返回的附近成员请求。
    lookupSeq.current += 1
    setMemberInput(next)
    setExactState({ phase: 'idle' })
  }

  async function runLookup(member: string, options?: { neighbors?: boolean }) {
    if (!canLookup) return
    const seq = ++lookupSeq.current
    if (options?.neighbors) {
      setExactState((prev) =>
        prev.phase === 'ready' ? { ...prev, neighborsLoading: true, neighborsError: undefined } : prev,
      )
    } else {
      setExactState({ phase: 'loading', member })
    }
    try {
      const res = await api.redis.zsetLookup(
        connectionId,
        keyName,
        member,
        options?.neighbors ? { db, neighborsRadius: ZSET_LOOKUP_NEIGHBORS_RADIUS } : { db },
      )
      if (seq !== lookupSeq.current) return
      if (!res.ok) throw new Error(res.error)
      const data = res.data
      // 附近列表需要额外的读取权限。失败时保留上一次成功查询的分数与读取时间。
      if (options?.neighbors && ['permission', 'timeout', 'error'].includes(data.status)) {
        setExactState((prev) =>
          prev.phase === 'ready'
            ? { ...prev, neighborsLoading: false, neighborsError: t(failureKey(data.status)) }
            : prev,
        )
        return
      }
      setExactState({
        phase: 'ready',
        result: data,
        showNeighbors: !!options?.neighbors && data.status === 'found' && !!data.neighbors,
      })
    } catch (error) {
      if (seq !== lookupSeq.current) return
      if (options?.neighbors) {
        setExactState((prev) =>
          prev.phase === 'ready'
            ? { ...prev, neighborsLoading: false, neighborsError: t('zsetQuery.transportError', { message: errorText(error) }) }
            : prev,
        )
      } else {
        setExactState({ phase: 'error', member, message: errorText(error) })
      }
    }
  }

  function toggleNeighbors() {
    if (exactState.phase !== 'ready' || exactState.result.status !== 'found') return
    if (exactState.showNeighbors) {
      setExactState({ ...exactState, showNeighbors: false })
      return
    }
    if (exactState.result.neighbors) {
      setExactState({ ...exactState, showNeighbors: true, neighborsError: undefined })
      return
    }
    void runLookup(exactState.result.member, { neighbors: true })
  }

  /* ------------------------------------------------------------ 范围查询动作 */
  function buildRangeSnapshot(): RangeSnapshot | null {
    if (rangeKind === 'numeric') {
      if (!isValidZsetNumericRange(numericMin, numericMax)) return null
      const min = numericMin.trim()
      const max = numericMax.trim()
      return {
        kind: 'numeric',
        min,
        max,
        minInclusive: numericMinInclusive,
        maxInclusive: numericMaxInclusive,
        notation: formatZsetBoundNotation(min, max, numericMinInclusive, numericMaxInclusive),
      }
    }
    if (!timeUnit) return null
    const computed = computeZsetTimeBoundaries(timeStart, timeEnd, timeUnit)
    if (!computed.ok || computed.startValue == null || computed.endValue == null) return null
    return {
      kind: 'time',
      unit: timeUnit,
      min: computed.startValue,
      max: computed.endValue,
      minInclusive: timeMinInclusive,
      maxInclusive: timeMaxInclusive,
      notation: formatZsetBoundNotation(
        computed.startValue,
        computed.endValue,
        timeMinInclusive,
        timeMaxInclusive,
      ),
      timezone: computed.timezoneLabel,
      timeStart,
      timeEnd,
    }
  }

  async function runRange() {
    if (!connectionId || !keyName) return
    const snapshot = buildRangeSnapshot()
    if (!snapshot) return
    const options: ZsetRangeQueryOptions = {
      min: snapshot.min,
      max: snapshot.max,
      minInclusive: snapshot.minInclusive,
      maxInclusive: snapshot.maxInclusive,
      order: 'desc',
      offset: 0,
      limit: ZSET_QUERY_PAGE_SIZE,
    }
    const seq = ++rangeSeq.current
    setRangeState({ phase: 'loading' })
    setMoreLoading(false)
    setMoreError(null)
    try {
      const res = await api.redis.zsetRange(connectionId, keyName, options)
      if (seq !== rangeSeq.current) return
      if (!res.ok) {
        setRangeState({ phase: 'error', message: res.error })
        return
      }
      setRangeState({ phase: 'ready', result: res.data, last: snapshot })
    } catch (error) {
      if (seq !== rangeSeq.current) return
      setRangeState({ phase: 'error', message: errorText(error) })
    }
  }

  async function loadMoreRange() {
    if (!connectionId || !keyName || rangeState.phase !== 'ready') return
    const { result, last } = rangeState
    if (result.status !== 'ok' || result.nextOffset == null || moreLoading) return
    const seq = ++rangeSeq.current
    setMoreLoading(true)
    setMoreError(null)
    try {
      const res = await api.redis.zsetRange(connectionId, keyName, {
        min: last.min,
        max: last.max,
        minInclusive: last.minInclusive,
        maxInclusive: last.maxInclusive,
        order: result.order,
        offset: result.nextOffset,
        limit: ZSET_QUERY_PAGE_SIZE,
      })
      if (seq !== rangeSeq.current) return
      if (!res.ok) {
        setMoreLoading(false)
        setMoreError(res.error)
        return
      }
      const next = res.data
      setMoreLoading(false)
      if (next.status !== 'ok') {
        setRangeState({ phase: 'ready', result: next, last })
        return
      }
      setRangeState((prev) => {
        if (prev.phase !== 'ready' || prev.result.status !== 'ok') return prev
        const previous = prev.result
        return {
          ...prev,
          result: {
            ...next,
            offset: previous.offset,
            entries: [...previous.entries, ...next.entries],
          },
        }
      })
    } catch (error) {
      if (seq !== rangeSeq.current) return
      setMoreLoading(false)
      setMoreError(errorText(error))
    }
  }

  /* ------------------------------------------------------------ 渲染辅助 */
  function rawMember(value: string) {
    if (value === '') {
      return <span className="zset-query-empty-member">{t('zsetQuery.emptyMember')}</span>
    }
    return <pre className="zset-query-raw mono">{value}</pre>
  }

  function rawScore(value: string) {
    return (
      <span className="zset-query-score-wrap">
        <pre className="zset-query-score mono">{value}</pre>
        {timestampHint(value)}
      </span>
    )
  }

  function failureDetail(message?: string) {
    if (!message) return null
    return <pre className="zset-query-detail mono">{message}</pre>
  }

  function renderExactResult(state: Extract<ExactState, { phase: 'ready' }>) {
    const { result } = state
    if (result.status === 'found') {
      const neighbors = result.neighbors ?? []
      const score = result.score ?? ''
      const ms = unixMillis(score)
      return (
        <section className="zset-query-card zset-query-result zset-query-exact-result" aria-live="polite">
          <div className="zset-query-result-head">
            <span>{t('zsetQuery.lookupResultTitle')}</span>
            <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
          </div>
          <dl className="zset-query-facts">
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldMember')}</dt>
              <dd>{rawMember(result.member)}</dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldRawScore')}</dt>
              <dd>{rawScore(score)}</dd>
            </div>
            {ms != null ? (
              <div className="zset-query-fact">
                <dt>{t('zsetQuery.scoreAsTime')}</dt>
                <dd className="mono">
                  {fmtLocal(ms)}{score.length === 13 ? `.${pad(ms % 1000, 3)}` : ''}
                  {' · '}{offsetText(localParts(ms).offset)}{' · Unix '}
                  {score.length === 13 ? t('toolbox.tsMs') : t('toolbox.tsSec')}
                </dd>
              </div>
            ) : null}
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldGlobalRank')}</dt>
              <dd className="mono">
                {t('zsetQuery.rankValue', { rank: result.rank ?? '-', total: result.total ?? 0 })}
              </dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldReadAt')}</dt>
              <dd className="mono zset-query-read-time">{fmtLocal(result.readAt)}</dd>
            </div>
          </dl>
          <div className="zset-query-card-actions">
            <button
              type="button"
              className="tool zset-query-neighbors-toggle"
              disabled={state.neighborsLoading === true}
              onClick={toggleNeighbors}
            >
              <DialogIcon name={state.showNeighbors ? 'collapse' : 'expand'} size={12} className="ti" />
              {state.neighborsLoading
                ? t('zsetQuery.loadingNeighbors')
                : state.showNeighbors
                  ? t('zsetQuery.collapseNeighbors')
                  : t('zsetQuery.expandNeighbors')}
            </button>
          </div>
          {state.neighborsError ? (
            <p className="zset-query-invalid" role="alert">
              {state.neighborsError}
            </p>
          ) : null}
          {state.showNeighbors && neighbors.length > 0 ? (
            <div className="zset-query-neighbors">
              <div className="zset-query-subhead">{t('zsetQuery.neighborsTitle')}</div>
              <ul className="zset-query-neighbor-list">
                {neighbors.map((entry: ZsetEntry) => {
                  const isTarget =
                    entry.rank === result.rank && entry.member === result.member && !entry.memberLossy
                  return (
                    <li
                      key={`${entry.rank ?? 'x'}-${entry.member}`}
                      className={`zset-query-neighbor-row${isTarget ? ' is-target' : ''}`}
                    >
                      <span className="zset-query-neighbor-rank mono">#{entry.rank ?? '-'}</span>
                      <span className="zset-query-neighbor-member">
                        {rawMember(entry.member)}
                        {entry.memberLossy ? (
                          <span className="zset-inline-tag">{t('valueViewer.readOnly')}</span>
                        ) : null}
                        {isTarget ? (
                          <span className="zset-query-target-tag">{t('zsetQuery.neighborsTargetTag')}</span>
                        ) : null}
                      </span>
                      <span className="zset-query-neighbor-score">{rawScore(entry.score)}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
        </section>
      )
    }

    if (result.status === 'missing') {
      return (
        <section className="zset-query-card zset-query-result zset-query-exact-result" aria-live="polite">
          <div className="zset-query-result-head">
            <span>{t('zsetQuery.lookupResultTitle')}</span>
            <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
          </div>
          <dl className="zset-query-facts">
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldMember')}</dt>
              <dd>{rawMember(result.member)}</dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldRawScore')}</dt>
              <dd className="zset-query-missing-value">—</dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldGlobalRank')}</dt>
              <dd className="mono">
                {t('zsetQuery.rankMissingValue', { total: result.total ?? 0 })}
              </dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldReadAt')}</dt>
              <dd className="mono zset-query-read-time">{fmtLocal(result.readAt)}</dd>
            </div>
          </dl>
          <p className="zset-query-note">{t('zsetQuery.statusMissingDetail', { total: result.total ?? 0 })}</p>
        </section>
      )
    }

    if (result.status === 'changed') {
      return (
        <section className="zset-query-card zset-query-result zset-query-exact-result" aria-live="polite">
          <div className="zset-query-result-head">
            <span>{t('zsetQuery.lookupResultTitle')}</span>
            <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
          </div>
          <dl className="zset-query-facts">
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldMember')}</dt>
              <dd>{rawMember(result.member)}</dd>
            </div>
          </dl>
          <p className="zset-query-note">{t('zsetQuery.statusChangedDetail')}</p>
          {failureDetail(result.message)}
          <div className="zset-query-meta mono">{t('zsetQuery.fieldReadAtValue', { time: fmtLocal(result.readAt) })}</div>
        </section>
      )
    }

    return (
      <section className="zset-query-card zset-query-result zset-query-exact-result" aria-live="polite">
        <div className="zset-query-result-head">
          <span>{t('zsetQuery.lookupResultTitle')}</span>
          <span className="zset-query-invalid" role="alert">{t(failureKey(result.status))}</span>
        </div>
        <dl className="zset-query-facts">
          <div className="zset-query-fact">
            <dt>{t('zsetQuery.fieldMember')}</dt>
            <dd>{rawMember(result.member)}</dd>
          </div>
        </dl>
        {failureDetail(result.message)}
        <div className="zset-query-meta mono">{t('zsetQuery.fieldReadAtValue', { time: fmtLocal(result.readAt) })}</div>
      </section>
    )
  }

  function rangeCriteriaText(last: RangeSnapshot): string {
    if (last.kind === 'numeric') {
      return t('zsetQuery.rangeCriteriaNumeric', { notation: last.notation })
    }
    return t('zsetQuery.rangeCriteriaTime', {
      unit: unitLabel(last.unit ?? ''),
      zone: last.timezone ?? '',
      notation: last.notation,
    })
  }

  function rangeResultSubtitle() {
    return (
      <p className="zset-query-result-subtitle">
        {t('zsetQuery.rangeDefaultNote', { count: ZSET_QUERY_PAGE_SIZE })}
      </p>
    )
  }

  function renderRangeResult(state: Extract<RangeState, { phase: 'ready' }>) {
    const { result, last } = state
    if (result.status !== 'ok') {
      return (
        <section className="zset-query-card zset-query-result zset-query-range-result" aria-live="polite">
          <div className="zset-query-result-head">
            <span>{t('zsetQuery.rangeResultTitle')}</span>
            <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
          </div>
          {rangeResultSubtitle()}
          <dl className="zset-query-facts">
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldQueryCriteria')}</dt>
              <dd>{rangeCriteriaText(last)}</dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldMatchSummary')}</dt>
              <dd>{t(failureKey(result.status))}</dd>
            </div>
            <div className="zset-query-fact">
              <dt>{t('zsetQuery.fieldReadAt')}</dt>
              <dd className="mono zset-query-read-time">{fmtLocal(result.readAt)}</dd>
            </div>
          </dl>
          {failureDetail(result.message)}
        </section>
      )
    }

    const shown = result.entries.length
    const from = shown > 0 ? result.offset + 1 : 0
    const to = result.offset + shown
    const remaining = Math.max(result.total - to, 0)
    const nextCount = Math.min(ZSET_QUERY_PAGE_SIZE, remaining)
    const summary =
      result.total === 0
        ? t('zsetQuery.rangeSummaryZero')
        : t('zsetQuery.rangeSummary', { total: result.total, shown, from, to })
    return (
      <section className="zset-query-card zset-query-result zset-query-range-result" aria-live="polite">
        <div className="zset-query-result-head">
          <span>{t('zsetQuery.rangeResultTitle')}</span>
          <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
        </div>
        {rangeResultSubtitle()}
        <dl className="zset-query-facts">
          <div className="zset-query-fact">
            <dt>{t('zsetQuery.fieldQueryCriteria')}</dt>
            <dd>{rangeCriteriaText(last)}</dd>
          </div>
          <div className="zset-query-fact">
            <dt>{t('zsetQuery.fieldMatchSummary')}</dt>
            <dd>{summary}</dd>
          </div>
          <div className="zset-query-fact">
            <dt>{t('zsetQuery.fieldReadAt')}</dt>
            <dd className="mono zset-query-read-time">{fmtLocal(result.readAt)}</dd>
          </div>
        </dl>
        <div className="zset-query-range-list-block">
          <div className="zset-query-subhead">{t('zsetQuery.rangeOrderDesc')}</div>
          {result.entries.length > 0 ? (
            <div className="zset-query-range-table">
              <div className="zset-query-range-head">
                <span>{t('zsetQuery.rangeResultColumnIndex')}</span>
                <span>{t('zsetQuery.rangeResultColumnMember')}</span>
                <span className="zset-query-score-head">{t('zsetQuery.rangeResultColumnScore')}</span>
              </div>
              <ul className="zset-query-range-list">
                {result.entries.map((entry, index) => (
                  <li key={`${result.offset + index}-${entry.member}`} className="zset-query-range-row">
                    <span className="zset-query-range-index mono">{result.offset + index + 1}</span>
                    <span className="zset-query-range-member">{rawMember(entry.member)}</span>
                    <span className="zset-query-range-score">{rawScore(entry.score)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="zset-query-empty-state">{t('zsetQuery.rangeNoMatch')}</p>
          )}
        </div>
        {moreError ? (
          <p className="zset-query-invalid" role="alert">
            {t('zsetQuery.transportError', { message: moreError })}
          </p>
        ) : null}
        <div className="zset-query-card-actions">
          {result.nextOffset != null ? (
            <button
              type="button"
              className="tool primary zset-query-load-more"
              disabled={moreLoading}
              onClick={() => void loadMoreRange()}
            >
              {moreLoading
                ? t('zsetQuery.rangeLoadingMore')
                : t('zsetQuery.rangeLoadMore', { count: nextCount })}
            </button>
          ) : (
            <span className="zset-query-note">{t('zsetQuery.rangeLoadedAll')}</span>
          )}
        </div>
      </section>
    )
  }

  const currentZone = offsetText(
    localParts(timeResult && timeResult.startMs != null ? timeResult.startMs : Date.now()).offset,
  )
  const timePreviewZone =
    timeUnit && timeResult?.ok ? timeResult.timezoneLabel ?? currentZone : currentZone

  return (
    <div className="s-zset-query zset-query-panel" data-query-mode={mode}>
      <div className="zset-query-head">
        <div className="zset-query-title">
          <DialogIcon name="search" size={13} className="ti" />
          <span>{mode === 'exact' ? t('zsetQuery.exactTab') : t('zsetQuery.rangeTab')}</span>
          {mode === 'exact' ? <span className="zset-query-meta mono">DB {db}</span> : null}
          <span className="zset-query-key mono">{keyName}</span>
        </div>
        <span className="zset-query-head-hint">{t('zsetQuery.panelHint')}</span>
        <span className="spacer" />
        <button type="button" className="tool zset-query-exit" onClick={onExit}>
          <DialogIcon name="close" size={12} className="ti" />
          {t('zsetQuery.exit')}
        </button>
      </div>

      <div className="zset-query-body">
        {mode === 'exact' ? (
          <>
            <div className="zset-query-controls">
              <label className="zset-query-member-field">
                <span className="zset-query-label">{t('zsetQuery.memberLabel')}</span>
                <textarea
                  className="zset-query-member-input mono"
                  rows={3}
                  autoFocus
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  value={memberInput}
                  spellCheck={false}
                  placeholder={t('zsetQuery.memberPlaceholder')}
                  onChange={(event) => changeMember(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    event.stopPropagation()
                    if (!event.repeat) void runLookup(memberInput)
                  }}
                />
              </label>
              <div className="zset-query-actions">
                <button
                  type="button"
                  className="tool primary zset-query-submit"
                  disabled={!canLookup}
                  onClick={() => void runLookup(memberInput)}
                >
                  <DialogIcon name="search" size={12} className="ti" />
                  {exactState.phase === 'loading'
                    ? t('zsetQuery.lookingUp')
                    : exactState.phase === 'ready' || exactState.phase === 'error'
                      ? t('zsetQuery.lookupAgain')
                      : t('zsetQuery.lookupAction')}
                </button>
                <kbd className="zset-query-meta mono">{/Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'}+Enter</kbd>
              </div>
              {!connectionId ? (
                <p className="zset-query-invalid" role="alert">
                  {t('zsetQuery.connectionMissing')}
                </p>
              ) : null}
            </div>

            {exactState.phase === 'idle' ? (
              <div className="zset-query-idle">{t('zsetQuery.lookupIdle')}</div>
            ) : exactState.phase === 'loading' ? (
              <div className="zset-query-loading">{t('zsetQuery.lookingUp')}</div>
            ) : exactState.phase === 'error' ? (
              <section className="zset-query-card zset-query-result" aria-live="polite">
                <div className="zset-query-result-head">
                  <span>{t('zsetQuery.lookupResultTitle')}</span>
                  <span className="zset-query-invalid">{t('zsetQuery.statusError')}</span>
                </div>
                <dl className="zset-query-facts">
                  <div className="zset-query-fact">
                    <dt>{t('zsetQuery.fieldMember')}</dt>
                    <dd>{rawMember(exactState.member)}</dd>
                  </div>
                </dl>
                <p className="zset-query-invalid" role="alert">
                  {t('zsetQuery.transportError', { message: exactState.message })}
                </p>
              </section>
            ) : (
              renderExactResult(exactState)
            )}
          </>
        ) : (
          <>
            <div className="zset-query-controls">
              <div className="zset-query-row zset-query-kind-row">
                <div className="zset-query-field zset-query-kind-field">
                  <span className="zset-query-label">{t('zsetQuery.rangeKindLabel')}</span>
                  <div className="zset-query-seg" role="group" aria-label={t('zsetQuery.rangeKindLabel')}>
                    <button
                      type="button"
                      className={`zset-query-seg-btn${rangeKind === 'numeric' ? ' on' : ''}`}
                      aria-pressed={rangeKind === 'numeric'}
                      onClick={() => chooseRangeKind('numeric')}
                    >
                      {t('zsetQuery.rangeKindNumeric')}
                    </button>
                    <button
                      type="button"
                      className={`zset-query-seg-btn${rangeKind === 'time' ? ' on' : ''}`}
                      aria-pressed={rangeKind === 'time'}
                      onClick={() => chooseRangeKind('time')}
                    >
                      {t('zsetQuery.rangeKindTime')}
                    </button>
                  </div>
                </div>
                {rangeKind === 'time' ? (
                  <div className="zset-query-field zset-query-unit-group">
                    <span className="zset-query-label">{t('zsetQuery.timeUnitLabel')}</span>
                    <div className="zset-query-seg" role="group" aria-label={t('zsetQuery.timeUnitLabel')}>
                      <button
                        type="button"
                        className={`zset-query-seg-btn zset-query-unit-btn${timeUnit === 's' ? ' on' : ''}`}
                        aria-pressed={timeUnit === 's'}
                        onClick={() => chooseTimeUnit('s')}
                      >
                        {t('zsetQuery.timeUnitSeconds')}
                      </button>
                      <button
                        type="button"
                        className={`zset-query-seg-btn zset-query-unit-btn${timeUnit === 'ms' ? ' on' : ''}`}
                        aria-pressed={timeUnit === 'ms'}
                        onClick={() => chooseTimeUnit('ms')}
                      >
                        {t('zsetQuery.timeUnitMilliseconds')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {rangeKind === 'numeric' ? (
                <>
                  <div className="zset-query-row zset-query-range-fields">
                    <label className="zset-query-field">
                      <span className="zset-query-label">{t('zsetQuery.numericMin')}</span>
                      <input
                        className="zset-query-input mono zset-query-numeric-min"
                        value={numericMin}
                        placeholder={t('zsetQuery.boundPlaceholderMin')}
                        spellCheck={false}
                        onChange={(event) => setNumericMin(event.target.value)}
                      />
                    </label>
                    <label className="zset-query-field">
                      <span className="zset-query-label">{t('zsetQuery.numericMax')}</span>
                      <input
                        className="zset-query-input mono zset-query-numeric-max"
                        value={numericMax}
                        placeholder={t('zsetQuery.boundPlaceholderMax')}
                        spellCheck={false}
                        onChange={(event) => setNumericMax(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="zset-query-row zset-query-range-checks">
                    <label className="zset-query-check">
                      <input
                        type="checkbox"
                        checked={numericMinInclusive}
                        onChange={(event) => setNumericMinInclusive(event.target.checked)}
                      />
                      {t('zsetQuery.includeMin')}
                    </label>
                    <label className="zset-query-check">
                      <input
                        type="checkbox"
                        checked={numericMaxInclusive}
                        onChange={(event) => setNumericMaxInclusive(event.target.checked)}
                      />
                      {t('zsetQuery.includeMax')}
                    </label>
                  </div>
                  <p className="zset-query-note">{t('zsetQuery.numericHint')}</p>
                  <p className="zset-query-preview mono">
                    {t('zsetQuery.numericBoundary', {
                      notation: formatZsetBoundNotation(
                        numericMin,
                        numericMax,
                        numericMinInclusive,
                        numericMaxInclusive,
                      ),
                    })}
                  </p>
                  {!numericValid ? (
                    <p className="zset-query-invalid" role="alert">
                      {t('zsetQuery.numericInvalid')}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="zset-query-time-fields">
                    <div className="zset-query-time-pickers">
                      <label className="zset-query-field">
                        <span className="zset-query-label">{t('zsetQuery.startTimeLabel')}</span>
                        <DateTimePicker
                          mode="datetime"
                          withSeconds
                          className="zset-query-input mono zset-query-time-start"
                          ariaLabel={t('zsetQuery.startTimeLabel')}
                          value={timeStart}
                          onChange={setTimeStart}
                        />
                      </label>
                      <label className="zset-query-field">
                        <span className="zset-query-label">{t('zsetQuery.endTimeLabel')}</span>
                        <DateTimePicker
                          mode="datetime"
                          withSeconds
                          className="zset-query-input mono zset-query-time-end"
                          ariaLabel={t('zsetQuery.endTimeLabel')}
                          value={timeEnd}
                          onChange={setTimeEnd}
                        />
                      </label>
                    </div>
                    <div className="zset-query-time-foot">
                      <button type="button" className="tool zset-query-today" onClick={applyToday}>
                        <DialogIcon name="clock" size={12} className="ti" />
                        {t('zsetQuery.today')}
                      </button>
                      <span className="zset-query-time-foot-checks">
                        <label className="zset-query-check">
                          <input
                            type="checkbox"
                            checked={timeMinInclusive}
                            onChange={(event) => setTimeMinInclusive(event.target.checked)}
                          />
                          {t('zsetQuery.includeMin')}
                        </label>
                        <label className="zset-query-check">
                          <input
                            type="checkbox"
                            checked={timeMaxInclusive}
                            onChange={(event) => setTimeMaxInclusive(event.target.checked)}
                          />
                          {t('zsetQuery.includeMax')}
                        </label>
                      </span>
                    </div>
                  </div>
                  <div className="zset-query-preview">
                    <div>{t('zsetQuery.timeTimezone', { zone: timePreviewZone })}</div>
                    {!timeUnit ? (
                      <div className="zset-query-note">{t('zsetQuery.timeUnitPrompt')}</div>
                    ) : timeResult?.ok ? (
                      <div className="mono">
                        {t('zsetQuery.timeBoundaryUnit', {
                          unit: unitLabel(timeUnit),
                          notation: formatZsetBoundNotation(
                            timeResult.startValue ?? '',
                            timeResult.endValue ?? '',
                            timeMinInclusive,
                            timeMaxInclusive,
                          ),
                        })}
                      </div>
                    ) : (
                      <div className="zset-query-invalid" role="alert">
                        {timeResult?.error === 'parse'
                          ? t('zsetQuery.timeParseError')
                          : t('zsetQuery.timeInvalid')}
                      </div>
                    )}
                  </div>
                  <p className="zset-query-note">{t('zsetQuery.timeHint')}</p>
                </>
              )}

              <div className="zset-query-actions">
                <button
                  type="button"
                  className="tool primary zset-query-submit zset-query-range-submit"
                  disabled={!rangeCanQuery}
                  onClick={() => void runRange()}
                >
                  <DialogIcon name="search" size={12} className="ti" />
                  {rangeState.phase === 'loading'
                    ? t('zsetQuery.ranging')
                    : rangeState.phase !== 'idle'
                      ? t('zsetQuery.rangeAgain')
                      : t('zsetQuery.rangeAction')}
                </button>
              </div>
              {!connectionId ? (
                <p className="zset-query-invalid" role="alert">
                  {t('zsetQuery.connectionMissing')}
                </p>
              ) : null}
            </div>

            {rangeState.phase === 'idle' ? (
              <div className="zset-query-idle">{t('zsetQuery.rangeIdle')}</div>
            ) : rangeState.phase === 'loading' ? (
              <div className="zset-query-loading">{t('zsetQuery.ranging')}</div>
            ) : rangeState.phase === 'error' ? (
              <section className="zset-query-card zset-query-result" aria-live="polite">
                <div className="zset-query-result-head">
                  <span>{t('zsetQuery.rangeResultTitle')}</span>
                  <span className="zset-query-result-hint">{t('zsetQuery.requeryHint')}</span>
                </div>
                {rangeResultSubtitle()}
                <p className="zset-query-invalid" role="alert">
                  {t('zsetQuery.transportError', { message: rangeState.message })}
                </p>
              </section>
            ) : (
              renderRangeResult(rangeState)
            )}
          </>
        )}
      </div>
    </div>
  )
}
