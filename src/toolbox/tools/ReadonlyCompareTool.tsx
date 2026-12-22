import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import { ConnectionEnvBadge } from '@/components/ConnectionEnvBadge'
import { DialogIcon } from '@/components/DialogIcon'
import { EngineTag } from '@/components/EngineTag'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import type { MsgKey } from '@/i18n'
import { COMPARE_JSON_DIFF_MAX, compareSnapshots } from '@shared/compare'
import { COMPARE_HASH_MAX_FIELDS, VALUE_STRING_MAX_BYTES } from '@shared/limits'
import type {
  CompareDifferenceKind,
  CompareFieldDiff,
  CompareJsonDiff,
  CompareReadTarget,
  CompareResult,
  CompareSnapshot,
  CompareSourceInfo,
  CompareUnknownReason,
  CompareValueKind,
  RedisConnectionConfig,
} from '@shared/types'
import { globalHolder, type ConnectionItem } from '@/store/global'
import { useObservable } from '@/store/subscription'
import './readonlyCompare.css'

const PREVIEW_CHARS = 500

const FINDING_KEYS: Record<CompareDifferenceKind, MsgKey> = {
  existence: 'compare.findingExistence',
  type: 'compare.findingType',
  content: 'compare.findingContent',
  ttl: 'compare.findingTtl',
  meta: 'compare.findingMeta',
}

const UNKNOWN_REASON_KEYS: Record<CompareUnknownReason, MsgKey> = {
  'left-error': 'compare.reasonLeftError',
  'right-error': 'compare.reasonRightError',
  'left-incomplete': 'compare.reasonLeftIncomplete',
  'right-incomplete': 'compare.reasonRightIncomplete',
  'left-unsupported': 'compare.reasonLeftUnsupported',
  'right-unsupported': 'compare.reasonRightUnsupported',
  'left-ttl-unknown': 'compare.reasonLeftTtlUnknown',
  'right-ttl-unknown': 'compare.reasonRightTtlUnknown',
}

const VALUE_KIND_KEYS: Record<CompareValueKind, MsgKey> = {
  string: 'compare.kindText',
  json: 'compare.kindJson',
  hash: 'compare.kindHash',
  'memcached-text': 'compare.kindText',
  'memcached-json': 'compare.kindJson',
  unsupported: 'compare.kindUnsupported',
}

const DIFF_STATE_KEYS: Record<CompareFieldDiff['state'], MsgKey> = {
  same: 'compare.diffStateSame',
  changed: 'compare.diffStateChanged',
  'only-left': 'compare.diffStateOnlyLeft',
  'only-right': 'compare.diffStateOnlyRight',
}

const JSON_STATE_KEYS: Record<CompareJsonDiff['state'], MsgKey> = {
  changed: 'compare.diffStateChanged',
  'only-left': 'compare.diffStateOnlyLeft',
  'only-right': 'compare.diffStateOnlyRight',
  'type-changed': 'compare.diffStateTypeChanged',
}

interface CompareRun {
  left: CompareSnapshot
  right: CompareSnapshot
  result: CompareResult
}

type Phase = 'idle' | 'loading' | 'done' | 'error'

export interface ReadonlyCompareToolProps {
  /** 测试 / 复用场景可注入连接清单；缺省订阅全局连接列表 */
  connections?: ConnectionItem[]
  /** 初始左侧连接；缺省取当前激活连接 */
  initialConnectionId?: string | null
  /** 页签隐藏标记（保留挂载，不重复初始化） */
  hidden?: boolean
}

