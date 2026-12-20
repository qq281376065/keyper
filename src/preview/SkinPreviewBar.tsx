/**
 * 新皮肤预览页的悬浮切换条（仅 preview-skins.html 挂载）。
 *
 * 职责单一：列出候选皮肤 + 暗/亮对照，点击回调交给入口处理
 * （setThemeMode + save + 哈希同步）。当前值订阅 settingsHolder，
 * 从应用内设置弹窗改主题时切换条同样跟随。
 *
 * 样式内联在组件里：预览工具不进 components.css，避免混入正式样式链。
 */
import { useObservable } from '@/store/subscription'
import { settingsHolder } from '@/services/settings'
import { useTheme, type ThemeMode } from '@/services/theme'

interface Candidate {
  id: string
  scheme: 'dark' | 'light'
}

const LABELS: Record<string, string> = {
  cream: '奶油橘',
  phosphor: '荧光终端',
  copper: '黄铜暖褐',
  berry: '莓果气泡',
  dark: '暗色（现有）',
  light: '亮色（现有）',
}

/* 每套的代表色：取各自 --accent，用于切换条上的色点 */
const SWATCH: Record<string, string> = {
  cream: '#E85D04',
  phosphor: '#46E871',
  copper: '#E09543',
  berry: '#C2258E',
  dark: '#dc382d',
  light: '#d0342c',
}

export function SkinPreviewBar({
  candidates,
  onPick,
}: {
  candidates: Candidate[]
  onPick: (id: ThemeMode) => void
}) {
  useObservable(settingsHolder)
  const { mode } = useTheme()
  const items: Candidate[] = [
    ...candidates,
    { id: 'dark', scheme: 'dark' },
    { id: 'light', scheme: 'light' },
  ]

  return (
    <div
      style={{
        position: 'fixed',
        right: 16,
        bottom: 48,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: 5,
        borderRadius: 999,
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        boxShadow: 'var(--shadow-panel)',
      }}
    >
      <span
        style={{
          padding: '0 8px 0 10px',
          fontSize: 'var(--fs-xs)',
          color: 'var(--text-muted)',
          whiteSpace: 'nowrap',
        }}
      >
        皮肤预览
      </span>
      {items.map((item) => {
        const on = mode === item.id
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onPick(item.id as ThemeMode)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 12px',
              borderRadius: 999,
              border: on ? '1px solid var(--accent)' : '1px solid transparent',
              background: on ? 'var(--accent-soft)' : 'transparent',
              color: on ? 'var(--text-primary)' : 'var(--text-secondary)',
              fontWeight: on ? 600 : 400,
              fontSize: 'var(--fs-sm)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: 999,
                background: SWATCH[item.id],
                flex: '0 0 auto',
              }}
            />
            {LABELS[item.id] ?? item.id}
          </button>
        )
      })}
    </div>
  )
}