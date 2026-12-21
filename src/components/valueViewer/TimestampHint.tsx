import { useLayoutEffect, useRef } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { hideTip, isActive, showTip, tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { fmtLocal, isNonTimeField, localParts, offsetText, pad, unixMillis } from '@/utils/timestamp'

/** 只处理 VirtualRows 正在渲染的原值，不改行模型、排序键和复制内容。 */
export function timestampHint(raw: string, hashField?: string) {
  const ms = unixMillis(raw)
  if (ms === null || (hashField && isNonTimeField(hashField))) return null
  return <TimestampHint ms={ms} milliseconds={raw.length === 13} />
}

function TimestampHint({ ms, milliseconds }: { ms: number; milliseconds: boolean }) {
  const { t } = useI18n()
  const ref = useRef<HTMLButtonElement>(null)
  const heading = t('toolbox.tsLocalTime')
  const time = fmtLocal(ms) + (milliseconds ? `.${pad(ms % 1000, 3)}` : '')
  const unit = t(milliseconds ? 'toolbox.tsMs' : 'toolbox.tsSec')
  const detail = `${offsetText(localParts(ms).offset)} · Unix ${unit}`

  function show() {
    if (ref.current) showTip(ref.current, time, 'top', true, { heading, detail })
  }

  // 切换页签、虚拟行复用或自动刷新时不能留下旧时间的悬浮框。
  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el && isActive(el)) hideTip(true)
    }
  }, [time, heading, detail])

  return (
    <button
      ref={ref}
      type="button"
      className="op timestamp-hint"
      aria-label={`${heading} ${time} ${detail}`}
      {...tipProps(time)}
      onMouseEnter={show}
      onFocus={show}
      onBlur={(event) => {
        if (isActive(event.currentTarget)) hideTip(true)
      }}
      onClick={(event) => {
        event.stopPropagation()
        show()
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isActive(event.currentTarget)) {
          event.stopPropagation()
          hideTip(true)
        }
      }}
    >
      <DialogIcon name="clock" size={13} />
    </button>
  )
}
