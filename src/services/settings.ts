import { dataRowHeight } from '@/utils/density'
import { api } from '@/api'
import { defineStore } from '@/store'
import { storeBatch } from '@/store/reactiveStore'
import type { AppSettings } from '@shared/types'
import { detectLocale, normalizeLocale, setActiveLocale, LOCALE_HTML_LANG, type LocaleCode, type MsgKey } from '@shared/i18n'

/** 界面字体候选 */
export const UI_FONTS: Array<{ value: string; label: MsgKey; stack: string }> = [
  {
    value: 'system',
    label: 'settings.systemDefault',
    stack: '"Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    value: 'yahei',
    label: 'settings.microsoftYahei',
    stack: '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif',
  },
  {
    value: 'source-han',
    label: 'settings.sourceHanSans',
    stack: '"Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
  },
  {
    value: 'pingfang',
    label: 'settings.pingfangChineseSansSerif',
    stack: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  },
]

/** 代码字体候选 */
export const MONO_FONTS: Array<{ value: string; label: MsgKey; stack: string }> = [
  {
    value: 'jetbrains-mono',
    label: 'settings.jetbrainsMono',
    stack: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
  },
  {
    value: 'cascadia',
    label: 'settings.cascadiaCode',
    stack: '"Cascadia Code", Consolas, "Courier New", monospace',
  },
  { value: 'consolas', label: 'settings.consolas', stack: 'Consolas, "Courier New", monospace' },
  { value: 'courier', label: 'settings.courierNew', stack: '"Courier New", Courier, monospace' },
]

/**
 * 键列表栏的最小宽度，同时也是默认宽度。
 * 450px 保证「树形 / 平铺 / 收藏 / 搜索」四个视图入口与右侧工具按钮不被挤压，
 * 拖动只能在此之上调整。
 */
export const KEY_BROWSER_MIN_WIDTH = 450

/** 全局设置清空树展开状态后广播给已挂载的 KeyBrowser，让它立即折叠当前树 */
export const EXPANDED_PATHS_CLEARED_EVENT = 'keyper:expanded-paths-cleared'

export const DEFAULT_SETTINGS: AppSettings = {
  fontSize: 13,
  /* 首帧兜底用系统语言；主进程读到 settings.json 后会覆盖为已保存值 */
  locale: detectLocale(typeof navigator === 'undefined' ? undefined : navigator.language),
  /* 首次启动（尚无 settings.json）跟随系统；老配置没有该字段时主进程按 false 合并 */
  followSystemLocale: true,
  uiFont: 'system',
  monoFont: 'jetbrains-mono',
  density: 'compact',
  reduceMotion: false,
  pageSize: 200,
  keySeparator: ':',
  confirmDelete: true,
  logRetentionDays: 30,
  confirmDangerousCommands: true,
  metricsIntervalSec: 2,
  slowlogAutoSec: 15,
  searchResultLimit: 1000,
  valueAutoRefreshSec: 5,
  probeIntervalSec: 15,
  slowlogWindow: 100,
  defaultPoolSize: 4,
  connectTimeoutSec: 8,
  commandTimeoutSec: 15,
  autoCheckUpdates: true,
  /* 更新通道代理：可选项，默认关闭（直连） */
  proxy: { mode: 'off', url: '' },
  /* 界面状态记忆：与主进程 DEFAULT_SETTINGS 保持一致 */
  theme: 'system',
  viewMode: 'tree',
  cliCollapsed: true,
  sidebarCollapsed: false,
  keyBrowserWidth: KEY_BROWSER_MIN_WIDTH,
  lastConnectionId: null,
  lastDb: 0,
  expandedPaths: {},
  /* 工具箱面板工具顺序：空数组 = 默认顺序（见 src/toolbox/tools.ts） */
  toolboxOrder: [],
}

/**
 * 设置是模块级单例。
 *
 * 移植说明：Vue 版用 `reactive(settings)` + `watch(deep)` 实时把字号/密度
 * 写到 CSS 变量上；React 版把「写 DOM」收敛到 setter 里显式调用 ——
 * 任何改动设置的路径都经过 save()，不依赖调度时序，反而更可控。
 */
export const settingsHolder = defineStore<AppSettings>({ ...DEFAULT_SETTINGS })

export const settings: AppSettings = settingsHolder.store

/** 当前真正生效的语言：跟随系统时实时读系统语言，否则读已保存的 locale */
export function effectiveLocale(): LocaleCode {
  if (settings.followSystemLocale) {
    return detectLocale(typeof navigator === 'undefined' ? undefined : navigator.language)
  }
  return normalizeLocale(settings.locale)
}

/**
 * 把设置落到 DOM。
 * 字号体系：--fs-base 为基准，其余字号由 calc 推导，
 * 因此调整基准字号即可整体缩放文本而不破坏布局。
 */
function applyToDom(): void {
  const root = document.documentElement
  const uiFont = UI_FONTS.find((item) => item.value === settings.uiFont) ?? UI_FONTS[0]!
  const monoFont = MONO_FONTS.find((item) => item.value === settings.monoFont) ?? MONO_FONTS[0]!

  root.style.setProperty('--fs-base', `${settings.fontSize}px`)
  const motion = settings.reduceMotion ? 'reduce' : 'system'
  if (root.dataset.motion !== motion) root.dataset.motion = motion
  root.style.setProperty('--data-row-h', dataRowHeight(settings.density) + 'px')
  root.style.setProperty('--row-h', settings.density === 'cozy' ? '28px' : settings.density === 'standard' ? '25px' : '22px')
  root.style.setProperty('--font-ui', uiFont.stack)
  root.style.setProperty('--font-mono', monoFont.stack)

  /* 语言：同步给 <html lang> 与主进程 / 非 React 代码共用的翻译入口 */
  const locale = effectiveLocale()
  root.lang = LOCALE_HTML_LANG[locale]
  setActiveLocale(locale)
}

/** 归一化键栏宽度：旧配置可能更窄甚至缺失，统一抬回下限 */
function clampKeyWidth(width: number): number {
  return Number.isFinite(width)
    ? Math.max(KEY_BROWSER_MIN_WIDTH, Math.round(width))
    : KEY_BROWSER_MIN_WIDTH
}

/** 从主进程加载设置；浏览器预览下由 mock 提供默认值 */
async function load(): Promise<void> {
  const res = await api.settings.get()
  /* 整份赋值合并为一次 store 广播（原逐字段 Object.assign 触发 N 次） */
  storeBatch(settings, () => {
    if (res.ok) Object.assign(settings, res.data)
    settings.keyBrowserWidth = clampKeyWidth(settings.keyBrowserWidth)
  })
  applyToDom()
}

/** 保存：先本地生效保证交互即时，再用主进程返回值校正 */
async function save(patch: Partial<AppSettings>): Promise<void> {
  storeBatch(settings, () => {
    Object.assign(settings, patch)
    settings.keyBrowserWidth = clampKeyWidth(settings.keyBrowserWidth)
  })
  applyToDom()
  const res = await api.settings.save(patch)
  if (res.ok) {
    storeBatch(settings, () => {
      Object.assign(settings, res.data)
      settings.keyBrowserWidth = clampKeyWidth(settings.keyBrowserWidth)
    })
    applyToDom()
  }
}

/** 修改设置但不落盘（用于输入过程中的即时预览，如字体/字号滑杆） */
function preview(patch: Partial<AppSettings>): void {
  storeBatch(settings, () => {
    Object.assign(settings, patch)
  })
  applyToDom()
}

export function useSettings() {
  return { settings, load, save, preview, applyToDom }
}

export { applyToDom, save as saveSettings }
