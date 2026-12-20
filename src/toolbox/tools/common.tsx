import { useCallback, useRef, useState, type DragEvent } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'

export const TEXT_FILE_ACCEPT = '.txt,.json,.yaml,.yml,.csv,.log,.md,.xml,.sql,.ini,.conf,text/*,application/json'
export const TEXT_FILE_MAX_BYTES = 5 * 1024 * 1024

/** 触发浏览器下载文本内容 */
export function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8'): boolean {
  if (content === '') return false
  try {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1500)
    return true
  } catch {
    return false
  }
}

export type ReadTextFileResult =
  | { ok: true; text: string }
  | { ok: false; error: 'tooLarge' | 'empty' | 'read' }

/** 读取用户选择的文本文件，统一限制大小 */
export async function readTextFile(
  file: File,
  maxBytes = TEXT_FILE_MAX_BYTES,
): Promise<ReadTextFileResult> {
  if (file.size > maxBytes) return { ok: false, error: 'tooLarge' }
  try {
    const text = await file.text()
    if (!text && file.size > 0) return { ok: false, error: 'read' }
    if (!text) return { ok: false, error: 'empty' }
    return { ok: true, text }
  } catch {
    return { ok: false, error: 'read' }
  }
}

/** 给 textarea / 卡片挂上文件拖入读取能力，返回拖拽高亮状态与事件处理 */
export function useTextDrop(
  onText: (text: string, file: File) => void,
  options: { maxBytes?: number; onError?: (kind: 'tooLarge' | 'empty' | 'read') => void } = {},
) {
  const { maxBytes = TEXT_FILE_MAX_BYTES, onError } = options
  const depth = useRef(0)
  const [dragging, setDragging] = useState(false)

  const bind = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      depth.current++
      setDragging(true)
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      depth.current = 0
      setDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (!file) return
      event.preventDefault()
      void readTextFile(file, maxBytes).then((result) => {
        if (result.ok) onText(result.text, file)
        else onError?.(result.error)
      })
    },
  }

  return { dragging, bind }
}

/** 原始文件拖入（不读取文本内容），用于 MD5 文件校验等按字节处理的场景 */
export function useFileDrop(onFile: (file: File) => void) {
  const depth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const bind = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      depth.current++
      setDragging(true)
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      depth.current = 0
      setDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (!file) return
      event.preventDefault()
      onFile(file)
    },
  }
  return { dragging, bind }
}

/** 工具通用复制 hook：复制并弹出统一 toast */
export function useToastCopy(): (text: string) => Promise<boolean> {
  const { t } = useI18n()
  return useCallback(
    async (text: string) => {
      if (!text) return false
      const ok = await copyText(text)
      globalActions.notify(ok ? 'ok' : 'err', t(ok ? 'toolbox.copied' : 'toolbox.copyFailed'))
      return ok
    },
    [t],
  )
}

/** 小型图标复制按钮（hover 提示 + 统一风格） */
export function CopyIconButton({
  value,
  label,
  className = '',
}: {
  value: string
  label: string
  className?: string
}) {
  const copy = useToastCopy()
  return (
    <button
      type="button"
      className={`tk-icon-act ${className}`}
      aria-label={label}
      {...tipProps(label)}
      onClick={(event) => {
        event.stopPropagation()
        void copy(value)
      }}
    >
      <DialogIcon name="copy" size={13} />
    </button>
  )
}

/** 带行号的等宽文本编辑区（输入 / 只读输出共用） */
export function LineEditor({
  value,
  onChange,
  placeholder,
  readOnly = false,
  ariaLabel,
  className = '',
  wrap = 'off',
}: {
  value: string
  onChange?: (value: string) => void
  placeholder?: string
  readOnly?: boolean
  ariaLabel?: string
  className?: string
  wrap?: 'off' | 'soft'
}) {
  const gutterRef = useRef<HTMLDivElement | null>(null)
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const lineCount = Math.max(1, value.split('\n').length)

  return (
    <div className={`tk-editor ${className}`}>
      <div className="tk-gutter" ref={gutterRef} aria-hidden="true">
        {Array.from({ length: lineCount }, (_, index) => (
          <span key={index}>{index + 1}</span>
        ))}
      </div>
      <textarea
        ref={areaRef}
        className="tk-editor-ta"
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        placeholder={placeholder}
        readOnly={readOnly}
        spellCheck={false}
        wrap={wrap}
        aria-label={ariaLabel}
        onScroll={() => {
          if (gutterRef.current && areaRef.current) {
            gutterRef.current.scrollTop = areaRef.current.scrollTop
          }
        }}
      />
    </div>
  )
}

/** 内置清空按钮的搜索 / 过滤输入框（与 JSON 查看器清除风格一致） */
export function ClearInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  return (
    <span className={`tk-clear-input ${className}`}>
      <span className="tk-clear-lead" aria-hidden="true">
        <DialogIcon name="search" size={13} />
      </span>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        spellCheck={false}
        autoComplete="off"
      />
      {value !== '' && (
        <button
          type="button"
          className="tk-x"
          aria-label="clear"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
        >
          <DialogIcon name="close" size={9} />
        </button>
      )}
    </span>
  )
}