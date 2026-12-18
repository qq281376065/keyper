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
 *   1. toast 的缺省定位宿主：addon 是 `#function-container`，Keyper 没有这个节点，
 *      改由 `setToastHost()` 注入（工具页挂载时传入容器元素），缺省回落到
 *      当前激活的工具页，再缺省才是视口中心。
 *   2. 所有 DOM 载体一律走 jQuery 句柄（项目既有口径），内联样式经 CSSOM 设置，
 *      不触发生产 CSP 的 `style-src 'self'` 限制。
 */
import $ from 'jquery'
import { t as translateKey } from '@/i18n'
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
 * 通用 tooltip（单例浮层 .tb-uitip；属性名 data-tip）
 * ------------------------------------------------------------------ */

const TIP_ATTR = 'data-tip'
const TIP_CLASS = 'tb-uitip'

let _uitipEl: JQuery<HTMLElement> | null = null
let _uitipTarget: Element | null = null
let _uitipBound = false

function ensureUiTip(): JQuery<HTMLElement> {
  if (!_uitipEl) {
    _uitipEl = $('<div class="' + TIP_CLASS + '"></div>').appendTo('body')
  }
  return _uitipEl
}

/** 定位：默认浮在宿主上方 6px 居中；贴顶翻到下方；越界夹回视口 */
function positionUiTip(target: Element): void {
  const tip = ensureUiTip()
  const r = target.getBoundingClientRect()
  const w = tip[0].offsetWidth
  const h = tip[0].offsetHeight
  let left = r.left + r.width / 2 - w / 2
  let top = r.top - h - 6
  if (top < 4) top = r.bottom + 6
  left = Math.max(4, Math.min(left, window.innerWidth - w - 4))
  top = Math.max(4, Math.min(top, window.innerHeight - h - 4))
  tip.css({ left: left + 'px', top: top + 'px' })
}

function showUiTip(target: Element): void {
  const text = $(target).attr(TIP_ATTR)
  if (!text) return
  ensureUiTip().text(text).addClass('on')
  positionUiTip(target)
}

/** 立即隐藏当前提示 */
export function hideTips(): void {
  if (_uitipEl) _uitipEl.removeClass('on')
  _uitipTarget = null
}

/** 初始化通用提示（幂等）：清掉上一轮残留在 body 的浮层 + 首次绑定全局委托 */
export function initTips(): void {
  $('body > .' + TIP_CLASS).remove()
  _uitipEl = null
  hideTips()
  if (_uitipBound) return
  _uitipBound = true

  $(document).on('mouseover.tbTip', (e) => {
    const $t = $(e.target as unknown as Element).closest('[' + TIP_ATTR + ']')
    if (!$t.length) return
    const t = $t[0]
    if (_uitipTarget === t) return
    _uitipTarget = t
    showUiTip(t)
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
 * 轻量 toast（单例 .tb-toast，fixed 定位在宿主中心）
 * ------------------------------------------------------------------ */

const TOAST_CLASS = 'tb-toast'
const TOAST_SKINS = ['green', 'dark']
const TOAST_SKIN_DEFAULT = 'green'

let _toastEl: JQuery<HTMLElement> | null = null
let _toastTimer: number | null = null
let _toastHost: Element | null = null

/** 注入 toast 的缺省定位宿主（工具页挂载时调用；传 null 清除） */
export function setToastHost(el: Element | null): void {
  _toastHost = el
}

/** 立即移除当前 toast 并清掉计时器 */
export function hideToast(): void {
  if (_toastTimer) {
    clearTimeout(_toastTimer)
    _toastTimer = null
  }
  if (_toastEl) {
    _toastEl.stop(true).remove()
    _toastEl = null
  }
}

/**
 * 轻反馈提示。
 * @param msg  提示文案（纯文本，内部 .text() 天然转义）
 * @param type 空字符串 = 成功；"err" = 失败
 * @param host 定位宿主（缺省：setToastHost 注入的节点 → 激活中的工具页主体 → 视口中心）
 * @param skin 皮肤（green / dark），未登记回落 green
 */
export function toast(msg: string, type?: string, host?: Element | string, skin?: string): void {
  const target: Element | null = host
    ? ($(host as string)[0] ?? null)
    : (_toastHost && _toastHost.isConnected ? _toastHost : null) ||
      document.querySelector('.tool-page:not([hidden])') ||
      null
  const r = target
    ? target.getBoundingClientRect()
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  const sk = skin && TOAST_SKINS.indexOf(skin) >= 0 ? skin : TOAST_SKIN_DEFAULT
  hideToast()
  _toastEl = $('<div>')
    .addClass(
      TOAST_CLASS +
        ' ' +
        TOAST_CLASS +
        '--' +
        sk +
        (type === 'err' ? ' ' + TOAST_CLASS + '--err' : ''),
    )
    .text(msg)
    .css({
      left: Math.round(r.left + r.width / 2) + 'px',
      top: Math.round(r.top + r.height / 2) + 'px',
    })
    .appendTo('body')
  const $el = _toastEl
  $el.css('opacity', 0).animate({ opacity: 1 }, 150, () => {
    _toastTimer = window.setTimeout(() => {
      _toastTimer = null
      $el.animate({ opacity: 0 }, 300, () => {
        $el.remove()
        if (_toastEl === $el) _toastEl = null
      })
    }, 2600)
  })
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