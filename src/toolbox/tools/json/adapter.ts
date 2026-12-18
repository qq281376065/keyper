/**
 * JSON 查看器 → Keyper 适配层（工具箱 · json 工具专用）
 *
 * 原实现来自 firefox-toolkit-addon：模块通过全局 `window.ToolKit.{i18n,util}`
 * 取词与调用 DOM 载体（复制 / 下载 / 通用提示 / toast）。迁入 Keyper 后不再有
 * `window.ToolKit`，本文件把这几项能力收敛为 ESM 模块：
 *   · `jvT(key, args)` —— 词条走 Keyper 的 i18n（`jv.*` 已并入 lang/*.ts）；
 *   · `util`          —— 与 addon `ToolKit.util` 同名同行为（copyText / downloadText /
 *                        toast / initTips / hideTips / hideToast / downloadUrl），
 *                        调用点无需改写。
 *
 * 与原实现的差异（均为适配 Keyper 运行环境所必需）：
 *   1. tooltip 与 toast 直接复用全站单例（AppTooltip / global.toast），
 *      不再在 JSON 查看器内自建 `.tb-uitip` / `.tb-toast` 第二套浮层；
 *   2. 所有 DOM 载体一律走 jQuery 句柄（项目既有口径），内联样式经 CSSOM 设置，
 *      不触发生产 CSP 的 `style-src 'self'` 限制。
 */
import $ from 'jquery'
import { t as translateKey } from '@/i18n'
import { showTip, hideTip } from '@/components/tip'
import { globalActions } from '@/store/global'
import type { MsgKey, TParams } from '@shared/i18n'

/** 取词（jv.* 命名空间）。args 为 `{name}` 占位符取值表 */
export function jvT(key: string, args?: TParams): string {
  return translateKey(key as MsgKey, args)
}

/* ------------------------------------------------------------------ *
 * 剪贴板 / 下载（DOM 载体）
 * ------------------------------------------------------------------ */

/** 同步复制，返回是否成功（boolean）。Electron 渲染进程里 execCommand("copy") 同步语义最稳 */
export function copyTextSync(text: unknown): boolean {
  const s = String(text === undefined || text === null ? '' : text)
  let ok = false
  const $ta = $('<textarea>')
    .val(s)
    .css({ position: 'fixed', left: '-9999px', top: '0', opacity: '0' })
    .appendTo(document.body)
  try {
    ($ta[0] as HTMLTextAreaElement).select()
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  $ta.remove()
  return !!ok
}

/**
 * 异步复制，Promise<boolean>。
 * 先用同步通道（execCommand("copy")：点击回调里同步执行，Electron 与浏览器预览都稳，
 * 也不会弹 navigator.clipboard 的授权询问）；同步通道失败或不可用时再回落 navigator.clipboard。
 */
export function copyText(text: unknown): Promise<boolean> {
  const s = String(text === undefined || text === null ? '' : text)
  if (copyTextSync(s)) return Promise.resolve(true)
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(s).then(
      () => true,
      () => false,
    )
  }
  return Promise.resolve(false)
}

/** 下载一个 URL（http(s) / data: / blob:） */
export function downloadUrl(url: string, filename?: string): void {
  const $a = $('<a>')
    .attr({ href: url, download: filename || '' })
    .appendTo(document.body)
  $a[0].click()
  $a.remove()
}

/** 下载一段文本（Blob + 内存 URL）。revokeDelay 毫秒后回收 URL，默认 1000 */
export function downloadText(
  text: string,
  filename: string,
  mime?: string,
  revokeDelay?: number,
): void {
  const type = mime || 'text/plain;charset=utf-8'
  const url = URL.createObjectURL(new Blob([text], { type }))
  downloadUrl(url, filename)
  setTimeout(() => URL.revokeObjectURL(url), revokeDelay || 1000)
}

/* ------------------------------------------------------------------ *
 * 通用 tooltip（复用全站 AppTooltip 单例；属性名 data-tip）
 * ------------------------------------------------------------------ */

const TIP_ATTR = 'data-tip'

let _uitipTarget: Element | null = null
let _uitipBound = false

/** 立即隐藏当前提示 */
export function hideTips(): void {
  _uitipTarget = null
  hideTip(true)
}

/** 初始化通用提示（幂等）：绑一次全局 [data-tip] 委托，之后新增元素自动生效 */
export function initTips(): void {
  hideTips()
  if (_uitipBound) return
  _uitipBound = true

  $(document).on('mouseover.tbTip', (e) => {
    const $t = $(e.target as unknown as Element).closest('[' + TIP_ATTR + ']')
    if (!$t.length) return
    const t = $t[0]
    if (_uitipTarget === t) return
    _uitipTarget = t
    const text = $t.attr(TIP_ATTR) || ''
    if (!text) return
    /* 与全局 tipProps 同口径：短标签单行，长文本交给 AppTooltip 换行（≤ 40 字） */
    showTip(t, text, 'top', text.length <= 40)
  })
  $(document).on('mouseout.tbTip', (e) => {
    if (!_uitipTarget) return
    const related = (e as unknown as { relatedTarget?: Node | null }).relatedTarget ?? null
    if (related && _uitipTarget.contains(related)) return
    hideTips()
  })
  /* 捕获阶段必须用原生 addEventListener（jQuery .on 没有捕获语义） */
  document.addEventListener('mousedown', hideTips, true)
  document.addEventListener('scroll', hideTips, true)
  $(window).on('blur.tbTip resize.tbTip', hideTips)
}

/* ------------------------------------------------------------------ *
 * 轻反馈 toast（复用全站 global.toast，不再维护第二套浮层）
 * ------------------------------------------------------------------ */

/** 立即清除当前全局 toast */
export function hideToast(): void {
  globalActions.clearToast()
}

/**
 * 轻反馈提示。
 * @param msg  提示文案
 * @param type "err" = 失败，其余按成功
 */
export function toast(msg: string, type?: string): void {
  const text = String(msg ?? '')
  if (!text) return
  globalActions.notify(type === 'err' ? 'err' : 'ok', text)
}

/** 与 addon `ToolKit.util` 对齐的聚合出口（模块内 `util.xxx` 调用点零改动） */
export const util = {
  copyText,
  copyTextSync,
  downloadText,
  downloadUrl,
  initTips,
  hideTips,
  toast,
  hideToast,
}