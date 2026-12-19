import type { ToolboxTool } from './types'

/**
 * 工具箱内置工具注册表（当前 12 个工具 = 4 列 × 3 行）。
 *
 * 约定：
 *   - 工具名称统一使用 `toolbox.*` i18n 命名空间；
 *   - 工具功能全部收口在本模块内，后续每个工具在自己的文件/子目录中实现
 *     （实现放 `src/toolbox/tools/<id>/`，并让 ToolPage 对相应 toolId 挂载真实内容），
 *     不改动其他业务模块；
 *   - 数组顺序即面板里的默认显示顺序（首项 = 面板第一格）；用户自定义排序见 settings.toolboxOrder。
 *   - 前 5 位为已接入真实功能的工具（JSON 查看器 / 时间戳转换 / 数字提取 / 简繁体转换 / 密码生成），
 *     其余条目暂为「即将上线」占位页。
 */
export const TOOLBOX_TOOLS: ToolboxTool[] = [
  { id: 'json', label: 'toolbox.jsonFormat', icon: 'braces', color: 'purple', ready: true },
  {
    id: 'timestamp',
    label: 'toolbox.timestamp',
    icon: 'clock',
    color: 'amber',
    ready: true,
    keywords: ['timestamp', 'unix', '时间戳', '时间'],
  },
  {
    id: 'numextract',
    label: 'toolbox.numExtract',
    icon: 'search',
    color: 'blue',
    ready: true,
    keywords: ['number', 'extract', 'digits', '数字', '提取'],
  },
  {
    id: 's2t',
    label: 'toolbox.s2t',
    icon: 'convert',
    color: 'green',
    ready: true,
    keywords: ['s2t', 't2s', 'traditional', 'simplified', '简繁', '繁简', '繁体', '简体'],
  },
  {
    id: 'password',
    label: 'toolbox.password',
    icon: 'key',
    color: 'purple',
    ready: true,
    keywords: ['password', 'generate', 'random', '密码', '随机'],
  },
  { id: 'expire', label: 'toolbox.expireAnalysis', icon: 'hourglass', color: 'pink' },
  { id: 'export', label: 'toolbox.dataExport', icon: 'export', color: 'blue' },
  { id: 'import', label: 'toolbox.dataImport', icon: 'import', color: 'green' },
  { id: 'diagnose', label: 'toolbox.connectionDiag', icon: 'link', color: 'accent' },
  { id: 'speed', label: 'toolbox.commandBench', icon: 'gauge', color: 'amber' },
  { id: 'random', label: 'toolbox.randomData', icon: 'dice', color: 'pink' },
  { id: 'script', label: 'toolbox.scriptHelper', icon: 'terminal', color: 'blue' },
]

/**
 * 按自定义顺序（settings.toolboxOrder）重排工具清单。
 *
 * 归一化规则（保证工具增删 / 旧配置都不会让面板残缺或报错）：
 *   · order 为空 → 原样返回默认顺序；
 *   · order 里已登记且未重复的 id 按 order 排前；order 中未知 id（工具已下线）忽略；
 *   · 默认清单里没被 order 提到的工具（新版本新增）按默认顺序追加到末尾。
 * 返回新数组，不修改入参。
 */
export function resolveToolOrder(
  tools: readonly ToolboxTool[],
  order: readonly string[] | undefined,
): ToolboxTool[] {
  if (!order || order.length === 0) return tools.slice()
  const byId = new Map<string, ToolboxTool>()
  for (const tool of tools) byId.set(tool.id, tool)
  const out: ToolboxTool[] = []
  const used = new Set<string>()
  for (const id of order) {
    const tool = byId.get(id)
    if (tool && !used.has(id)) {
      out.push(tool)
      used.add(id)
    }
  }
  for (const tool of tools) {
    if (!used.has(tool.id)) out.push(tool)
  }
  return out
}