function pad2(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

function formatReadAt(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad2(d.getMilliseconds(), 3)}`
}

function defaultDb(connection: ConnectionItem | undefined): string {
  if (!connection || connection.engine !== 'redis') return ''
  return String(connection.db ?? 0)
}

function pickInitialPair(
  connections: ConnectionItem[],
  initialConnectionId?: string | null,
): { leftId: string; rightId: string } {
  if (connections.length === 0) return { leftId: '', rightId: '' }
  const initial = connections.find((item) => item.id === initialConnectionId)
  const engine =
    initial?.engine ??
    (connections.some((item) => item.engine === 'redis') ? 'redis' : connections[0].engine)
  const group = connections.filter((item) => item.engine === engine)
  const left = initial && initial.engine === engine ? initial : group[0]
  if (!left) return { leftId: '', rightId: '' }
  const others = group.filter((item) => item.id !== left.id)
  const right =
    others.find((item) => item.environment && item.environment !== left.environment) ?? others[0]
  return { leftId: left.id, rightId: right?.id ?? '' }
}

function sourceOfConnection(conn: ConnectionItem, target: CompareReadTarget): CompareSourceInfo {
  const db =
    conn.engine === 'redis'
      ? typeof target.db === 'number'
        ? target.db
        : (conn as RedisConnectionConfig).db ?? 0
      : undefined
  return {
    connectionId: conn.id,
    connectionName: conn.name || `${conn.host}:${conn.port}`,
    engine: conn.engine,
    ...(conn.environment ? { environment: conn.environment } : {}),
    readOnlyProtected: conn.readOnlyProtected === true,
    host: conn.host,
    port: conn.port,
    ...(db !== undefined ? { db } : {}),
  }
}

function errorSnapshot(
  conn: ConnectionItem | undefined,
  target: CompareReadTarget,
  message: string,
): CompareSnapshot {
  const source: CompareSourceInfo = conn
    ? sourceOfConnection(conn, target)
    : {
        connectionId: target.connectionId,
        connectionName: target.connectionId,
        engine: 'redis',
        readOnlyProtected: false,
        host: '',
        port: 0,
      }
  return {
    source,
    key: target.key,
    readAt: Date.now(),
    status: 'error',
    error: message,
    completeness: 'unknown',
    completenessReason: 'error',
    value: null,
  }
}

function ttlText(
  snapshot: CompareSnapshot,
  t: (key: MsgKey, vars?: Record<string, string | number>) => string,
): string {
  if (snapshot.status !== 'found') return t('compare.missingValue')
  if (snapshot.ttl === undefined) return t('compare.ttlUnknown')
  if (snapshot.ttl === -1) return t('compare.ttlPermanent')
  return t('compare.ttlSeconds', { seconds: snapshot.ttl })
}

function completenessText(snapshot: CompareSnapshot, t: (key: MsgKey, vars?: Record<string, string | number>) => string): string {
  if (snapshot.completeness === 'complete') return t('compare.complete')
  if (snapshot.completenessReason === 'size-limit') {
    return t('compare.partialSizeLimit', { mb: Math.round(VALUE_STRING_MAX_BYTES / 1024 / 1024) })
  }
  if (snapshot.completenessReason === 'field-limit') {
    return t('compare.partialFieldLimit', { max: COMPARE_HASH_MAX_FIELDS })
  }
  if (snapshot.completenessReason === 'unsupported-type' || snapshot.valueKind === 'unsupported') {
    return t('compare.unsupportedType')
  }
  if (snapshot.completeness === 'unknown' || snapshot.completeness === 'partial') {
    return t('compare.incomplete')
  }
  return t('compare.complete')
}

function SourcePicker({
  side,
  connections,
  selectedId,
  dbValue,
  onConnectionChange,
  onDbChange,
}: {
  side: 'left' | 'right'
  connections: ConnectionItem[]
  selectedId: string
  dbValue: string
  onConnectionChange: (id: string) => void
  onDbChange: (value: string) => void
}) {
  const { t } = useI18n()
  const selected = connections.find((item) => item.id === selectedId)
  return (
    <div className={`cmp-source-card is-${side}`}>
      <div className="cmp-source-head">
        <span className="cmp-side-pill">{t(side === 'left' ? 'compare.leftSide' : 'compare.rightSide')}</span>
        {selected ? <EngineTag engine={selected.engine} /> : null}
        {selected ? (
          <ConnectionEnvBadge
            environment={selected.environment}
            readOnlyProtected={selected.readOnlyProtected}
          />
        ) : null}
      </div>
      <select
        className="cmp-select"
        aria-label={t(side === 'left' ? 'compare.leftSide' : 'compare.rightSide')}
        value={selectedId}
        onChange={(event) => onConnectionChange(event.target.value)}
      >
        <option value="">{t('compare.selectConnection')}</option>
        {connections.map((item) => (
          <option key={item.id} value={item.id}>
            {`${item.name || `${item.host}:${item.port}`} · ${item.host}:${item.port}`}
          </option>
        ))}
      </select>
      {selected ? (
        <div className="cmp-source-meta">
          <span className="mono">
            {selected.host}:{selected.port}
          </span>
          {selected.engine === 'redis' ? (
            <label className="cmp-db-field">
              <span>{t('compare.dbLabel')}</span>
              <input
                className="cmp-db-input mono"
                type="number"
                min={0}
                step={1}
                value={dbValue}
                aria-label={`${t(side === 'left' ? 'compare.leftSide' : 'compare.rightSide')} ${t('compare.dbLabel')}`}
                onChange={(event) => onDbChange(event.target.value)}
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function SnapCard({ side, snapshot }: { side: 'left' | 'right'; snapshot: CompareSnapshot }) {
  const { t } = useI18n()
  const label = t(side === 'left' ? 'compare.leftSide' : 'compare.rightSide')
  const kindLabel = snapshot.valueKind ? t(VALUE_KIND_KEYS[snapshot.valueKind]) : null
  const typeText =
    snapshot.status === 'found' && snapshot.dataType
      ? `${snapshot.dataType === 'memcached' ? 'Memcached' : snapshot.dataType}${kindLabel ? ` · ${kindLabel}` : ''}`
      : t('compare.missingValue')
  const statusText =
    snapshot.status === 'found'
      ? t('compare.statusFound')
      : snapshot.status === 'missing'
        ? t('compare.statusMissing')
        : t('compare.statusError')
  const sizeText =
    snapshot.size === undefined
      ? null
      : snapshot.valueKind === 'hash'
        ? t('compare.sizeFields', { count: snapshot.size })
        : t('compare.sizeBytes', { count: snapshot.size })
  const metaText = snapshot.meta
    ? [
        snapshot.meta.flags !== undefined
          ? t('compare.metaFlags', { flags: snapshot.meta.flags })
          : null,
        snapshot.meta.bytes !== undefined
          ? t('compare.metaBytes', { bytes: snapshot.meta.bytes })
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const stringValue = typeof snapshot.value === 'string' ? snapshot.value : null
  const preview = stringValue !== null ? stringValue.slice(0, PREVIEW_CHARS) : null
  const previewTruncated = stringValue !== null && stringValue.length > PREVIEW_CHARS

  return (
    <div className={`cmp-snap-card is-${side} is-${snapshot.status}`}>
      <div className="cmp-snap-head">
        <span className="cmp-side-pill">{label}</span>
        <span className="cmp-snap-name">{snapshot.source.connectionName}</span>
        <EngineTag engine={snapshot.source.engine} />
        <ConnectionEnvBadge
          environment={snapshot.source.environment}
          readOnlyProtected={snapshot.source.readOnlyProtected}
        />
      </div>
      <dl className="cmp-facts">
        <div className="cmp-fact">
          <dt>{t('compare.source')}</dt>
          <dd className="mono">
            {`${snapshot.source.connectionName} · ${snapshot.source.host}:${snapshot.source.port}${
              snapshot.source.db !== undefined ? ` / db${snapshot.source.db}` : ''
            }`}
          </dd>
        </div>
        <div className="cmp-fact">
          <dt>{t('compare.readAt')}</dt>
          <dd>
            <time className="mono" dateTime={new Date(snapshot.readAt).toISOString()}>
              {formatReadAt(snapshot.readAt)}
            </time>
          </dd>
        </div>
        <div className="cmp-fact">
          <dt>{t('compare.keyType')}</dt>
          <dd>{typeText}</dd>
        </div>
        <div className="cmp-fact">
          <dt>{t('compare.ttlLabel')}</dt>
          <dd className="mono">{ttlText(snapshot, t)}</dd>
        </div>
        <div className="cmp-fact">
          <dt>{t('compare.completeness')}</dt>
          <dd
            className={
              snapshot.completeness === 'complete' ? 'is-complete' : 'is-incomplete'
            }
          >
            {completenessText(snapshot, t)}
          </dd>
        </div>
        {sizeText ? (
          <div className="cmp-fact">
            <dt>{t('compare.sizeLabel')}</dt>
            <dd className="mono">{sizeText}</dd>
          </div>
        ) : null}
        {metaText ? (
          <div className="cmp-fact">
            <dt>{t('compare.metaLabel')}</dt>
            <dd className="mono">{metaText}</dd>
          </div>
        ) : null}
      </dl>
      {snapshot.status === 'error' && snapshot.error ? (
        <div className="cmp-snap-error">{snapshot.error}</div>
      ) : null}
      {snapshot.status === 'found' && preview !== null ? (
        <div className="cmp-snap-preview-wrap">
          <pre className="cmp-snap-preview mono">{preview}</pre>
          {previewTruncated ? (
            <p className="cmp-subnote">
              {t('compare.previewTruncated', { count: PREVIEW_CHARS })}
            </p>
          ) : null}
        </div>
      ) : null}
      {snapshot.status === 'found' && snapshot.valueKind === 'hash' ? (
        <div className="cmp-snap-hash">
          {t('compare.hashPreview', {
            loaded: snapshot.value && typeof snapshot.value === 'object' ? Object.keys(snapshot.value).length : 0,
          })}
        </div>
      ) : null}
      {snapshot.status === 'found' && snapshot.valueKind === 'unsupported' ? (
        <div className="cmp-snap-empty">{t('compare.noPreview')}</div>
      ) : null}
    </div>
  )
}

function VerdictBanner({ result }: { result: CompareResult }) {
  const { t } = useI18n()
  const verdictKey: MsgKey =
    result.verdict === 'same'
      ? 'compare.verdictSame'
      : result.verdict === 'different'
        ? 'compare.verdictDifferent'
        : result.verdict === 'both-missing'
          ? 'compare.verdictBothMissing'
          : 'compare.verdictUnknown'
  const summaryKey: MsgKey =
    result.verdict === 'same'
      ? 'compare.sameSummary'
      : result.verdict === 'different'
        ? 'compare.differentSummary'
        : result.verdict === 'both-missing'
          ? 'compare.bothMissingSummary'
          : 'compare.unknownSummary'
  const icon: 'check' | 'warning' | 'info' =
    result.verdict === 'same' ? 'check' : result.verdict === 'different' ? 'warning' : 'info'
  return (
    <div className={`cmp-verdict is-${result.verdict}`} role="status">
      <div className="cmp-verdict-icon">
        <DialogIcon name={icon} size={17} />
      </div>
      <div className="cmp-verdict-main">
        <div className="cmp-verdict-title">{t(verdictKey)}</div>
        <div className="cmp-verdict-sub">{t(summaryKey)}</div>
        {result.verdict === 'same' && result.jsonSemantic ? (
          <div className="cmp-verdict-note">{t('compare.jsonEqualSemantic')}</div>
        ) : null}
        {result.differences.length || result.reasons.length ? (
          <div className="cmp-findings">
            {result.differences.map((kind) => (
              <span key={kind} className="cmp-chip is-diff">
                {t(FINDING_KEYS[kind])}
              </span>
            ))}
            {result.reasons.map((reason) => (
              <span key={reason} className="cmp-chip is-unknown">
                {t(UNKNOWN_REASON_KEYS[reason])}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function JsonDiffTable({ result }: { result: CompareResult }) {
  const { t } = useI18n()
  const diffs = result.jsonDiffs
  if (!diffs || diffs.length === 0) return null
  return (
    <div className="cmp-detail-block">
      <h4 className="cmp-detail-title">{t('compare.jsonDiffsTitle')}</h4>
      <div className="cmp-table-wrap">
        <table className="cmp-table">
          <thead>
            <tr>
              <th>{t('compare.diffColPath')}</th>
              <th>{t('compare.diffColLeft')}</th>
              <th>{t('compare.diffColRight')}</th>
              <th>{t('compare.diffColState')}</th>
            </tr>
          </thead>
          <tbody>
            {diffs.map((item, index) => (
              <tr key={`${item.path}-${index}`} className={`is-${item.state}`}>
                <td className="mono">{item.path}</td>
                <td className="mono">{item.left ?? t('compare.missingValue')}</td>
                <td className="mono">{item.right ?? t('compare.missingValue')}</td>
                <td>{t(JSON_STATE_KEYS[item.state])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.jsonDiffsTruncated ? (
        <p className="cmp-subnote">
          {t('compare.jsonDiffsTruncated', { max: COMPARE_JSON_DIFF_MAX })}
        </p>
      ) : null}
    </div>
  )
}

function HashDiffTable({ fields }: { fields: CompareFieldDiff[] }) {
  const { t } = useI18n()
  const diffs = fields.filter((item) => item.state !== 'same')
  const sameCount = fields.length - diffs.length
  return (
    <div className="cmp-detail-block">
      <h4 className="cmp-detail-title">{t('compare.hashDiffsTitle')}</h4>
      {diffs.length === 0 ? (
        <p className="cmp-subnote">{t('compare.noFieldDiffs')}</p>
      ) : (
        <div className="cmp-table-wrap">
          <table className="cmp-table">
            <thead>
              <tr>
                <th>{t('compare.diffColField')}</th>
                <th>{t('compare.diffColLeft')}</th>
                <th>{t('compare.diffColRight')}</th>
                <th>{t('compare.diffColState')}</th>
              </tr>
            </thead>
            <tbody>
              {diffs.map((item) => (
                <tr key={item.field} className={`is-${item.state}`}>
                  <td className="mono">{item.field}</td>
                  <td className="mono">{item.left ?? t('compare.missingValue')}</td>
                  <td className="mono">{item.right ?? t('compare.missingValue')}</td>
                  <td>{t(DIFF_STATE_KEYS[item.state])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sameCount > 0 ? (
        <p className="cmp-subnote">{t('compare.hashEqualFields', { count: sameCount })}</p>
      ) : null}
    </div>
  )
}

function TextDiffBlock({ result }: { result: CompareResult }) {
  const { t } = useI18n()
  if (!result.text) return null
  const lines = result.lines
  return (
    <div className="cmp-detail-block">
      <h4 className="cmp-detail-title">{t('compare.textDiffTitle')}</h4>
      <p className="cmp-subnote">
        {t('compare.firstDiff', {
          left: result.text.leftLength,
          right: result.text.rightLength,
          offset: result.text.firstDiffAt,
        })}
      </p>
      {lines ? (
        <div className="cmp-lines">
          <div className="cmp-lines-head">
            <span>{t('compare.leftSide')}</span>
            <span>{t('compare.rightSide')}</span>
          </div>
          {lines.map((row, index) => (
            <div key={index} className={`cmp-line-row is-${row.kind}`}>
              <span className="cmp-line-no mono">{row.leftNo ?? ''}</span>
              <span className="cmp-line-text mono">{row.left ?? ''}</span>
              <span className="cmp-line-no mono">{row.rightNo ?? ''}</span>
              <span className="cmp-line-text mono">{row.right ?? ''}</span>
            </div>
          ))}
        </div>
      ) : null}
      {result.linesTruncated ? <p className="cmp-subnote">{t('compare.linesTruncated')}</p> : null}
    </div>
  )
}

function DiffDetails({ result }: { result: CompareResult }) {
  const { t } = useI18n()
  if (result.verdict === 'same' || result.verdict === 'both-missing') return null
  const hasJson = result.valueMode === 'json' && !!result.jsonDiffs?.length
  const hasHash = result.valueMode === 'hash' && !!result.fields?.length
  const hasText = result.valueMode === 'text' && !!result.text
  if (!hasJson && !hasHash && !hasText) return null
  const partialPreview =
    result.reasons.includes('left-incomplete') || result.reasons.includes('right-incomplete')
  return (
    <section className="cmp-details">
      <h3 className="cmp-section-title">{t('compare.detailsTitle')}</h3>
      {partialPreview ? <p className="cmp-partial-note">{t('compare.partialPreviewNote')}</p> : null}
      {hasJson ? <JsonDiffTable result={result} /> : null}
      {hasHash ? <HashDiffTable fields={result.fields!} /> : null}
      {hasText ? <TextDiffBlock result={result} /> : null}
    </section>
  )
}

export function ReadonlyCompareTool({
  connections: connectionsProp,
  initialConnectionId: initialConnectionIdProp,
}: ReadonlyCompareToolProps) {
  const { t } = useI18n()
  useObservable(globalHolder)
  const connections = connectionsProp ?? globalHolder.store.connections
  const initialConnectionId =
    initialConnectionIdProp !== undefined ? initialConnectionIdProp : globalHolder.store.activeId
  const initial = useMemo(
    () => pickInitialPair(connections, initialConnectionId),
    // 默认值只在打开时取一次，后续切换连接由用户控制
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const [leftId, setLeftId] = useState(initial.leftId)
  const [rightId, setRightId] = useState(initial.rightId)
  const [leftDb, setLeftDb] = useState(() =>
    defaultDb(connections.find((item) => item.id === initial.leftId)),
  )
  const [rightDb, setRightDb] = useState(() =>
    defaultDb(connections.find((item) => item.id === initial.rightId)),
  )
  const [keyInput, setKeyInput] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [run, setRun] = useState<CompareRun | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  const seqRef = useRef(0)

  useEffect(() => {
    return () => {
      seqRef.current += 1
    }
  }, [])

  const leftConn = connections.find((item) => item.id === leftId)
  const rightConn = connections.find((item) => item.id === rightId)
  const engine = leftConn?.engine ?? 'redis'
  const rightConnections = useMemo(
    () => connections.filter((item) => item.engine === engine),
    [connections, engine],
  )

  function resetRun(): void {
    seqRef.current += 1
    setPhase('idle')
    setRun(null)
    setRequestError(null)
  }

  // 连接列表异步加载或删除连接后，修正当前选择，避免停留在不存在的连接上
  useEffect(() => {
    if (connections.length === 0) return
    const currentLeft = connections.find((item) => item.id === leftId)
    if (!currentLeft) {
      const pair = pickInitialPair(connections, initialConnectionId)
      setLeftId(pair.leftId)
      setRightId(pair.rightId)
      setLeftDb(defaultDb(connections.find((item) => item.id === pair.leftId)))
      setRightDb(defaultDb(connections.find((item) => item.id === pair.rightId)))
      setFormError(null)
      resetRun()
      return
    }
    const currentRight = connections.find((item) => item.id === rightId)
    if (!currentRight || currentRight.engine !== currentLeft.engine) {
      const other =
        connections.find(
          (item) => item.engine === currentLeft.engine && item.id !== currentLeft.id,
        ) ?? connections.find((item) => item.engine === currentLeft.engine)
      setRightId(other?.id ?? '')
      setRightDb(defaultDb(other))
      setFormError(null)
      resetRun()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections, initialConnectionId, leftId, rightId])

  function changeLeft(id: string): void {
    const next = connections.find((item) => item.id === id)
    setLeftId(id)
    setLeftDb(defaultDb(next))
    if (next) {
      const currentRight = connections.find((item) => item.id === rightId)
      if (!currentRight || currentRight.engine !== next.engine) {
        const other =
          connections.find((item) => item.engine === next.engine && item.id !== id) ??
          connections.find((item) => item.engine === next.engine)
        setRightId(other?.id ?? '')
        setRightDb(defaultDb(other))
      }
    }
    setFormError(null)
    resetRun()
  }

  function changeRight(id: string): void {
    const next = connections.find((item) => item.id === id)
    setRightId(id)
    setRightDb(defaultDb(next))
    setFormError(null)
    resetRun()
  }

  function swapSides(): void {
    if (!leftId || !rightId) return
    setLeftId(rightId)
    setRightId(leftId)
    setLeftDb(rightDb)
    setRightDb(leftDb)
    setFormError(null)
    resetRun()
  }

  function changeKey(value: string): void {
    setKeyInput(value)
    setFormError(null)
    resetRun()
  }

  async function readSide(
    target: CompareReadTarget,
    conn: ConnectionItem,
  ): Promise<CompareSnapshot> {
    try {
      const res = await api.compare.read(target)
      if (res.ok) return res.data
      return errorSnapshot(
        conn,
        target,
        t('compare.sideReadFailed', { message: res.error || '' }),
      )
    } catch (error) {
      return errorSnapshot(
        conn,
        target,
        t('compare.sideReadFailed', {
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }

  async function runCompare(): Promise<void> {
    if (phase === 'loading') return
    if (keyInput.length === 0) {
      setFormError(t('compare.keyRequired'))
      return
    }
    if (!leftConn) {
      setFormError(t('compare.connectionNotFound', { name: leftId || '-' }))
      return
    }
    if (!rightConn) {
      setFormError(t('compare.needRight'))
      return
    }
    let leftDbNumber: number | undefined
    let rightDbNumber: number | undefined
    if (leftConn.engine === 'redis') {
      const parsed = Number(leftDb)
      if (!Number.isInteger(parsed) || parsed < 0 || leftDb.trim() === '') {
        setFormError(t('compare.invalidDb'))
        return
      }
      leftDbNumber = parsed
    }
    if (rightConn.engine === 'redis') {
      const parsed = Number(rightDb)
      if (!Number.isInteger(parsed) || parsed < 0 || rightDb.trim() === '') {
        setFormError(t('compare.invalidDb'))
        return
      }
      rightDbNumber = parsed
    }

    setFormError(null)
    setRequestError(null)
    const seq = ++seqRef.current
    setPhase('loading')
    setRun(null)
    try {
      const leftTarget: CompareReadTarget = {
        connectionId: leftConn.id,
        key: keyInput,
        ...(leftDbNumber !== undefined ? { db: leftDbNumber } : {}),
      }
      const rightTarget: CompareReadTarget = {
        connectionId: rightConn.id,
        key: keyInput,
        ...(rightDbNumber !== undefined ? { db: rightDbNumber } : {}),
      }
      const leftSnapshot = await readSide(leftTarget, leftConn)
      if (seqRef.current !== seq) return
      const rightSnapshot = await readSide(rightTarget, rightConn)
      if (seqRef.current !== seq) return
      const result = compareSnapshots(leftSnapshot, rightSnapshot)
      setRun({ left: leftSnapshot, right: rightSnapshot, result })
      setPhase('done')
    } catch (error) {
      if (seqRef.current !== seq) return
      setRequestError(
        t('compare.requestFailed', {
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      setPhase('error')
    }
  }

  const loading = phase === 'loading'

  return (
    <div className="tk-scroll">
      <div className="tk-wrap tk-rc-app s-readonly-compare">
        <aside className="tk-rc-shell tk-rc-side" aria-label={t('compare.title')}>
          <div className="tk-rc-face tk-rc-side-face">
            <div className="tk-rc-brand">
              <span className="tk-rc-mark" aria-hidden="true">
                <DialogIcon name="compare" size={20} />
              </span>
              <div className="tk-rc-brand-titles">
                <span className="tk-rc-kicker">READONLY COMPARE</span>
                <h1>{t('compare.title')}</h1>
              </div>
            </div>

            <p className="tk-rc-desc">{t('compare.description')}</p>

            <section className="cmp-query" aria-label={t('compare.title')}>
              <div className="cmp-source-grid">
                <SourcePicker
                  side="left"
                  connections={connections}
                  selectedId={leftId}
                  dbValue={leftDb}
                  onConnectionChange={changeLeft}
                  onDbChange={(value) => {
                    setLeftDb(value)
                    setFormError(null)
                    resetRun()
                  }}
                />
                <button
                  type="button"
                  className="cmp-swap"
                  disabled={!leftId || !rightId || loading}
                  aria-label={t('compare.swapSides')}
                  {...tipProps(t('compare.swapSides'))}
                  onClick={swapSides}
                >
                  <DialogIcon name="transfer" size={14} />
                </button>
                <SourcePicker
                  side="right"
                  connections={rightConnections}
                  selectedId={rightId}
                  dbValue={rightDb}
                  onConnectionChange={changeRight}
                  onDbChange={(value) => {
                    setRightDb(value)
                    setFormError(null)
                    resetRun()
                  }}
                />
              </div>
              <div className="cmp-key-row">
                <label className="cmp-label" htmlFor="cmp-key-input">
                  {t('compare.keyLabel')}
                </label>
                <input
                  id="cmp-key-input"
                  className="cmp-key-input mono"
                  value={keyInput}
                  placeholder={t('compare.keyPlaceholder')}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => changeKey(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void runCompare()
                    }
                  }}
                />
              </div>
              {formError ? (
                <div className="cmp-form-error" role="alert">
                  {formError}
                </div>
              ) : null}
            </section>

            <div className="cmp-readonly-bar">
              <DialogIcon name="shield" size={13} />
              <span>{t('compare.readonlyNotice')}</span>
            </div>

            <div className="tk-rc-run">
              <button
                type="button"
                className="tk-halo cmp-run-btn"
                disabled={loading}
                onClick={() => void runCompare()}
              >
                <span className="tk-halo-layer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tk-halo-face">
                  <DialogIcon
                    name={loading ? 'refresh' : 'compare'}
                    size={14}
                    className={loading ? 'cmp-spin' : undefined}
                  />
                  <span>{loading ? t('compare.comparing') : t('compare.compareAction')}</span>
                </span>
              </button>
            </div>

            <p className="cmp-hint">{t('compare.sameEngineHint')}</p>
          </div>
        </aside>

        <main className="tk-rc-main">
          <section className="tk-rc-shell tk-rc-card">
            <div className="tk-rc-face tk-rc-card-face">
              <header className="tk-rc-card-head">
                <span className="tk-rc-card-ic" aria-hidden="true">
                  <DialogIcon name="compare" size={16} />
                </span>
                <div className="tk-rc-card-titles">
                  <h2>{t('compare.resultTitle')}</h2>
                  <p>{t('compare.resultSubtitle')}</p>
                </div>
                <span className="tk-rc-badge">READONLY</span>
              </header>

              <div className="tk-rc-card-body">
                {phase === 'idle' ? (
                  <div className="cmp-state">
                    <span className="cmp-state-icon">
                      <DialogIcon name="compare" size={22} />
                    </span>
                    <div className="cmp-state-title">{t('compare.emptyTitle')}</div>
                    <p className="cmp-state-desc">{t('compare.emptyDesc')}</p>
                  </div>
                ) : null}

                {phase === 'loading' ? (
                  <div className="cmp-state cmp-loading" role="status">
                    <DialogIcon name="refresh" size={22} className="cmp-spin" />
                    <div className="cmp-state-title">{t('compare.loadingTitle')}</div>
                    <p className="cmp-state-desc">{t('compare.loadingDesc')}</p>
                  </div>
                ) : null}

                {phase === 'error' ? (
                  <div className="cmp-state cmp-error" role="alert">
                    <DialogIcon name="warning" size={22} />
                    <div className="cmp-state-title">
                      {requestError ?? t('compare.requestFailed', { message: '' })}
                    </div>
                  </div>
                ) : null}

                {phase === 'done' && run ? (
                  <div className="cmp-result">
                    <VerdictBanner result={run.result} />
                    <div className="cmp-snap-grid">
                      <SnapCard side="left" snapshot={run.left} />
                      <SnapCard side="right" snapshot={run.right} />
                    </div>
                    <DiffDetails result={run.result} />
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  )
}

export default ReadonlyCompareTool