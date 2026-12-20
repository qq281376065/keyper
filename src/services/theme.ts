import { useSettings } from '@/services/settings'
import { defineStore } from '@/store'
import type { AppSettings } from '@shared/types'
import type { MsgKey } from '@shared/i18n'

export type ThemeMode = AppSettings['theme']
export type SkinId = Exclude<ThemeMode, 'system' | 'light' | 'dark'>
/** 实际明暗 —— 原生控件（滚动条/输入光标）只认 light|dark，皮肤需归并 */
export type ResolvedTheme = 'light' | 'dark'
/** data-theme 的实际取值：明暗主题或皮肤 id */
export type AppliedTheme = ResolvedTheme | SkinId

/** 皮肤各自归属的明暗档（colorScheme 与「当前：暗色/亮色」提示用） */
export const SKIN_SCHEME: Record<SkinId, ResolvedTheme> = {
  ocean: 'dark',
  phosphor: 'dark',
  silk: 'dark',
  orrery: 'dark',
  polar: 'dark',
  stardust: 'dark',
  plume: 'dark',
  mint: 'light',
  berry: 'light',
  iris: 'light',
  soda: 'light',
  apricot: 'light',
  moss: 'light',
  drift: 'light',
  camomile: 'light',
  shoal: 'light',
}

const SKIN_LABELS = {
  ocean: 'theme.ocean',
  phosphor: 'theme.phosphor',
  silk: 'theme.silk',
  orrery: 'theme.orrery',
  polar: 'theme.polar',
  stardust: 'theme.stardust',
  plume: 'theme.plume',
  mint: 'theme.mint',
  berry: 'theme.berry',
  iris: 'theme.iris',
  soda: 'theme.soda',
  apricot: 'theme.apricot',
  moss: 'theme.moss',
  drift: 'theme.drift',
  camomile: 'theme.camomile',
  shoal: 'theme.shoal',
} satisfies Record<SkinId, MsgKey>

/** 两处皮肤入口按同一顺序展示，先暗后亮。 */
export const SKIN_OPTIONS = (Object.keys(SKIN_SCHEME) as SkinId[]).map((value) => ({
  value,
  label: SKIN_LABELS[value],
  icon: value,
}))

/** 主题/皮肤到文案 key 的统一映射（调色盘面板包含明暗基础主题） */
export const THEME_LABEL_KEYS: Record<AppliedTheme, MsgKey> = {
  silk: 'theme.silk',
  orrery: 'theme.orrery',
  ocean: 'theme.ocean',
  phosphor: 'theme.phosphor',
  polar: 'theme.polar',
  stardust: 'theme.stardust',
  plume: 'theme.plume',
  dark: 'theme.dark',
  light: 'theme.light',
  mint: 'theme.mint',
  berry: 'theme.berry',
  iris: 'theme.iris',
  soda: 'theme.soda',
  apricot: 'theme.apricot',
  moss: 'theme.moss',
  drift: 'theme.drift',
  camomile: 'theme.camomile',
  shoal: 'theme.shoal',
}

/**
 * 调色盘面板的色样（方案三 · 柔光色盘，源自 preview-skin-panels.html）。
 *
 * 与预览稿保持同一组展示色：面板里的缩略预览是设计稿的一部分，
 * 不直接读取运行时 CSS 变量（预览时当前皮肤尚未落盘，需要独立色样）。
 */
export interface ThemePalette {
  bg: string
  card: string
  accent: string
  glow: string
  shade: string
  text: string
  dark: boolean
  /** 英文名，显示在预览卡顶部的小字标签里 */
  en: string
}

