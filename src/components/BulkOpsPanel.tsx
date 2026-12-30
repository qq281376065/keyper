import { useMemo, useState } from 'react'
import { VirtualRows } from '@/components/VirtualRows'
import { bulkRowKey, useBulkRows } from '@/hooks/useBulkRows'
import { ConnectionTarget } from '@/components/ConnectionEnvBadge'
import { DialogIcon } from '@/components/DialogIcon'
import { SortIcon } from '@/components/SortIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import type { MsgKey } from '@shared/i18n'
import { renamedKey } from '@/store/session'
import { useRedis } from '@/store/useRedis'
import { useObservable } from '@/store/subscription'
import { useSessionStore } from '@/hooks/useSessionStore'
import { copyText } from '@/utils/clipboard'
import { formatTtl, ttlTone } from '@/utils/format'
import type { BulkAction } from '@/store/session'

/**
 * 批量操作面板（占用值区）：删除 / 统一设置 TTL / 前缀替换重命名。
 *
 * 为什么不做成弹窗：
 * 待处理清单可能有上千条，弹窗里只能展示前 30 行并标注「已截断」，
 * 用户既核对不了内容，也无从判断自己选的是不是想要的那一批。
 * 值区有足够的纵向空间，可以完整滚动浏览、搜索筛选、边执行边看进度。
 *
 * 操作逻辑与原弹窗保持一致：仍然需要用户主动确认；
 * 删除不可撤销 —— 变化的只是承载形式。
 */

/** 按 action 区分的文案与按钮：三种操作共用一套骨架，差异全在这里收口 */
const LABELS: Record<
  BulkAction,
  {
    title: MsgKey
    warn: MsgKey
    pending: MsgKey
    done: MsgKey
    running: MsgKey
    exec: MsgKey
    footHint: MsgKey
  }
> = {
  delete: {
    title: 'bulkOpsPanel.bulkDeleteKeys',
    warn: 'bulkOpsPanel.keysAllTheirDataDeleted',
    pending: 'bulkOpsPanel.pendingDelete',
    done: 'common.deleted',
    running: 'bulkOpsPanel.deleting',
    exec: 'bulkOpsPanel.delete',
    footHint: 'bulkOpsPanel.clickDeleteOnceEverythingLooks',
  },
  ttl: {
    title: 'bulkOpsPanel.bulkSetTtl',
    warn: 'bulkOpsPanel.expirationKeysRewrittenExisting',
    pending: 'bulkOpsPanel.notSet',
    done: 'bulkOpsPanel.set',
    running: 'bulkOpsPanel.applying',
    exec: 'bulkOpsPanel.applyTtl',
    footHint: 'bulkOpsPanel.clickApplyTtlOnceEverything',
  },
  rename: {
    title: 'bulkOpsPanel.bulkRename',
    warn: 'bulkOpsPanel.keyNamesRewrittenPrefixRule',
    pending: 'bulkOpsPanel.pendingRename',
    done: 'common.renamed',
    running: 'bulkOpsPanel.renaming',
    exec: 'bulkOpsPanel.rename',
    footHint: 'bulkOpsPanel.clickRenameOncePreviewLooks',
  },
}

/** TTL 快捷档：高频秒数 + 永久（-1 = PERSIST） */
const TTL_PRESETS: Array<{ label: MsgKey; value: number }> = [
  { label: 'common.oneMinute', value: 60 },
  { label: 'common.tenMinutes', value: 600 },
  { label: 'common.oneHour', value: 3600 },
  { label: 'common.oneDay', value: 86400 },
  { label: 'common.noExpiration', value: -1 },
]

type SortKey = 'type' | 'key' | 'ttl' | 'state'

