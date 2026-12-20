import type { ToolboxTool } from './types'

/**
 * 工具箱内置工具注册表（当前 19 个工具，4 列网格）。
 *
 * 约定：
 *   - 工具名称统一使用 `toolbox.*` i18n 命名空间；
 *   - 工具功能全部收口在本模块内，后续每个工具在自己的文件/子目录中实现
 *     （实现放 `src/toolbox/tools/<id>/`，并让 ToolPage 对相应 toolId 挂载真实内容），
 *     不改动其他业务模块；
 *   - 数组顺序即面板里的默认显示顺序（首项 = 面板第一格）；用户自定义排序见 settings.toolboxOrder。
 */
export const TOOLBOX_TOOLS: ToolboxTool[] = [
  {
    id: 'json',
    label: 'toolbox.jsonFormat',
    desc: 'toolbox.jsonDesc',
    category: 'format',
    icon: 'braces',
    color: 'purple',
    ready: true,
    keywords: ['json', 'format', 'tree', '格式化', '树形'],
  },
  {
    id: 'timestamp',
    label: 'toolbox.timestamp',
    desc: 'toolbox.tsDesc',
    category: 'convert',
    icon: 'clock',
    color: 'amber',
    ready: true,
    keywords: ['timestamp', 'unix', 'ts', '时间戳', '时间'],
  },
  {
    id: 'numextract',
    label: 'toolbox.numExtract',
    desc: 'toolbox.neDesc',
    category: 'convert',
    icon: 'search',
    color: 'blue',
    ready: true,
    keywords: ['number', 'extract', 'digits', 'ne', '数字', '提取'],
  },
  {
    id: 's2t',
    label: 'toolbox.s2t',
    desc: 'toolbox.s2tDesc',
    category: 'convert',
    icon: 'convert',
    color: 'green',
    ready: true,
    keywords: ['s2t', 't2s', 'traditional', 'simplified', '简繁', '繁简', '繁体', '简体'],
  },
  {
    id: 'password',
    label: 'toolbox.password',
    desc: 'toolbox.pwDesc',
    category: 'crypto',
    icon: 'key',
    color: 'purple',
    ready: true,
    keywords: ['password', 'generate', 'random', 'pw', '密码', '随机'],
  },
  {
    id: 'markdown',
    label: 'toolbox.markdown',
    desc: 'toolbox.mdDesc',
    category: 'dev',
    icon: 'markdown',
    color: 'purple',
    ready: true,
    keywords: ['markdown', 'md', 'editor', 'preview', '文档', '编辑器'],
  },
  {
    id: 'base64',
    label: 'toolbox.base64',
    desc: 'toolbox.b64Desc',
    category: 'crypto',
    icon: 'binary',
    color: 'blue',
    ready: true,
    keywords: ['base64', 'b64', 'encode', 'decode', 'hex', '编码', '解码', '加解密'],
  },
  {
    id: 'radix',
    label: 'toolbox.radix',
    desc: 'toolbox.radixDesc',
    category: 'convert',
    icon: 'hash',
    color: 'amber',
    ready: true,
    keywords: ['radix', 'base', 'binary', 'hex', 'oct', '进制', '二进制', '十六进制'],
  },
  {
    id: 'imgb64',
    label: 'toolbox.imgb64',
    desc: 'toolbox.imgb64Desc',
    category: 'crypto',
    icon: 'image',
    color: 'green',
    ready: true,
    keywords: ['image', 'base64', 'dataurl', 'img', '图片', '图片转base64'],
  },
  {
    id: 'csvjson',
    label: 'toolbox.csvjson',
    desc: 'toolbox.csvDesc',
    category: 'format',
    icon: 'convert',
    color: 'blue',
    ready: true,
    keywords: ['csv', 'json', 'convert', '互转', '表格'],
  },
  {
    id: 'jwt',
    label: 'toolbox.jwt',
    desc: 'toolbox.jwtDesc',
    category: 'crypto',
    icon: 'key',
    color: 'amber',
    ready: true,
    keywords: ['jwt', 'token', 'json web token', '解析'],
  },
  {
    id: 'regex',
    label: 'toolbox.regex',
    desc: 'toolbox.regexDesc',
    category: 'dev',
    icon: 'search',
    color: 'purple',
    ready: true,
    keywords: ['regex', 'regexp', 'match', '正则', '匹配'],
  },
  {
    id: 'keysign',
    label: 'toolbox.keysign',
    desc: 'toolbox.keysignDesc',
    category: 'crypto',
    icon: 'shield',
    color: 'green',
    ready: true,
    keywords: ['crypto', 'aes', 'rsa', 'hmac', 'hash', 'sha', '密钥', '签名', '加密'],
  },
  {
    id: 'xmlfmt',
    label: 'toolbox.xmlfmt',
    desc: 'toolbox.xmlDesc',
    category: 'format',
    icon: 'code',
    color: 'blue',
    ready: true,
    keywords: ['xml', 'format', 'minify', '格式化', '压缩'],
  },
  {
    id: 'phpjson',
    label: 'toolbox.phpjson',
    desc: 'toolbox.phpDesc',
    category: 'format',
    icon: 'php',
    color: 'purple',
    ready: true,
    keywords: ['php', 'array', 'json', 'var_dump', '数组', '互转'],
  },
  {
    id: 'sqlfmt',
    label: 'toolbox.sqlfmt',
    desc: 'toolbox.sqlDesc',
    category: 'format',
    icon: 'database',
    color: 'amber',
    ready: true,
    keywords: ['sql', 'format', 'mysql', 'query', '格式化', '压缩'],
  },
  {
    id: 'websocket',
    label: 'toolbox.websocket',
    desc: 'toolbox.wsDesc',
    category: 'dev',
    icon: 'link',
    color: 'accent',
    ready: true,
    keywords: ['websocket', 'ws', 'socket', 'wss', '调试', '实时'],
  },
  {
    id: 'encoding',
    label: 'toolbox.encoding',
    desc: 'toolbox.encDesc',
    category: 'convert',
    icon: 'convert',
    color: 'green',
    ready: true,
    keywords: ['url', 'unicode', 'escape', 'encode', 'decode', 'uri', '编码', '解码', '转义'],
  },
  {
    id: 'md5',
    label: 'toolbox.md5',
    desc: 'toolbox.md5Desc',
    category: 'crypto',
    icon: 'hash',
    color: 'amber',
    ready: true,
    keywords: ['md5', 'hash', 'digest', 'sign', '摘要', '哈希', '校验'],
  },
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