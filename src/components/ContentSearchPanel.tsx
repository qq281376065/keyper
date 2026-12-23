import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import type { ContentSearchState } from '@/hooks/useContentSearch'
import { formatSearchElapsed } from '@/hooks/useContentSearch'
import { typeAbbr, typeLabel } from '@/utils/typeLabel'
import type {
  ContentSearchHit,
  ContentSearchScope,
  RedisValueType,
} from '@shared/types'

const ROW_H = 56
const OVERSCAN = 6

const TYPE_KEYS: Array<Exclude<RedisValueType, 'none'>> = [
  'string',
  'hash',
  'list',
  'set',
  'zset',
  'stream',
]

interface ContentSearchPanelProps {
  state: ContentSearchState
  draftPrefix: string
  draftKeyword: string
  draftScope: ContentSearchScope
  onDraftPrefix: (value: string) => void
  onDraftKeyword: (value: string) => void
  onDraftScope: (value: ContentSearchScope) => void
  dirty: boolean
  connected: boolean
  connectionName: string
  db: number
  limit: number
  selectedKey: string | null
  onSelect: (hit: ContentSearchHit) => void
  onClose: () => void
  onStart: () => void
  onStop: () => void
}

function Highlight({ text, keyword }: { text: string; keyword: string }) {
  const raw = String(text ?? '')
  const needle = keyword.trim().toLowerCase()
  if (!needle) return <>{raw}</>
  const lower = raw.toLowerCase()
  const parts: Array<string | ReactNode> = []
  let pos = 0
  let markIndex = 0
  while (pos < raw.length) {
    const idx = lower.indexOf(needle, pos)
    if (idx < 0) {
      parts.push(raw.slice(pos))
      break
    }
    if (idx > pos) parts.push(raw.slice(pos, idx))
    parts.push(
      <mark key={`m-${markIndex++}`} className="cs-mark">
        {raw.slice(idx, idx + needle.length)}
      </mark>,
    )
    pos = idx + needle.length
  }
  return <>{parts}</>
}

function ResultRow({
  hit,
  keyword,
  selected,
  onSelect,
}: {
  hit: ContentSearchHit
  keyword: string
  selected: boolean
  onSelect: (hit: ContentSearchHit) => void
}) {
  const { t } = useI18n()
  const first = hit.dataHits[0]
  const extra = hit.dataHits.length > 1 ? hit.dataHits.length - 1 : 0
  return (
    <button
      type="button"
      className={`cs-row${selected ? ' is-selected' : ''}`}
      onClick={() => onSelect(hit)}
      title={hit.key}
      data-key={hit.key}
    >
      <span
        className={`type-badge type-${hit.type}`}
        title={typeLabel(hit.type)}
        aria-hidden="true"
      >
        {typeAbbr(hit.type)}
      </span>
      <span className="cs-row-main">
        <span className="cs-row-key">
          <Highlight text={hit.key} keyword={keyword} />
        </span>
        <span className="cs-row-sub">
          {first ? (
            <>
              <span className="cs-where" title={first.where}>
                {first.where}
              </span>
              <span className="cs-snippet">
                <Highlight text={first.snippet} keyword={keyword} />
              </span>
            </>
          ) : (
            <>
              <span className="cs-where is-key">{t('contentSearch.keyNameTag')}</span>
              <span className="cs-snippet is-muted">{t('contentSearch.keyNameContainsKeyword')}</span>
            </>
          )}
        </span>
      </span>
      <span className="cs-row-end">
        {extra > 0 ? (
          <span className="cs-count">{t('contentSearch.moreHits', { count: extra })}</span>
        ) : null}
        <DialogIcon name="chevron-right" size={12} className="cs-chevron" />
      </span>
    </button>
  )
}

