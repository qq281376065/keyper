import { useRef } from 'react'
import { VirtualRows } from './VirtualRows'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'

export interface StringLine {
  no: number
  text: string
}

export interface VirtualStringLinesProps {
  lines: StringLine[]
  filterKey?: string
  /** 是否允许折行。折行后由 VirtualRows 实测行高 */
  wrap: boolean
  /** 双击进入编辑 */
  onDoubleClick?: () => void
  /** 搜索态：把一行按关键词切片高亮。缺省时按纯文本渲染 */
  renderLine?: (line: StringLine) => React.ReactNode
}

const lineKey = (line: StringLine): number => line.no

/** 普通文本与搜索结果共用实测行高，行号始终对应原文。 */
export function VirtualStringLines({
  lines,
  filterKey,
  wrap,
  onDoubleClick,
  renderLine,
}: VirtualStringLinesProps) {
  const { t } = useI18n()
  const scrollRef = useRef<HTMLDivElement | null>(null)

  return (
    <div
      ref={scrollRef}
      className={`text-block mono${wrap ? '' : ' nowrap'}`}
      onDoubleClick={onDoubleClick}
      {...tipProps({ text: t('virtualStringLines.doubleClickEdit'), placement: 'bottom' })}
    >
      <div className="text-line-list">
        <VirtualRows
          key={wrap ? 'wrap' : 'nowrap'}
          rows={lines}
          filterKey={filterKey}
          rowKey={lineKey}
          scrollRef={scrollRef}
          estimateHeight={22}
          overscan={12}
          renderRow={(line) => (
            <div className="text-line">
              <span className="line-no mono">{line.no}</span>
              <pre className="line-text mono">{renderLine ? renderLine(line) : line.text}</pre>
            </div>
          )}
        />
      </div>
    </div>
  )
}

export default VirtualStringLines
