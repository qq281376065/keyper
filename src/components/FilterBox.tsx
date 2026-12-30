import { DialogIcon } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useI18n } from '@/i18n'

/**
 * 值区通用的内容搜索框。
 *
 * Redis 与 Memcached 的值区都使用这一个组件：输入即过滤、带清除按钮。
 * 抽出来是为了避免两边各写一套后样式与交互漂移 ——
 * 换引擎时，搜索框的形状、位置、清除行为应当保持不变。
 */
export interface FilterBoxProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
  /** 全局查询打开时临时禁用：保留当前筛选词，退出查询后原样恢复 */
  disabled?: boolean
}

export function FilterBox({ value, onChange, placeholder, className, disabled = false }: FilterBoxProps) {
  const { t } = useI18n()

  return (
    <label className={`search-box${className ? ` ${className}` : ''}${disabled ? ' is-disabled' : ''}`}>
      <svg viewBox="0 0 16 16" className="s-icon" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5 14 14" />
      </svg>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="filter mono"
        placeholder={placeholder}
        disabled={disabled}
      />
      {value ? (
        <button
          type="button"
          className="s-clear"
          aria-label={t('filterBox.clearSearch')}
          {...tipProps(t('filterBox.clearSearch'))}
          disabled={disabled}
          onClick={(event) => {
            event.currentTarget.closest('label')?.querySelector('input')?.focus()
            onChange('')
          }}
        >
          <DialogIcon name="cancel" size={10} />
        </button>
      ) : null}
    </label>
  )
}

export default FilterBox