export const THEME_PALETTE: Record<AppliedTheme, ThemePalette> = {
  silk: {
    bg: '#19102f', card: '#32214e', accent: '#d5afff', glow: '#ff97cd', shade: '#7972ff',
    text: '#f5edff', dark: true, en: 'Violet Silk',
  },
  orrery: {
    bg: '#240d1b', card: '#48172a', accent: '#ffd386', glow: '#ee8546', shade: '#9d203c',
    text: '#fff0d6', dark: true, en: 'Gilded Orrery',
  },
  polar: {
    bg: '#0c1524', card: '#17304a', accent: '#96edcf', glow: '#7ea8ff', shade: '#b59cff',
    text: '#eef7f8', dark: true, en: 'Polar Veil',
  },
  stardust: {
    bg: '#1d2036', card: '#342e52', accent: '#f0c2df', glow: '#94b4ef', shade: '#e9b7b8',
    text: '#f6f1fb', dark: true, en: 'Stardust Veil',
  },
  plume: {
    bg: '#00443b', card: '#004838', accent: '#e0f08b', glow: '#00897a', shade: '#ffb576',
    text: '#fcffe5', dark: true, en: 'Peacock Brocade',
  },
  ocean: {
    bg: '#0d1420', card: '#18263b', accent: '#2fd4e6', glow: '#128fb6', shade: '#254dbe',
    text: '#e5f6ff', dark: true, en: 'Deep Ocean',
  },
  phosphor: {
    bg: '#070c08', card: '#152218', accent: '#46e871', glow: '#97f790', shade: '#1c6c47',
    text: '#dbffe1', dark: true, en: 'Phosphor',
  },
  dark: {
    bg: '#15171c', card: '#232730', accent: '#ff786e', glow: '#dc382d', shade: '#665465',
    text: '#e6e9ef', dark: true, en: 'Dark',
  },
  light: {
    bg: '#f4f5f7', card: '#ffffff', accent: '#d0342c', glow: '#ff9882', shade: '#cbd5e2',
    text: '#1c2129', dark: false, en: 'Light',
  },
  mint: {
    bg: '#e7f7ee', card: '#fbfffd', accent: '#0e8f76', glow: '#8cdec1', shade: '#47cbad',
    text: '#1e3327', dark: false, en: 'Mint',
  },
  berry: {
    bg: '#f9e2f1', card: '#fffaff', accent: '#ae1d7e', glow: '#ffbce6', shade: '#b891fa',
    text: '#2e1626', dark: false, en: 'Berry Pop',
  },
  iris: {
    bg: '#f2eefb', card: '#fbf8ff', accent: '#5f59c9', glow: '#f0bfd0', shade: '#a9dccb',
    text: '#2e2a4a', dark: false, en: 'Iris Mist',
  },
  soda: {
    bg: '#effbfb', card: '#fbfffe', accent: '#0d7e8d', glow: '#ffc7a6', shade: '#f6e7a2',
    text: '#14414b', dark: false, en: 'Sea Salt Soda',
  },
  apricot: {
    bg: '#fff5e8', card: '#fffaf3', accent: '#a95633', glow: '#ffd2aa', shade: '#e29a66',
    text: '#4b3328', dark: false, en: 'Apricot Cream',
  },
  moss: {
    bg: '#f4f7ea', card: '#fbfdf7', accent: '#3d6c52', glow: '#b0d2ad', shade: '#e3d197',
    text: '#283c30', dark: false, en: 'Moss & Dawn',
  },
  drift: {
    bg: '#e1edfc', card: '#f9fbff', accent: '#38649e', glow: '#a1c8f8', shade: '#f7ac89',
    text: '#213b5d', dark: false, en: 'Sky Voyage',
  },
  camomile: {
    bg: '#fcf6ce', card: '#fffef6', accent: '#795e16', glow: '#ffdf77', shade: '#89aaa1',
    text: '#3e4027', dark: false, en: 'Daisy Letters',
  },
  shoal: {
    bg: '#e1eae8', card: '#f9fbf9', accent: '#3c666e', glow: '#accdd5', shade: '#e6c68a',
    text: '#263f49', dark: false, en: 'Misty Ferry',
  },
}

/** 调色盘网格顺序（方案三预览稿：暗色艺术 → 暗色基础 → 明暗基础 → 亮色 → 亮色艺术） */
export const PALETTE_THEME_ORDER: AppliedTheme[] = [
  'silk',
  'orrery',
  'polar',
  'stardust',
  'plume',
  'ocean',
  'phosphor',
  'dark',
  'light',
  'mint',
  'berry',
  'iris',
  'soda',
  'apricot',
  'moss',
  'drift',
  'camomile',
  'shoal',
]

/**
 * 已移除皮肤的迁移映射。
 * forest（墨林）/ aurora（极光）/ sakura（樱花）/ mist（雾蓝）/ solarized（暖纸）下线后，
 * 老配置里还存着这些值，若不迁移，data-theme 会落到没有任何 CSS 块的值上，
 * 整个界面退回 :root 暗色。按明暗档就近映射：
 * 墨林（暗绿）→ 荧光终端，极光（亮）→ 亮色，樱花 → 莓果气泡，雾蓝 → 亮色，
 * 暖纸 → 杏桃奶油（同属暖色纸感亮色皮肤）。
 */
const RETIRED_SKINS: Record<string, ThemeMode> = {
  forest: 'phosphor',
  aurora: 'light',
  sakura: 'berry',
  mist: 'light',
  solarized: 'apricot',
}

/** 归一化主题值：未知值回 system，已下线皮肤按映射迁移 */
export function normalizeThemeMode(value: unknown): ThemeMode {
  if (typeof value !== 'string') return 'system'
  if (RETIRED_SKINS[value]) return RETIRED_SKINS[value]
  return THEME_MODES.has(value) ? (value as ThemeMode) : 'system'
}

/**
 * 与 index.html 中的防闪烁内联脚本共用同一个 key。
 *
 * 真正的持久化位置是 settings.json（`theme` 字段）；这里仍往 localStorage
 * 写一份副本，原因只有一个：index.html 的内联脚本在 React 挂载之前就要
 * 决定 `<html data-theme>`，那时还读不到主进程的 settings.json。
 * 两份值由 applyTheme 保持同步。
 */
export const THEME_STORAGE_KEY = 'keyper:theme'

