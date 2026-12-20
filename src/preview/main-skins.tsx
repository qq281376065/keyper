/**
 * 新皮肤候选预览入口（preview-skins.html 专用）。
 *
 * 挂载的是真实 <App />（浏览器环境自动降级 mock 数据），加载与应用
 * 完全相同的样式链；差别只有三点，全部收口在本文件：
 *   1. 追加 .qa/skins-new.css —— 四套候选皮肤令牌（cream / phosphor /
 *      copper / berry），不改 main.css；
 *   2. 把候选 id 注册进 theme.ts 的 SKIN_SCHEME（运行时表），使
 *      applyTheme / resolveTheme 认识它们，App 读盘后不会把皮肤打回
 *      system 明暗档；
 *   3. 右下角悬浮切换条：四套皮肤 + 现有暗/亮对照，选择写回 mock 设置
 *      （与真实设置弹窗同一条 save 链路），刷新后保留。
 */
import { createRoot } from 'react-dom/client'
import '@/styles/main.css'
import '@/styles/components.css'
import '@/styles/tailwind.css'
import '../../.qa/skins-new.css'
import { App } from '@/App'
import { applyToDom, settings, saveSettings } from '@/services/settings'
import { SKIN_SCHEME, setThemeMode, type SkinId, type ThemeMode } from '@/services/theme'
import { SkinPreviewBar } from '@/preview/SkinPreviewBar'

/* 候选皮肤 → 明暗档。SKIN_SCHEME 是普通对象，预览期直接扩展；
   正式接入时这些条目会进 theme.ts / shared/types.ts 的类型联合。 */
const CANDIDATES: Array<{ id: string; scheme: 'dark' | 'light' }> = [
  { id: 'cream', scheme: 'light' },
  { id: 'phosphor', scheme: 'dark' },
  { id: 'copper', scheme: 'dark' },
  { id: 'berry', scheme: 'light' },
]
for (const c of CANDIDATES) {
  ;(SKIN_SCHEME as Record<string, 'dark' | 'light'>)[c.id] = c.scheme
}

/** 预览页的初始主题：#skin=<id> 优先，其次 mock 设置里已存的候选值 */
function initialTheme(): ThemeMode {
  const m = /[#&]skin=(\w+)/.exec(location.hash)
  const fromHash = m?.[1]
  if (fromHash && CANDIDATES.some((c) => c.id === fromHash)) return fromHash as ThemeMode
  if (CANDIDATES.some((c) => c.id === settings.theme)) return settings.theme as ThemeMode
  /* 候选 id 尚未进 ThemeMode 类型联合（正式接入时才加），预览期显式断言 */
  return 'cream' as ThemeMode
}

/* 首帧：字号/字体按默认设置落 DOM，主题落候选皮肤（html 内联脚本已先行一步，
   这里再落一次保证与 mock 设置一致）。 */
applyToDom()
const initial = initialTheme()
setThemeMode(initial)

/**
 * 把选择同步进 mock 设置存储与地址栏哈希。
 *
 * 不走 saveSettings 的异步链：mock 的 get 先读内存快照、save 后写回，
 * App 挂载时的 loadSettings 若与入口的 save 交错，会把旧主题覆盖回来
 * （实测 hash=graphite 却显示 midnight）。这里在 App 的 get 执行前
 * 同步改 localStorage，并等待 App 读盘完成后再校正一次 DOM。
 */
function persist(mode: ThemeMode): void {
  try {
    const KEY = 'redisdesktop:mock:settings'
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    saved.theme = mode
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    /* 隐私模式等场景写失败不影响当前会话 */
  }
  const next = `#skin=${mode}`
  if (location.hash !== next) history.replaceState(null, '', next)
}
persist(initial)
/* App 挂载后 loadSettings 异步读盘（mock 内存快照可能仍是旧主题），
   读回会把 data-theme 打回旧值 —— 延迟校正一次，保证预览页所见即所选。 */
window.setTimeout(() => setThemeMode(initial), 800)

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')

/* 与 main.tsx 相同：不加 StrictMode（App 依赖 effect 单次执行语义） */
createRoot(container).render(
  <>
    <App />
    <SkinPreviewBar
      candidates={CANDIDATES}
      onPick={(id) => {
        setThemeMode(id as SkinId)
        void saveSettings({ theme: id as ThemeMode })
        persist(id as ThemeMode)
      }}
    />
  </>,
)