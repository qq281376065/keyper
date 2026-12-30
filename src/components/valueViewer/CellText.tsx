import { ReaderButton } from '@/components/valueViewer/TextReader'
import { useLayoutEffect, useRef, useState } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'

/** 只观察当前挂载的单元格。文本本身保留全量，预览限制长度。 */
const measurements = new WeakMap<Element, () => void>()
let observer: ResizeObserver | undefined

export function CellText({ text, readable = true }: { text: string; readable?: boolean }) {
  const { t } = useI18n()
  const ref = useRef<HTMLSpanElement>(null)
  const [clipped, setClipped] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useLayoutEffect(() => {
    setExpanded(false)
  }, [text])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || expanded) return
    const multiline = /[\r\n]/.test(text)
    // 整个容器的宽度不随展开按钮显隐变化，避免在临界宽度反复切换。
    const measure = () => {
      const width = el.parentElement?.clientWidth
      if (width) setClipped(multiline || el.scrollWidth > width)
    }
    observer ??= new ResizeObserver((entries) => {
      for (const entry of entries) measurements.get(entry.target)?.()
    })
    measurements.set(el, measure)
    observer.observe(el)
    measure()
    return () => {
      observer?.unobserve(el)
      measurements.delete(el)
    }
  }, [text, expanded])
  const label = expanded ? t('valueViewer.collapseText') : t('valueViewer.expandText')
  return (
    <span className="cell-text" data-expanded={expanded}>
      <span
        ref={ref}
        className="cell-content"
        {...(clipped && !expanded ? tipProps(text.length > 600 ? text.slice(0, 600) + '…' : text) : {})}
      >{text}</span>
      {clipped && readable && <ReaderButton cell text={text} />}
      {clipped && (
        <button
          type="button"
          className="op cell-expand"
          aria-expanded={expanded}
          aria-label={label}
          {...tipProps(label)}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            setExpanded(!expanded)
          }}
        >
          <DialogIcon name="chevron-down" size={13} />
        </button>
      )}
    </span>
  )
}
