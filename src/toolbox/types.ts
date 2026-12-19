import type { DialogIconName } from '@/components/DialogIcon'
import type { MsgKey } from '@shared/i18n'

/** 工具磁贴的语义色（映射到面板样式里的 --toolbox-color） */
export type ToolboxColor = 'blue' | 'green' | 'amber' | 'purple' | 'pink' | 'accent'

/** 工具箱分类（供顶部胶囊筛选栏分组过滤） */
export type ToolboxCategory = 'format' | 'crypto' | 'convert' | 'dev'

/**
 * 工具箱中的一个工具条目。
 *
 * 工具箱本身只负责入口、搜索与网格展示；具体工具功能通过 `onSelect`
 * 注入，且所有工具实现都放在本模块（src/toolbox）内，避免与其他模块冲突。
 */
export interface ToolboxTool {
  /** 稳定唯一 id，作为渲染 key 与后续接入真实功能时的路由标识 */
  id: string
  /** 工具名称（i18n key，放在 toolbox.* 命名空间下） */
  label: MsgKey
  /** 一句话功能简介（i18n key，悬停/聚焦时在底栏展示） */
  desc: MsgKey
  /** 工具所属分类 */
  category: ToolboxCategory
  /** 图标（来自 DialogIcon 公共图标集合） */
  icon: DialogIconName
  /** 语义色，决定图标底色与 hover 描边 */
  color: ToolboxColor
  /** 点击工具时的行为；缺省时默认弹出「即将上线」占位提示 */
  onSelect?: () => void
  /** 是否已接入真实功能（true = 可用；缺省 = 占位工具，工具统计里计入「即将上线」） */
  ready?: boolean
  /** 额外搜索别名（可选），用于匹配非显示名的关键词 */
  keywords?: string[]
}