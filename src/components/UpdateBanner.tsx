import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '@/api'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { formatBytes } from '@/utils/format'
import { parseReleaseNotes, type ReleaseNoteKind } from '@/utils/updateNotes'
import type { UpdateCheckResult, UpdateDownloadState } from '@shared/types'
import type { MsgKey } from '@shared/i18n'

/**
 * 主页「发现新版本」提示（方案 C：顶部横幅 + 展开浮层）。
 *
 * 由主进程启动后异步自动检查触发，发现新版本时出现在主页顶部：
 *   · 横幅先给结论（版本号 + 变更数量），不阻塞主页其余操作；
 *   · 默认展开详情浮层，直接展示最新版本号、更新内容与下载/安装动作；
 *   · 点外部 / Esc 收起浮层但保留横幅，点「稍后」或关闭按钮则本次会话不再展示；
 *   · 下载状态与旧的手动更新面板共用主进程推送，收起/卸载后下载仍在后台继续。
 *
 * 非模态：没有遮罩层，不锁滚动，不抢焦点。
 */
export interface UpdateBannerProps {
  result: UpdateCheckResult
  onDismiss: () => void
}

function tagKey(kind: ReleaseNoteKind): MsgKey {
  switch (kind) {
    case 'new':
      return 'updateBanner.tagNew'
    case 'improve':
      return 'updateBanner.tagImprove'
    case 'fix':
      return 'updateBanner.tagFix'
    default:
      return 'updateBanner.tagNote'
  }
}

