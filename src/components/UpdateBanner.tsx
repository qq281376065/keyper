import { DialogIcon } from '@/components/DialogIcon'
import { useI18n, type MsgKey } from '@/i18n'
import type { UpdateCenter } from '@/hooks/useUpdateCenter'

export const updateTitles: Record<UpdateCenter['stage'], MsgKey> = {
  checking: 'updatePanel.checking',
  failed: 'updatePanel.checkFailed',
  unknown: 'updatePanel.unknown',
  latest: 'updatePanel.youLatestVersion',
  available: 'updatePanel.newVersionAvailable',
  manual: 'updatePanel.manual',
  downloading: 'updateBanner.downloadingShort',
  downloaded: 'updatePanel.ready',
  error: 'updatePanel.downloadFailed',
  installing: 'updateService.installingRestart',
  'install-error': 'updatePanel.installFailed',
  done: 'updatePanel.done',
}

/** 常驻 CLI 栏只负责显示进度和重新打开同一个浮窗。 */
export function UpdateBanner({ center }: { center: UpdateCenter }) {
  const { t } = useI18n()
  const { stage, task, queued } = center
  const progress = stage === 'downloading' ? task?.percent : null
  return (
    <button
      className="s-update-banner up-status"
      data-update-trigger="status"
      aria-expanded={!!center.anchor}
      aria-label={stage === 'available' && center.target
        ? t('updateBanner.dialogLabel', { version: center.target }) : undefined}
      onClick={(event) => {
        event.stopPropagation()
        center.toggle(event.currentTarget)
      }}
    >
      <DialogIcon name={stage === 'error' || stage === 'install-error' || stage === 'failed' ? 'warning'
        : stage === 'downloading' ? 'import' : stage === 'done' ? 'check' : queued ? 'clock' : 'arrow-up'} size={13} />
      <span>{t(queued ? 'updatePanel.queued' : updateTitles[stage])}</span>
      {progress != null ? <b className="mono">{Math.round(progress)}%</b> : null}
    </button>
  )
}
