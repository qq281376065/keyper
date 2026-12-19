import { useCallback, useRef } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'
import { globalActions } from '@/store/global'
import { copyText } from '@/utils/clipboard'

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