function UpdateBannerContent({ result, onDismiss }: UpdateBannerProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(true)
  const [download, setDownload] = useState<UpdateDownloadState | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const notes = useMemo(
    () => parseReleaseNotes(result.notes, result.latestVersion),
    [result.notes, result.latestVersion],
  )

  /* 与旧更新面板相同的订阅顺序：先订阅推送，再拉快照，避免漏事件 */
  useEffect(() => {
    const unsubscribe = api.update.onStateChange((next) => setDownload(next))
    void api.update
      .state()
      .then((res) => {
        if (res.ok) setDownload(res.data)
      })
      .catch(() => {
        /* 状态快照失败不影响横幅展示 */
      })
    return unsubscribe
  }, [])

  /* 点浮层外部 / Esc：只收起详情浮层，横幅保留 */
  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent): void {
      const root = rootRef.current
      if (!root) return
      if (root.contains(event.target as Node)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const downloadMatches = !!download && download.version === result.latestVersion
  const downloading = downloadMatches && download.phase === 'downloading'
  const downloaded = downloadMatches && download.phase === 'downloaded'
  const downloadFailed = downloadMatches && download.phase === 'error'
  const autoUpdatable = result.canAutoUpdate === true

  async function openRelease(): Promise<void> {
    setActionError(null)
    const res = await api.update.openPage(result.pageUrl)
    if (!res.ok) setActionError(res.error ?? t('updateBanner.actionFailed'))
    else if (!res.data.ok) setActionError(res.data.message ?? t('updateBanner.actionFailed'))
  }

  async function startDownload(): Promise<void> {
    if (!autoUpdatable) {
      await openRelease()
      return
    }
    setActionError(null)
    const res = await api.update.download(result.latestVersion)
    if (res.ok) setDownload(res.data)
    else setActionError(res.error ?? t('updateBanner.actionFailed'))
  }

  async function installNow(): Promise<void> {
    setActionError(null)
    const res = await api.update.install()
    /* 安装成功时窗口随即退出，这里通常只会走到失败分支 */
    if (!res.ok) setActionError(res.error ?? t('updateBanner.actionFailed'))
  }

  const summary = notes.length
    ? t('updateBanner.summaryChanges', { count: notes.length })
    : t('updateBanner.summaryNoNotes')

  return (
    <div className="update-banner-zone" ref={rootRef}>
      <div className="update-banner" role="status">
        <span className="update-banner-ic">
          <DialogIcon name="arrow-up" size={14} />
        </span>
        <div className="update-banner-text">
          <strong>
            <span>{t('updatePanel.newVersionAvailable')}</span>
            <span className="mono"> v{result.latestVersion}</span>
          </strong>
          <span className="update-banner-sub">{summary}</span>
        </div>
        <div className="update-banner-actions">
          <button
            type="button"
            className={`btn tiny update-banner-toggle${open ? ' is-open' : ''}`}
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            aria-controls="auto-update-pop"
          >
            <DialogIcon name="chevron-down" size={11} />
            <span>{open ? t('updateBanner.hideDetails') : t('updateBanner.viewDetails')}</span>
          </button>
          <button type="button" className="update-banner-later" onClick={onDismiss}>
            {t('updatePanel.later')}
          </button>
          <button
            type="button"
            className="update-banner-close"
            onClick={onDismiss}
            aria-label={t('updateBanner.close')}
            {...tipProps(t('updateBanner.close'))}
          >
            <DialogIcon name="close" size={12} />
          </button>
        </div>
      </div>

      {open ? (
        <div
          className="update-pop"
          id="auto-update-pop"
          role="dialog"
          aria-label={t('updateBanner.dialogLabel', { version: result.latestVersion })}
        >
          <header className="update-pop-head">
            <span className="update-pop-ic">
              <DialogIcon name="arrow-up" size={14} />
            </span>
            <div className="update-pop-title">
              <span className="update-pop-kicker">
                <span>{t('updatePanel.newVersionAvailable')}</span>
                <span className="update-pop-auto">{t('updateBanner.autoDetected')}</span>
              </span>
              <span className="update-pop-version">
                <span className="mono">v{result.latestVersion}</span>
                <span className="update-pop-new">{t('updateBanner.newBadge')}</span>
              </span>
              <span className="update-pop-sub">
                <span>{t('updatePanel.currentVVersion', { version: result.currentVersion })}</span>
                {result.packageSize ? (
                  <>
                    <span className="update-pop-sep">·</span>
                    <span className="mono">{formatBytes(result.packageSize)}</span>
                  </>
                ) : null}
              </span>
            </div>
            <button
              type="button"
              className="update-pop-close"
              onClick={() => setOpen(false)}
              aria-label={t('updateBanner.collapse')}
              {...tipProps(t('updateBanner.collapse'))}
            >
              <DialogIcon name="close" size={13} />
            </button>
          </header>

          {result.notice ? <p className="update-note update-pop-notice">{result.notice}</p> : null}

          <div className="update-pop-notes-head">
            <strong>{t('updateBanner.notesTitle')}</strong>
            {notes.length ? (
              <span className="mono">{t('updateBanner.changeCount', { count: notes.length })}</span>
            ) : null}
          </div>

          {notes.length ? (
            <div className="update-pop-notes">
              {notes.map((item, index) => (
                <div className="update-pop-note" key={`${index}-${item.text}`}>
                  <span className={`update-pop-tag is-${item.kind}`}>{t(tagKey(item.kind))}</span>
                  <span className="update-pop-note-text">{item.text}</span>
                </div>
              ))}
            </div>
          ) : result.notes ? (
            <pre className="update-pop-raw">{result.notes}</pre>
          ) : (
            <p className="update-pop-empty">{t('updateBanner.noReleaseNotes')}</p>
          )}

          {downloading && download ? (
            <div className="update-pop-progress">
              <div className="update-pop-progress-head">
                <span>{t('updateBanner.downloading')}</span>
                <span className="mono">
                  {download.percent != null ? `${download.percent.toFixed(0)}%` : '—'}
                </span>
              </div>
              <div
                className="update-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={download.percent ?? 0}
              >
                <span
                  className="update-progress-fill"
                  style={{ width: `${download.percent ?? 0}%` }}
                />
              </div>
              <p className="update-pop-progress-stats mono">
                <span>
                  {formatBytes(download.transferred)} /{' '}
                  {download.total != null ? formatBytes(download.total) : '—'}
                </span>
                <span>{download.bytesPerSecond ? `${formatBytes(download.bytesPerSecond)}/s` : ''}</span>
              </p>
              <p className="update-note">{t('updatePanel.downloadingHint')}</p>
            </div>
          ) : null}

          {downloaded ? (
            <div className="update-pop-done">
              <div className="update-state is-latest">
                <DialogIcon name="check" size={13} />
                <span>{t('updatePanel.updateDownloaded')}</span>
              </div>
              <p className="update-note">{t('updatePanel.installOnQuitHint')}</p>
            </div>
          ) : null}

          {downloadFailed && download ? (
            <div className="update-state is-error update-download-error">
              <DialogIcon name="warning" size={13} />
              <span>
                {t('updatePanel.downloadFailed')}
                {download.message ? `: ${download.message}` : ''}
              </span>
            </div>
          ) : null}

          {actionError ? (
            <div className="update-state is-error update-download-error">
              <DialogIcon name="warning" size={13} />
              <span>{actionError}</span>
            </div>
          ) : null}

          <footer className="update-foot update-pop-foot">
            {downloading ? (
              <>
                <button type="button" className="btn tiny btn-ghost" onClick={onDismiss}>
                  {t('updatePanel.hidePanel')}
                </button>
                <span className="spacer" />
                <button type="button" className="btn tiny btn-primary" disabled>
                  {t('updateBanner.downloadingShort')}
                  {download?.percent != null ? ` ${download.percent.toFixed(0)}%` : ''}
                </button>
              </>
            ) : downloaded && autoUpdatable ? (
              <>
                <button type="button" className="btn tiny btn-ghost" onClick={onDismiss}>
                  {t('updatePanel.later')}
                </button>
                <span className="spacer" />
                <button type="button" className="btn tiny" onClick={() => void openRelease()}>
                  <DialogIcon name="link" size={11} />
                  {t('updatePanel.viewDownload')}
                </button>
                <button type="button" className="btn tiny btn-primary" onClick={() => void installNow()}>
                  <DialogIcon name="power" size={11} />
                  {t('updatePanel.restartAndInstall')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn tiny btn-ghost" onClick={onDismiss}>
                  {t('updatePanel.later')}
                </button>
                <span className="spacer" />
                {autoUpdatable ? (
                  <>
                    <button
                      type="button"
                      className="btn tiny"
                      onClick={() => void openRelease()}
                      {...tipProps(t('updateBanner.viewRelease'))}
                    >
                      <DialogIcon name="link" size={11} />
                      {t('updatePanel.viewDownload')}
                    </button>
                    <button
                      type="button"
                      className="btn tiny btn-primary"
                      onClick={() => void startDownload()}
                    >
                      <DialogIcon name={downloadFailed ? 'refresh' : 'import'} size={11} />
                      {downloadFailed ? t('updatePanel.retryDownload') : t('updatePanel.downloadUpdate')}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn tiny btn-primary" onClick={() => void openRelease()}>
                    <DialogIcon name="link" size={11} />
                    {t('updatePanel.viewDownload')}
                  </button>
                )}
              </>
            )}
          </footer>
        </div>
      ) : null}
    </div>
  )
}

/**
 * 边界组件：更新提示是增强功能，任何渲染异常都只收起横幅，绝不连带主页白屏。
 */
class UpdateBannerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.warn('[updater] 自动更新横幅渲染失败（已忽略）:', error)
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function UpdateBanner(props: UpdateBannerProps) {
  return (
    <UpdateBannerBoundary>
      <UpdateBannerContent {...props} />
    </UpdateBannerBoundary>
  )
}

export default UpdateBanner