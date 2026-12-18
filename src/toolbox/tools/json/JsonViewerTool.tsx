/**
 * 工具箱 · JSON 查看器（React 挂载壳）
 *
 * 真正的界面逻辑在 ./jsonViewer.ts（移植自 firefox-toolkit-addon，jQuery 驱动的
 * 自绘模块，init(container) 后把模板注入容器）。本组件只负责生命周期：
 *   · 挂载：init(container)，并把容器登记为 toast 的缺省定位宿主；
 *   · 卸载：destroy()（模块会清掉 body 上的浮层、全局委托与 body 类）；
 *   · 语言切换：locale 变化时销毁重建 —— 模块模板里的文案在 init 时一次性取词；
 *   · 页签切走（hidden）：调用 _suspend() 收起菜单 / 下拉 / 弹窗，避免浮层残留在
 *     其他工具页或连接页上（模块内部的右键菜单与标签溢出菜单挂在 body 直系）。
 *
 * 样式：./json-viewer.css（.jv-* 命名空间）+ ./fa/fontawesome.min.css（图标字体）。
 */
import { useEffect, useRef } from 'react'
import { useI18n } from '@/i18n'
import { hideTips, hideToast, setToastHost } from './adapter'
import jsonViewer from './jsonViewer'
import './fa/fontawesome.min.css'
import './json-viewer.css'

interface JsonViewerInstance {
  init: (container: Element | JQuery<HTMLElement>) => void
  _suspend?: () => void
  destroy: () => void
}

const viewer = jsonViewer as unknown as JsonViewerInstance

export interface JsonViewerToolProps {
  /** 页签非激活时为 true（与 ToolPage 的 hidden 同步） */
  hidden?: boolean
}

export function JsonViewerTool({ hidden }: JsonViewerToolProps) {
  const { locale } = useI18n()
  const hostRef = useRef<HTMLDivElement | null>(null)

  /* 挂载 / 语言切换：重建模块（locale 进依赖，切语言后模板按新语言重新取词） */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    setToastHost(el)
    viewer.init(el)
    return () => {
      viewer.destroy()
      hideToast()
      hideTips()
      setToastHost(null)
    }
  }, [locale])

  /* 切到其他页签时收起模块挂在 body 上的浮层 */
  useEffect(() => {
    if (hidden) viewer._suspend?.()
  }, [hidden])

  return <div ref={hostRef} className="jv-mount" />
}

export default JsonViewerTool