/**
 * 旧存储键。
 * 项目曾用名 RedisDocter，那时把主题偏好写在 redisdocter:theme 下。
 * 改名后若不迁移，老用户重开应用会感觉"主题被重置成跟随系统" ——
 * 偏好本身还在，只是没人去读它。
 */
export const LEGACY_THEME_STORAGE_KEY = 'redisdocter:theme'

const { settings, save } = useSettings()

const media = window.matchMedia('(prefers-color-scheme: dark)')

const systemHolder = defineStore<{ value: ResolvedTheme }>({
  value: media.matches ? 'dark' : 'light',
})

const THEME_MODES = new Set<string>(['system', 'light', 'dark', ...Object.keys(SKIN_SCHEME)])

/**
 * 首次升级迁移：把 localStorage 里的旧值搬到 settings。
 *
 * 只在 settings 仍是默认值（system）而 localStorage 有明确偏好时生效，
 * 避免覆盖用户在设置界面里已经选好的值。皮肤也是主题（如 berry），
 * 必须一并迁移 —— 过去只认 light/dark，皮肤偏好会在设置文件缺失时丢失。
 * 已下线皮肤（forest/aurora/sakura/mist）经 normalizeThemeMode 就近迁移。
 */
export function migrateThemeFromStorage(): void {
  if (settings.theme !== 'system') return
  try {
    /*
     * 先看新键，再看旧键。
     * 旧键存在说明用户是改名之前就在用的 —— 把值搬到新键并清掉旧的，
     * 否则每次启动都要走一遍回退读取，且新旧两份可能逐渐不一致。
     */
    const legacy = localStorage.getItem(LEGACY_THEME_STORAGE_KEY)
    let value = localStorage.getItem(THEME_STORAGE_KEY)
    if (!value && legacy) {
      value = legacy
      localStorage.setItem(THEME_STORAGE_KEY, legacy)
      localStorage.removeItem(LEGACY_THEME_STORAGE_KEY)
    }
    if (value && (THEME_MODES.has(value) || value in RETIRED_SKINS)) {
      settings.theme = normalizeThemeMode(value)
    }
  } catch {
    /* 隐私模式等场景下读取失败，按默认处理 */
  }
}

/** 归并后的实际明暗（皮肤按各自色系归档） */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'system') return systemHolder.store.value
  if (mode === 'light' || mode === 'dark') return mode
  return SKIN_SCHEME[mode]
}

/** 落到 data-theme 的值：皮肤原样、system 取系统明暗 */
export function appliedTheme(mode: ThemeMode): AppliedTheme {
  return mode === 'system' ? systemHolder.store.value : mode
}

function apply(theme: AppliedTheme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  // 让原生控件（滚动条、输入框光标、下拉）跟随主题；皮肤归并到自身明暗档。
  // 写 data-scheme 由 CSS [data-scheme] 驱动 color-scheme，不写内联样式 ——
  // 与首帧脚本同一机制，生产 CSP style-src 'self' 下不被拦。
  root.dataset.scheme =
    theme === 'light' || theme === 'dark' ? theme : SKIN_SCHEME[theme]
}

/** 把当前主题落到 DOM，并同步 localStorage 副本（index.html 首屏脚本要读）。
 *  settings.json 可能还存着已下线皮肤（forest/aurora/sakura/mist/solarized），先归一化再应用，
 *  发现旧值时顺手写回 settings，一次性完成迁移。 */
export function applyTheme(): void {
  const raw = settings.theme as ThemeMode
  const mode = normalizeThemeMode(raw)
  if (mode !== raw) {
    settings.theme = mode
    void save({ theme: mode })
  }
  apply(appliedTheme(mode))
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    /* 写入失败不影响当前会话 */
  }
}

media.addEventListener('change', (event) => {
  systemHolder.store.value = event.matches ? 'dark' : 'light'
  applyTheme()
})

/** 仅预览主题：只切换 DOM 上的 data-theme / data-scheme，不写 settings / localStorage */
export function previewThemeMode(next: ThemeMode): void {
  apply(appliedTheme(next))
}

/** 结束悬停预览：把 DOM 恢复到当前已保存的主题 */
export function restoreThemeMode(): void {
  apply(appliedTheme(settings.theme as ThemeMode))
}

/**
 * 切换主题。
 *
 * 写 settings 而不是 localStorage —— 统一到一个配置文件里，
 * 用户备份或迁移时不用记"主题在浏览器存储、其它在 json"。
 */
export function setThemeMode(next: ThemeMode): void {
  settings.theme = next
  applyTheme()
  void save({ theme: next })
}

export function useTheme() {
  return {
    get mode(): ThemeMode {
      return settings.theme as ThemeMode
    },
    get resolved(): ResolvedTheme {
      return resolveTheme(settings.theme as ThemeMode)
    },
    get applied(): AppliedTheme {
      return appliedTheme(settings.theme as ThemeMode)
    },
    systemHolder,
    setMode: setThemeMode,
  }
}