export function ContentSearchPanel({
  state,
  draftPrefix,
  draftKeyword,
  draftScope,
  onDraftPrefix,
  onDraftKeyword,
  onDraftScope,
  dirty,
  connected,
  connectionName,
  db,
  limit,
  selectedKey,
  onSelect,
  onClose,
  onStart,
  onStop,
}: ContentSearchPanelProps) {
  const { t } = useI18n()
  const [hitTab, setHitTab] = useState<'all' | 'key' | 'data'>('all')
  const [typeFilter, setTypeFilter] = useState<'all' | Exclude<RedisValueType, 'none'>>('all')
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(360)
  const listRef = useRef<HTMLDivElement>(null)

  const submittedKey = state.submittedKeyword

  /* 新一次搜索提交：重置命中筛选页签 / 类型筛选与滚动位置 */
  useEffect(() => {
    setHitTab('all')
    setTypeFilter('all')
    setScrollTop(0)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [state.submittedPrefix, state.submittedKeyword, state.submittedScope])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const sync = (): void => setViewportH(Math.max(120, el.clientHeight))
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const resetScroll = (): void => {
    setScrollTop(0)
    if (listRef.current) listRef.current.scrollTop = 0
  }

  const pickTypeFilter = (next: 'all' | Exclude<RedisValueType, 'none'>): void => {
    setTypeFilter(next)
    resetScroll()
  }

  const pickHitTab = (next: 'all' | 'key' | 'data'): void => {
    setHitTab(next)
    resetScroll()
  }

  const scanning = state.phase === 'scanning'
  const percent = useMemo(() => {
    if (state.phase === 'idle') return 0
    if (state.phase === 'done' && state.total > 0) {
      return Math.min(100, Math.round((state.scanned / state.total) * 100))
    }
    if (state.phase === 'done') return 100
    if (state.total > 0) {
      return Math.max(0, Math.min(100, Math.round((state.scanned / state.total) * 100)))
    }
    return 0
  }, [state.phase, state.scanned, state.total])

  const typeHits = useMemo(
    () => (typeFilter === 'all' ? state.hits : state.hits.filter((item) => item.type === typeFilter)),
    [state.hits, typeFilter],
  )
  const keyHits = useMemo(() => typeHits.filter((item) => item.keyHit), [typeHits])
  const dataHits = useMemo(() => typeHits.filter((item) => item.dataHits.length > 0), [typeHits])
  const rows = hitTab === 'key' ? keyHits : hitTab === 'data' ? dataHits : typeHits

  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
  const endIndex = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / ROW_H) + OVERSCAN)
  const visibleRows = rows.slice(startIndex, endIndex)

  const formatInt = (value: number): string => Math.round(value).toLocaleString('en-US')
  const speedText =
    state.speed > 0
      ? `${formatInt(state.speed)} ${t('contentSearch.keysPerSecond')}`
      : `— ${t('contentSearch.keysPerSecond')}`
  const elapsedText = formatSearchElapsed(state.elapsedMs)
  const patternText = state.submittedPrefix ? `${state.submittedPrefix}*` : '*'

  let scanMeta = ''
  if (scanning) {
    scanMeta = `${formatInt(state.scanned)}${state.total > 0 ? `/${formatInt(state.total)}` : ''} ${t('contentSearch.keysUnit')} · ${elapsedText}`
  } else if (state.phase === 'cancelled') {
    scanMeta = t('contentSearch.metaStopped', { percent, elapsed: elapsedText })
  } else if (state.phase === 'error') {
    scanMeta = t('contentSearch.metaFailed')
  } else if (state.phase === 'done') {
    if (state.capped) {
      scanMeta = t('contentSearch.metaCapped', {
        count: formatInt(limit),
        elapsed: elapsedText,
      })
    } else if (state.partial) {
      scanMeta = t('contentSearch.metaPartial', {
        scanned: formatInt(state.scanned),
        elapsed: elapsedText,
      })
    } else {
      scanMeta = t('contentSearch.metaDone', {
        scanned: formatInt(state.scanned),
        elapsed: elapsedText,
        speed: speedText,
      })
    }
  }

  const scanningPrefix = !state.submittedPrefix
    ? t('contentSearch.scanningLabelNoPrefix', { percent })
    : t('contentSearch.scanningLabel', { pattern: patternText, percent })

  const stoppedEmpty = state.phase === 'cancelled' && state.hits.length === 0
  const noResult = state.phase === 'done' && state.hits.length === 0
  const filteredEmpty =
    (state.phase === 'done' || state.phase === 'cancelled') &&
    state.hits.length > 0 &&
    rows.length === 0

  const scopeOptions: Array<[ContentSearchScope, string]> = [
    ['all', t('contentSearch.scopeAll')],
    ['key', t('contentSearch.scopeKey')],
    ['data', t('contentSearch.scopeData')],
  ]

  return (
    <div className="cs-view">
      <div className="cs-card">
        <div className="cs-head">
          <div className="cs-title">
            <DialogIcon name="search" size={13} className="cs-title-ico" />
            <span>{t('contentSearch.title')}</span>
            <span className="cs-conn" title={`${connectionName} · db${db}`}>
              {connectionName} · db{db} · {t('contentSearch.readonlyScan')}
            </span>
          </div>
          <button
            type="button"
            className="cs-back"
            title={t('contentSearch.backTooltip')}
            onClick={onClose}
          >
            <DialogIcon name="arrow-left" size={11} />
            {t('contentSearch.backToList')}
          </button>
        </div>

        <form
          className="cs-form"
          onSubmit={(event) => {
            event.preventDefault()
            onStart()
          }}
        >
          <div className="cs-fields">
            <label className="cs-field is-prefix">
              <span className="cs-label">{t('contentSearch.prefixLabel')}</span>
              <span className="cs-input">
                <input
                  className="mono"
                  value={draftPrefix}
                  onChange={(event) => onDraftPrefix(event.target.value)}
                  placeholder={t('contentSearch.prefixPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!connected}
                />
              </span>
            </label>
            <label className="cs-field is-keyword">
              <span className="cs-label">
                {t('contentSearch.keywordLabel')}
                <em>{t('contentSearch.keywordHint')}</em>
              </span>
              <span className="cs-input">
                <DialogIcon name="search" size={12} />
                <input
                  className="mono"
                  value={draftKeyword}
                  onChange={(event) => onDraftKeyword(event.target.value)}
                  placeholder={t('contentSearch.keywordPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!connected}
                />
              </span>
            </label>
          </div>

          <div className="cs-types" role="group" aria-label={t('contentSearch.typeLabel')}>
            <button
              type="button"
              className={`cs-chip${typeFilter === 'all' ? ' on' : ''}`}
              aria-pressed={typeFilter === 'all'}
              onClick={() => pickTypeFilter('all')}
            >
              {t('contentSearch.typeAll')}
            </button>
            {TYPE_KEYS.map((type) => (
              <button
                key={type}
                type="button"
                className={`cs-chip${typeFilter === type ? ' on' : ''}`}
                aria-pressed={typeFilter === type}
                onClick={() => pickTypeFilter(type)}
              >
                <span className={`cs-dot type-${type}`} aria-hidden="true" />
                {typeLabel(type)}
              </button>
            ))}
          </div>

          <div className="cs-actions">
            <div className="cs-seg" role="group" aria-label={t('contentSearch.scopeLabel')}>
              {scopeOptions.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={draftScope === value ? 'on' : ''}
                  aria-pressed={draftScope === value}
                  onClick={() => onDraftScope(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {dirty ? (
              <span className="cs-dirty" title={t('contentSearch.dirtyHint')}>
                <DialogIcon name="info" size={11} />
                {t('contentSearch.dirtyHint')}
              </span>
            ) : null}
            <button
              type="submit"
              className="cs-primary"
              disabled={!connected || !draftKeyword.trim()}
            >
              <DialogIcon name="search" size={12} />
              {t('contentSearch.searchButton')}
            </button>
          </div>

          {state.phase === 'error' && state.error ? (
            <p className="cs-form-error" role="alert">
              <DialogIcon name="info" size={11} />
              <span>{state.error}</span>
            </p>
          ) : null}
        </form>
      </div>

      {scanning ? (
        <div className="cs-progress">
          <div className="cs-progress-line">
            <div className="cs-progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="cs-progress-label">
            <span className="cs-progress-text">{scanningPrefix}</span>
            <button
              type="button"
              className="cs-back"
              disabled={state.stopping}
              onClick={onStop}
            >
              <DialogIcon name="stop" size={11} />
              {t('contentSearch.stop')}
            </button>
          </div>
          <div className="cs-progress-stats">
            <span>
              {formatInt(state.scanned)} / {formatInt(state.total)} {t('contentSearch.keysUnit')}
            </span>
            <span className="cs-sep">·</span>
            <span>{elapsedText}</span>
            <span className="cs-sep">·</span>
            <span>{speedText}</span>
            <span className="spacer" />
            <span>
              {t('contentSearch.hitCount', { count: formatInt(state.found) })}
            </span>
          </div>
        </div>
      ) : null}

      <div className="cs-tabs-bar">
        <button
          type="button"
          className={`cs-tab${hitTab === 'all' ? ' on' : ''}`}
          onClick={() => pickHitTab('all')}
        >
          {t('contentSearch.resultAll')} <b>{formatInt(typeHits.length)}</b>
        </button>
        <button
          type="button"
          className={`cs-tab${hitTab === 'key' ? ' on' : ''}`}
          onClick={() => pickHitTab('key')}
        >
          {t('contentSearch.resultKey')} <b>{formatInt(keyHits.length)}</b>
        </button>
        <button
          type="button"
          className={`cs-tab${hitTab === 'data' ? ' on' : ''}`}
          onClick={() => pickHitTab('data')}
        >
          {t('contentSearch.resultData')} <b>{formatInt(dataHits.length)}</b>
        </button>
        {scanMeta ? (
          <span className="cs-meta" title={scanMeta}>
            {scanMeta}
          </span>
        ) : null}
      </div>

      <div
        className="cs-list"
        ref={listRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {state.phase === 'idle' ? (
          <div className="cs-empty">
            <div className="cs-empty-ico">
              <DialogIcon name="search" size={16} />
            </div>
            <b>{t('contentSearch.idleTitle')}</b>
            <span>{t('contentSearch.idleDesc')}</span>
          </div>
        ) : null}

        {state.phase === 'error' ? (
          <div className="cs-empty">
            <div className="cs-empty-ico is-danger">
              <DialogIcon name="info" size={16} />
            </div>
            <b>{t('contentSearch.errorTitle')}</b>
            <span>{state.error || t('contentSearch.searchFailed')}</span>
          </div>
        ) : null}

        {scanning && rows.length === 0 ? (
          <div className="cs-scan-note">
            <span className="cs-spinner" />
            <span>{t('contentSearch.scanningEmpty')}</span>
          </div>
        ) : null}

        {stoppedEmpty ? (
          <div className="cs-empty">
            <div className="cs-empty-ico">
              <DialogIcon name="stop" size={16} />
            </div>
            <b>{t('contentSearch.emptyStoppedTitle', { percent })}</b>
            <span>
              {t('contentSearch.emptyStoppedDesc', {
                scanned: formatInt(state.scanned),
                keyword: state.submittedKeyword,
              })}
              <br />
              {t('contentSearch.emptyStoppedRetry')}
            </span>
          </div>
        ) : null}

        {noResult ? (
          <div className="cs-empty">
            <div className="cs-empty-ico">
              <DialogIcon name="search" size={16} />
            </div>
            <b>{t('contentSearch.emptyNoResultTitle', { keyword: state.submittedKeyword })}</b>
            <span>
              {t('contentSearch.emptyNoResultDesc', { prefix: patternText })}
              <br />
              {t('contentSearch.tryAdjust')}
            </span>
          </div>
        ) : null}

        {filteredEmpty ? (
          <div className="cs-empty">
            <div className="cs-empty-ico">
              <DialogIcon name="search" size={16} />
            </div>
            <b>{t('contentSearch.emptyFilteredTitle')}</b>
            <span>{t('contentSearch.emptyFilteredDesc')}</span>
          </div>
        ) : null}

        {visibleRows.length > 0 ? (
          <>
            {startIndex > 0 ? (
              <div className="cs-spacer" aria-hidden="true" style={{ height: `${startIndex * ROW_H}px` }} />
            ) : null}
            {visibleRows.map((hit) => (
              <ResultRow
                key={hit.key}
                hit={hit}
                keyword={state.submittedKeyword}
                selected={hit.key === selectedKey}
                onSelect={onSelect}
              />
            ))}
            {endIndex < rows.length ? (
              <div
                className="cs-spacer"
                aria-hidden="true"
                style={{ height: `${(rows.length - endIndex) * ROW_H}px` }}
              />
            ) : null}
          </>
        ) : null}

        {scanning && rows.length > 0 ? (
          <div className="cs-scan-note">
            <span className="cs-spinner" />
            <span>{t('contentSearch.scanningMore')}</span>
          </div>
        ) : null}
      </div>
    </div>
  )
}