export function BulkOpsPanel() {
  const { t } = useI18n()
  const { state, activeConnection, runBulkTask, cancelBulkTask, closeBulkTask, notify } = useRedis()
  useObservable(useSessionStore())

  const task = state.bulkTask

  /**
   * 输入框绑定文本而非数字：用户键入的中间态（"36"、"360"、删空的 ""）
   * 都不是合法秒数，数字 state 会在这些瞬间丢字符；文本 + 校验最稳。
   */
  const [ttlText, setTtlText] = useState('3600')
  const [fromText, setFromText] = useState('')
  const [toText, setToText] = useState('')
  const [filter, setFilter] = useState('')
  const [sortKey, setSortKey] = useState<SortKey | null>(null)
  const [sortAsc, setSortAsc] = useState(true)

  const { isDone, isFailed, isNotExecuted, isUnknown, failReason, visible, originIndexMap,
    scrollRef, keyword, renameChangeCount, typeStats } =
    useBulkRows(task, filter, sortKey, sortAsc, fromText, toText)
  const unchanged = useMemo(() => new Set(task?.unchanged), [task?.unchanged])
  if (!task) return null

  const labels = LABELS[task.action]

  /* -------------------------------------------------- 参数区 */

  /** 合法秒数：正整数或 -1（永久）。其余（空 / 小数 / 0 / 负数）不允许执行 */
  const ttlValid = (() => {
    const raw = ttlText.trim()
    if (!raw) return false
    const n = Number(raw)
    if (!Number.isFinite(n)) return false
    return n === -1 || (Number.isInteger(n) && n > 0)
  })()

  /** 校验通过才把值写回任务，非法值不覆盖上一次的合法值 */
  function syncTtl(raw: string): void {
    setTtlText(raw)
    const n = Number(raw.trim())
    if (Number.isFinite(n) && (n === -1 || (Number.isInteger(n) && n > 0))) {
      task!.ttlSeconds = n
    }
  }

  function syncRename(from: string, to: string): void {
    setFromText(from)
    setToText(to)
    task!.renameFrom = from
    task!.renameTo = to
  }

  const renameValid = fromText !== toText

  const renameHint = !renameValid
    ? t('bulkOpsPanel.valueUnchangedAfterReplacement')
    : !renameChangeCount
      ? t('bulkOpsPanel.noKeysMatchPrefix')
      : t('bulkOpsPanel.renameChangedTotalKeysRest', {
          changed: renameChangeCount,
          total: task.items.length,
        })

  const canRun =
    task.action === 'ttl' ? ttlValid : task.action === 'rename' ? renameValid && renameChangeCount > 0 : true

  /** 执行按钮配色：删除是破坏性操作用强调色，TTL / 重命名用主按钮 */
  const execClass = task.action === 'delete' ? 'btn btn-danger' : 'btn btn-primary'
  /** 执行按钮图标：clock = TTL、edit = 重命名、trash = 删除 */
  const execIcon = task.action === 'ttl' ? 'clock' : task.action === 'rename' ? 'edit' : 'trash'

  /* -------------------------------------------------- 清单 */

  /** 点击列标题切换排序：同一列再点反转，换列从升序开始 */
  function toggleSort(key: SortKey): void {
    if (sortKey === key) {
      setSortAsc((prev) => !prev)
      return
    }
    setSortKey(key)
    setSortAsc(true)
  }

  const total = task.items.length
  const okCount = task.succeeded.length
  const failedCount = task.failed.length
  const unknownCount = (task.unknown ?? []).length
  const notExecutedCount = (task.notExecuted ?? []).length
  const doneCount = task.done
  const progress = total ? Math.round((doneCount / total) * 100) : 0

  /** 已完成 = 正在跑 或 已跑完（有结果/有未执行项/因保护中止） */
  const started =
    doneCount > 0 ||
    !!task.running ||
    unknownCount > 0 ||
    notExecutedCount > 0 ||
    task.stoppedByReadonly === true
  const finished = started && !task.running

  /** 从清单中移除单行（执行前使用） */
  function removeItem(key: string): void {
    if (task!.running) return
    task!.items = task!.items.filter((item) => item.key !== key)
  }

  /** 复制键名：清单里的键名可能很长，被 ellipsis 截断后看不全 */
  async function copyKey(key: string): Promise<void> {
    const done = await copyText(key)
    notify(done ? 'ok' : 'err', done ? t('common.copiedKeyName') : t('common.copyFailedCheckClipboardPermissions'))
  }

  /**
   * 某一行是否可执行操作。
   * 已成功、已失败的行不再提供操作 —— 对已处理的键再点"移除"没有意义，
   * 失败的键则需要保留在清单里供查看原因。
   */
  const canOperate = (key: string): boolean =>
    !isDone(key) && !isFailed(key) && !isNotExecuted(key) && !isUnknown(key)

  /** 键名展示文本：重命名任务带「→ 新名」预览 */
  const keyDisplay = (key: string): string =>
    task.action === 'rename' ? `${key} → ${renamedKey(key, task.renameFrom, task.renameTo)}` : key

  /** 底栏的目标说明：「永久」比「-1 秒」更像人话 */
  const ttlTargetText = task.ttlSeconds < 0 ? t('common.noExpiration') : t('bulkOpsPanel.seconds', { seconds: task.ttlSeconds })

  return (
    <div className="bulk s-bulk-ops-panel">
      <header className="bulk-head">
        <div className="bulk-title-row">
          <h2 className="bulk-title">{t(labels.title)}</h2>
          <span className="bulk-count mono">{t('bulkOpsPanel.count', { count: total })}</span>
          <span className="spacer" />
          {!started ? (
            <button className="btn tiny" onClick={closeBulkTask}>
              <DialogIcon name="cancel" size={13} />
              {t('common.cancel')}
            </button>
          ) : null}
        </div>

        {activeConnection && (
          <ConnectionTarget connection={activeConnection} db={task.db} />
        )}
        <p className="bulk-warn">
          {t(labels.warn)}
          {task.action === 'delete' && visible.length < total && ' ' + t('confirm.filterScope', { count: total })}
        </p>

        {task.stoppedByReadonly ? (
          <p className="bulk-readonly-note s-env-badge" role="status">
            <DialogIcon name="lock" size={13} />
            <span>{t('bulkOpsPanel.stoppedByReadonly')}</span>
          </p>
        ) : null}

        {/* 类型分布：执行前先看清这批里都是什么 */}
        <div className="type-stats">
          {typeStats.map(([type, count]) => (
            <span key={type} className="type-chip">
              <span className={`type-badge type-${type}`}>{type}</span>
              <span className="mono">{count}</span>
              <span className="type-ratio mono">{Math.round(count / total * 1000) / 10}%</span>
            </span>
          ))}
        </div>

        {total > 0 && (
          <div className="type-distribution" aria-hidden="true">
            {typeStats.map(([type, count]) => (
              <span key={type} className={`type-${type}`} style={{ flex: count }} />
            ))}
          </div>
        )}

        {/* TTL 参数：统一秒数 + 快捷档（只在未开始时出现） */}
        {!started && task.action === 'ttl' ? (
          <div className="param-box">
            <span className="param-label">{t('bulkOpsPanel.ttlSecondsLabel')}</span>
            <input
              value={ttlText}
              onChange={(event) => syncTtl(event.target.value)}
              className="param-input mono"
              inputMode="numeric"
            />
            <span className="param-presets">
              {TTL_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  className={`chip${task.ttlSeconds === preset.value ? ' on' : ''}`}
                  onClick={() => syncTtl(String(preset.value))}
                >
                  {t(preset.label)}
                </button>
              ))}
            </span>
            <span className={`param-hint${ttlValid ? '' : ' warn'}`}>
              {ttlValid ? t('bulkOpsPanel.target', { target: ttlTargetText }) : t('bulkOpsPanel.ttlInvalid')}
            </span>
          </div>
        ) : null}

        {/* 重命名参数：原前缀 → 新前缀（只在未开始时出现） */}
        {!started && task.action === 'rename' ? (
          <div className="param-box">
            <span className="param-label">{t('bulkOpsPanel.replacePrefix')}</span>
            <input
              value={fromText}
              onChange={(event) => syncRename(event.target.value, toText)}
              className="param-input mono"
              placeholder={t('bulkOpsPanel.originalPrefix')}
            />
            <span className="param-arrow">→</span>
            <input
              value={toText}
              onChange={(event) => syncRename(fromText, event.target.value)}
              className="param-input mono"
              placeholder={t('bulkOpsPanel.newPrefix')}
            />
            <span className={`param-hint${canRun ? '' : ' warn'}`}>{renameHint}</span>
          </div>
        ) : null}
      </header>

      {/* 执行中/已完成：进度条 */}
      {/* 过滤 */}
      <div className="bulk-filter">
        <div className="filter-wrap">
          <svg className="filter-icon" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7.2" cy="7.2" r="4.4" />
            <path d="M10.5 10.5 14 14" />
          </svg>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="filter-input"
            placeholder={t('bulkOpsPanel.searchKeyNamesList')}
          />
        </div>
        {task.action === 'delete' && visible.length < total && (
          <button type="button" className="btn tiny bulk-show-all" onClick={() => setFilter('')}>
            {t('confirm.showHidden', { count: total - visible.length })}
          </button>
        )}
        <span className="mono filter-count">
          {visible.length} / {total}
        </span>
      </div>

      {/* 清单：表头 + 数据行共用同一套 grid 列宽，保证纵向对齐 */}
      <div className="bulk-table">
        <div className="bulk-table-head">
          <span className="col-idx">#</span>
          <button className={`col-type th-sort${sortKey === 'type' ? ' on' : ''}`} onClick={() => toggleSort('type')}>
            {t('common.type')}
            <SortIcon direction={sortKey === 'type' ? (sortAsc ? 'asc' : 'desc') : null} />
          </button>
          <button className={`col-key th-sort${sortKey === 'key' ? ' on' : ''}`} onClick={() => toggleSort('key')}>
            {t('common.keyName')}
            <SortIcon direction={sortKey === 'key' ? (sortAsc ? 'asc' : 'desc') : null} />
          </button>
          <button className={`col-ttl th-sort${sortKey === 'ttl' ? ' on' : ''}`} onClick={() => toggleSort('ttl')}>
            TTL
            <SortIcon direction={sortKey === 'ttl' ? (sortAsc ? 'asc' : 'desc') : null} />
          </button>
          <button className={`col-state th-sort${sortKey === 'state' ? ' on' : ''}`} onClick={() => toggleSort('state')}>
            {t('common.status')}
            <SortIcon direction={sortKey === 'state' ? (sortAsc ? 'asc' : 'desc') : null} />
          </button>
          <span className="col-ops">{t('common.operation')}</span>
        </div>

        <div className="bulk-list" ref={scrollRef}>
          <VirtualRows rows={visible} rowKey={bulkRowKey} scrollRef={scrollRef} estimateHeight={28}
            filterKey={keyword} renderRow={(item) => (
            <div
              key={item.key}
              className={`bulk-row${isDone(item.key) ? ' done' : ''}${isFailed(item.key) ? ' failed' : ''}${isUnknown(item.key) ? ' unknown' : ''}${isNotExecuted(item.key) ? ' not-executed' : ''}`}
            >
              <span className="col-idx mono">{originIndexMap.get(item.key) ?? 0}</span>
              <span className="col-type">
                <span className={`type-badge type-${item.type}`}>{item.type}</span>
              </span>
              <span className="col-key mono ellipsis" {...tipProps(keyDisplay(item.key))}>
                {keyDisplay(item.key)}
              </span>
              <span className={`col-ttl ${ttlTone(item.ttl)}`.trim()}>
                {task.action === 'ttl' ? (
                  <>
                    {formatTtl(item.ttl)} → {formatTtl(task.ttlSeconds)}
                  </>
                ) : (
                  formatTtl(item.ttl)
                )}
              </span>
              <span className="col-state">
                {isDone(item.key) ? (
                  <span className="state-ok" {...(unchanged.has(item.key) ? tipProps(t('safeEdit.permanent')) : {})}>
                    {unchanged.has(item.key) ? t('common.noExpiration') : t(labels.done)}
                  </span>
                ) : isFailed(item.key) ? (
                  <span className="state-fail" {...tipProps(failReason(item.key) ?? '')}>
                    {t('bulkOpsPanel.failed')}
                  </span>
                ) : isUnknown(item.key) ? (
                  <span className="state-unknown" {...tipProps(t('bulkOpsPanel.unknownHint'))}>
                    {t('bulkOpsPanel.unknown')}
                  </span>
                ) : isNotExecuted(item.key) ? (
                  <span className="state-wait" {...tipProps(t('bulkOpsPanel.notExecutedHint'))}>
                    {t('bulkOpsPanel.notExecuted')}
                  </span>
                ) : (
                  t(labels.pending)
                )}
              </span>
              <span className="col-ops">
                <button
                  className="row-act"
                  {...tipProps(t('common.copyKeyName'))}
                  onClick={(event) => {
                    event.stopPropagation()
                    void copyKey(item.key)
                  }}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1.2" />
                    <path d="M10.6 5.4V3.6a1.2 1.2 0 0 0-1.2-1.2H3.6a1.2 1.2 0 0 0-1.2 1.2v5.8a1.2 1.2 0 0 0 1.2 1.2h1.8" />
                  </svg>
                </button>
                {canOperate(item.key) && !started ? (
                  <button
                    className="row-act danger"
                    {...tipProps(t('bulkOpsPanel.removeList'))}
                    onClick={(event) => {
                      event.stopPropagation()
                      removeItem(item.key)
                    }}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 4l8 8M12 4l-8 8" />
                    </svg>
                  </button>
                ) : null}
              </span>
            </div>
          )} />

          {!visible.length ? <p className="bulk-empty">{t('bulkOpsPanel.noMatchingKeyNames')}</p> : null}
        </div>
      </div>

      {/* 底部操作 */}
      <footer className="bulk-foot">
        {!started && task.action === 'ttl' ? (
          <p className="foot-hint">
            {t('bulkOpsPanel.target', { target: ttlTargetText })}
            {t(labels.footHint)}
          </p>
        ) : !started ? (
          <p className="foot-hint">{t(labels.footHint)}</p>
        ) : finished ? (
          <p className="foot-hint">
            {failedCount || unknownCount || notExecutedCount ? (
              unknownCount || notExecutedCount ? (
                t('bulkOpsPanel.resultCounts', {
                  ok: okCount,
                  failed: failedCount,
                  unknown: unknownCount,
                  notExecuted: notExecutedCount,
                })
              ) : (
                t('bulkOpsPanel.processedKeysWithFailures', {
                  count: Math.min(doneCount, total),
                  ok: okCount,
                  failed: failedCount,
                })
              )
            ) : (
              t('bulkOpsPanel.processedKeysOk', { count: doneCount, ok: okCount })
            )}
          </p>
        ) : (
          <p className="foot-hint">{t('bulkOpsPanel.processingNotClosePanel')}</p>
        )}

        <span className="spacer" />

        {!started ? (
          <>
            <button className="btn" onClick={closeBulkTask}>
              <DialogIcon name="cancel" size={13} />
              {t('common.cancel')}
            </button>
            <button className={execClass} disabled={!canRun} onClick={() => void runBulkTask()}>
              <DialogIcon name={execIcon} size={13} />
              {t(labels.exec)}
            </button>
          </>
        ) : task.running ? (
          <button className="btn" onClick={cancelBulkTask}>
            <DialogIcon name="stop" size={13} />
            {t('bulkOpsPanel.abort')}
          </button>
        ) : (
          <button className="btn btn-primary" onClick={closeBulkTask}>
            <DialogIcon name="check" size={13} />
            {t('bulkOpsPanel.done')}
          </button>
        )}
      </footer>
    </div>
  )
}

export default BulkOpsPanel
