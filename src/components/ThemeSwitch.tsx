import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { DialogIcon, type DialogIconName } from '@/components/DialogIcon'
import { tipProps } from '@/components/tip'
import { useObservable } from '@/store/subscription'
import { settingsHolder } from '@/services/settings'
import {
  PALETTE_THEME_ORDER,
  THEME_LABEL_KEYS,
  THEME_PALETTE,
  previewThemeMode,
  restoreThemeMode,
  useTheme,
  type AppliedTheme,
  type ThemeMode,
  type ThemePalette,
} from '@/services/theme'
import { useI18n } from '@/i18n'

/** 方案三 · 柔光色盘（preview-skin-panels.html #3）面板宽度 */
const PANEL_WIDTH = 347
const HOVER_PREVIEW_DELAY = 155

function tileVars(palette: ThemePalette): CSSProperties {
  return {
    '--b': palette.bg,
    '--c': palette.card,
    '--a': palette.accent,
    '--g': palette.glow,
    '--s': palette.shade,
    '--t': palette.text,
  } as CSSProperties
}

function SparkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13">
      <path d="M10 3q.6 8.2 8 9-7.4.8-8 9-.7-8.2-8-9 7.3-.8 8-9ZM19 2v6m-3-3h6" />
    </svg>
  )
}

/**
 * 主题/皮肤切换 —— 方案三 · 柔光色盘。
 *
 * 点击顶栏主题图标展开悬浮色盘：顶部当前主题名 + 大块皮肤预览 +
 * 4 列圆形色石（11 套主题/皮肤 + 跟随系统「自动」）。
 * 悬停色石 155ms 后实时预览整套界面（不落盘），移开即恢复；
 * 点击才正式保存；面板保持展开，方便连续比较。
 */
