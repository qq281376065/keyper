import { useMemo, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { DialogShell } from '@/components/DialogShell'
import { Button } from '@/components/ui/button'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'
import { readerPages } from '@/utils/reader'

type Content = { text: string; partial?: boolean }

/** 原文阅读弹窗：供工具栏「更多」菜单与表格截断单元格的阅读按钮共用 */
export function TextReaderDialog({ text, partial, onClose }: Content & { onClose: () => void }) {
  return (
    <span
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <TextReader text={text} partial={partial} onClose={onClose} />
    </span>
  )
}

export function ReaderButton({ text, partial, cell }: Content & { cell?: boolean }) {
  const { t } = useI18n()
  // 打开时冻结原文，后台刷新不能悄悄改变正在查看和复制的内容。
  const [snapshot, setSnapshot] = useState<Content | null>(null)
  const label = t('valueViewer.reader')
  return <>
    <button type="button" className={cell ? 'op cell-reader' : 'tool open-reader'}
      aria-label={label} {...tipProps(label)}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); setSnapshot({ text, partial }) }}>
      <DialogIcon name="eye" size={13} />
    </button>
    {snapshot && <TextReaderDialog {...snapshot} onClose={() => setSnapshot(null)} />}
  </>
}

function TextReader({ text, partial, onClose }: Content & { onClose: () => void }) {
  const { t } = useI18n()
  const [wrap, setWrap] = useState(true)
  const [page, setPage] = useState(0)
  const [large, setLarge] = useState(false)
  const pages = useMemo(() => readerPages(text), [text])
  async function copy() {
    const ok = await copyText(text)
    globalActions.notify(ok ? 'ok' : 'err', ok ? t('memcachedValueViewer.copied', { count: text.length })
      : t('common.copyFailedCheckClipboardPermissions'))
  }
  return (
    <DialogShell icon="document" title={t('valueViewer.reader')} className="text-reader"
      description={[t('common.countCharacters', { count: text.length }),
        partial && t('valueTransfer.reasonLoadedScope')].filter(Boolean).join(' · ')}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          {t('valueFormats.treeWrap')}
        </Button>
        <Button variant="ghost" aria-pressed={large} onClick={() => setLarge(!large)}>
          {t('valueViewer.largeFont')}
        </Button>
        <span className="spacer" />
        {pages.length > 1 && <>
          <Button variant="ghost" size="icon" aria-label={t('toolbox.prevPage')} disabled={!page}
            onClick={() => setPage(page - 1)}><DialogIcon name="chevron-left" /></Button>
          <span className="mono" aria-live="polite">{page + 1} / {pages.length}</span>
          <Button variant="ghost" size="icon" aria-label={t('toolbox.nextPage')} disabled={page === pages.length - 1}
            onClick={() => setPage(page + 1)}><DialogIcon name="chevron-right" /></Button>
        </>}
        <Button onClick={() => void copy()}><DialogIcon name="copy" size={13} />
          {partial ? t('common.copy') : t('toolbox.copyAll')}
        </Button>
      </>}
    >
      <pre key={page} className="mono" tabIndex={0} data-wrap={wrap} data-large={large}>
        {text.slice(pages[page], pages[page + 1])}
      </pre>
    </DialogShell>
  )
}