export function ThemeSwitch() {
  const { t } = useI18n()
  const { mode, resolved, setMode, systemHolder } = useTheme()
  useObservable(settingsHolder)
  useObservable(systemHolder)

  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<ThemeMode | null>(null)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const previewTimer = useRef<number | null>(null)
  const previewingRef = useRef(false)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  const currentLabelKey = mode === 'system' ? 'theme.followSystem' : THEME_LABEL_KEYS[mode]
  const currentIcon: DialogIconName =
    mode === 'system' ? 'theme' : mode === 'light' ? 'sun' : mode === 'dark' ? 'moon' : mode

  /* 顶部预览卡跟随悬停项；面板底色始终使用当前已选主题，悬停时不闪动 */
  const specimenMode = hovered ?? mode
  const specimenKey: AppliedTheme = specimenMode === 'system' ? resolved : specimenMode
  const specimen = THEME_PALETTE[specimenKey]
  const surfaceKey: AppliedTheme = mode === 'system' ? resolved : mode
  const surface = THEME_PALETTE[surfaceKey]
  const panelStyle = {
    top: `${position.top}px`,
    left: `${position.left}px`,
    '--fg': surface.text,
    '--pbg': surface.card,
    '--highlight': surface.accent,
    '--on': surface.dark ? surface.bg : '#fff',
  } as CSSProperties

  function clearPreviewTimer(): void {
    if (previewTimer.current !== null) {
      window.clearTimeout(previewTimer.current)
      previewTimer.current = null
    }
  }

  function startPreview(next: ThemeMode, pointerType: string): void {
    if (pointerType === 'touch') return
    clearPreviewTimer()
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null
      previewingRef.current = true
      setHovered(next)
      previewThemeMode(next)
    }, HOVER_PREVIEW_DELAY)
  }

  function endPreview(): void {
    clearPreviewTimer()
    setHovered(null)
    if (!previewingRef.current) return
    previewingRef.current = false
    restoreThemeMode()
  }

  function close(): void {
    endPreview()
    setOpen(false)
  }

  function toggle(): void {
    if (open) {
      close()
      return
    }
    const rect = anchorRef.current?.getBoundingClientRect()
    if (rect) {
      setPosition({
        top: rect.bottom + 6,
        left: Math.max(10, Math.min(rect.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - 10)),
      })
    }
    setOpen(true)
  }

  function pick(next: ThemeMode): void {
    clearPreviewTimer()
    previewingRef.current = false
    setHovered(null)
    setMode(next)
  }

  useEffect(() => {
    if (!open) return
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      clearPreviewTimer()
      setHovered(null)
      if (previewingRef.current) {
        previewingRef.current = false
        restoreThemeMode()
      }
      setOpen(false)
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [open])

  useEffect(
    () => () => {
      clearPreviewTimer()
      if (previewingRef.current) {
        previewingRef.current = false
        restoreThemeMode()
      }
    },
    [],
  )

  return (
    <div ref={anchorRef} className="theme-switch s-theme-switch">
      <button
        className="trigger"
        {...tipProps(t('themeSwitch.theme', { name: t(currentLabelKey) }))}
        onClick={toggle}
      >
        <DialogIcon name={currentIcon} size={15} className="icon" />
      </button>

      {open ? (
        <>
          <div
            className="popover-mask skin-palette-mask"
            onClick={close}
            onContextMenu={(event) => {
              event.preventDefault()
              close()
            }}
          />
          <div
            className="skin-palette"
            role="dialog"
            aria-label={t('themePalette.title')}
            style={panelStyle}
            onPointerLeave={endPreview}
          >
            <div className="skin-pal-head">
              <h2>{t('themePalette.title')}</h2>
              <span className="skin-pal-who">
                {mode === 'system'
                  ? t('theme.followSystem')
                  : t('themePalette.current', { name: t(currentLabelKey) })}
              </span>
              <button
                type="button"
                className="skin-pal-x"
                title={t('themePalette.close')}
                aria-label={t('themePalette.close')}
                onClick={close}
              >
                <DialogIcon name="cancel" size={14} />
              </button>
            </div>

            <div className="skin-pal-feature" data-skin={specimenKey} style={tileVars(specimen)}>
              <div className="skin-pal-splash" aria-hidden="true" />
              <div className="skin-pal-inside">
                <small>
                  <SparkIcon />
                  {specimen.en}
                </small>
                <h3>{t(THEME_LABEL_KEYS[specimenKey])}</h3>
                <div className="skin-pal-dots" aria-hidden="true">
                  {[specimen.accent, specimen.glow, specimen.shade, specimen.card].map((color, index) => (
                    <i key={index} style={{ background: color }} />
                  ))}
                </div>
              </div>
            </div>

            <div className="skin-pal-grid">
              {PALETTE_THEME_ORDER.map((value) => {
                const palette = THEME_PALETTE[value]
                const label = t(THEME_LABEL_KEYS[value])
                const active = mode === value
                return (
                  <button
                    key={value}
                    type="button"
                    className="skin-pal-jewel"
                    data-skin={value}
                    aria-pressed={active}
                    title={`${label} · ${palette.en}`}
                    style={tileVars(palette)}
                    onClick={() => pick(value)}
                    onPointerEnter={(event) => startPreview(value, event.pointerType)}
                    onPointerLeave={endPreview}
                  >
                    <span className="skin-pal-stone" aria-hidden="true" />
                    <span className="skin-pal-name">{label}</span>
                    {active ? (
                      <span className="skin-pal-tick" aria-hidden="true">
                        <DialogIcon name="check" size={11} />
                      </span>
                    ) : null}
                  </button>
                )
              })}

              <button
                type="button"
                className="skin-pal-jewel"
                data-system="true"
                aria-pressed={mode === 'system'}
                aria-label={t('theme.followSystem')}
                onClick={() => pick('system')}
                onPointerEnter={(event) => startPreview('system', event.pointerType)}
                onPointerLeave={endPreview}
              >
                <span className="skin-pal-auto" aria-hidden="true">
                  <DialogIcon name="theme" size={20} />
                </span>
                <span className="skin-pal-name">{t('themePalette.auto')}</span>
                {mode === 'system' ? (
                  <span className="skin-pal-tick" aria-hidden="true">
                    <DialogIcon name="check" size={11} />
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

export default ThemeSwitch