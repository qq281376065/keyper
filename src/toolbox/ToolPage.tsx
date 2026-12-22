import { lazy, Suspense, type ReactNode } from 'react'
import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { TOOLBOX_TOOLS } from './tools'
import { JsonViewerTool } from './tools/json/JsonViewerTool'
import { TimestampTool } from './tools/TimestampTool'
import { NumExtractTool } from './tools/NumExtractTool'
import { S2tTool } from './tools/S2tTool'
import { PasswordTool } from './tools/PasswordTool'
import { MarkdownTool } from './tools/MarkdownTool'
import { Base64Tool } from './tools/Base64Tool'
import { RadixTool } from './tools/RadixTool'
import { ImageBase64Tool } from './tools/ImageBase64Tool'
import { CsvJsonTool } from './tools/CsvJsonTool'
import { JwtTool } from './tools/JwtTool'
import { RegexTool } from './tools/RegexTool'
import { KeySignTool } from './tools/KeySignTool'
import { XmlTool } from './tools/XmlTool'
import { PhpJsonTool } from './tools/PhpJsonTool'
import { SqlFormatTool } from './tools/SqlFormatTool'
import { WebSocketTool } from './tools/WebSocketTool'
import { EncodingTool } from './tools/EncodingTool'
import { Md5Tool } from './tools/Md5Tool'
import { ReadonlyCompareTool } from './tools/ReadonlyCompareTool'
import './toolbox.css'
import './tools/tools.css'
import './tools/dev/dev-tools.css'

export interface ToolPageProps {
  /** 工具 id（对应 TOOLBOX_TOOLS 里的条目） */
  toolId: string
  /** 非激活页签隐藏但保持挂载（与 Workspace 一致，保留内部状态） */
  hidden?: boolean
}

// Only load parsers and generators when their tab opens.
const Compare = lazy(() => import('./tools/extra/Compare'))
const extraTools = {
  textdiff: Compare,
  jsondiff: Compare,
  cron: lazy(() => import('./tools/extra/Cron')),
  uuid: lazy(() => import('./tools/extra/Ids')),
  batchtext: lazy(() => import('./tools/extra/Batch')),
  yamljson: lazy(() => import('./tools/extra/Yaml')),
  mask: lazy(() => import('./tools/extra/Mask')),
  qrcode: lazy(() => import('./tools/extra/Qr')),
  ttl: lazy(() => import('./tools/extra/Ttl')),
  sets: lazy(() => import('./tools/extra/Sets')),
  capacity: lazy(() => import('./tools/extra/Capacity')),
  keygen: lazy(() => import('./tools/extra/Keys')),
}

/** 已接入真实功能的工具 → 页面主体 */
function renderToolContent(toolId: string, hidden?: boolean): ReactNode {
  switch (toolId) {
    case 'json':
      return <JsonViewerTool hidden={hidden} />
    case 'timestamp':
      return <TimestampTool />
    case 'numextract':
      return <NumExtractTool />
    case 's2t':
      return <S2tTool />
    case 'password':
      return <PasswordTool />
    case 'markdown':
      return <MarkdownTool />
    case 'base64':
      return <Base64Tool />
    case 'radix':
      return <RadixTool />
    case 'imgb64':
      return <ImageBase64Tool />
    case 'csvjson':
      return <CsvJsonTool />
    case 'jwt':
      return <JwtTool />
    case 'regex':
      return <RegexTool />
    case 'keysign':
      return <KeySignTool />
    case 'xmlfmt':
      return <XmlTool />
    case 'phpjson':
      return <PhpJsonTool />
    case 'sqlfmt':
      return <SqlFormatTool />
    case 'websocket':
      return <WebSocketTool />
    case 'encoding':
      return <EncodingTool />
    case 'md5':
      return <Md5Tool />
    case 'readonlycompare':
      return <ReadonlyCompareTool />
    default:
      return null
  }
}

/**
 * 工具页：选中工具箱里的工具后，右侧内容区新增的页签内容。
 *
 * 结构：
 *   · 46px 标准页头 —— 工具图标色块 + 名称 + BETA（占位工具另有占位标记与置灰操作位）；
 *   · 主体：已就绪的工具挂载对应内容，未就绪的工具显示占位提示。
 *
 * 样式全部在 toolbox.css 的 `.tool-page*` 命名空间与 ./tools/tools.css 的 `.tk-*`
 * 命名空间下，颜色走主题令牌 + `--toolbox-hue`（九套皮肤自动适配），
 * 不依赖也不影响其他模块；JSON 查看器自身样式收口在 ./tools/json/json-viewer.css（.jv-*）。
 */
export function ToolPage({ toolId, hidden }: ToolPageProps) {
  const { t } = useI18n()
  const tool = TOOLBOX_TOOLS.find((item) => item.id === toolId)
  if (!tool) return null

  const name = t(tool.label)
  const isJsonViewer = !!tool.ready && tool.id === 'json'
  const Extra = extraTools[tool.id as keyof typeof extraTools]
  const content = Extra ? (
    <Suspense fallback={<div role="status">{t('common.loading')}</div>}>
      <Extra key={tool.id} id={tool.id} hidden={hidden} />
    </Suspense>
  ) : tool.ready ? renderToolContent(tool.id, hidden) : null

  return (
    <section
      className={`tool-page toolbox-c-${tool.color}`}
      hidden={hidden}
      style={hidden ? { display: 'none' } : undefined}
      aria-label={name}
    >
      {!tool.ready && (
        <header className="tool-page-head">
          <span className="tool-page-ic">
            <DialogIcon name={tool.icon} size={16} />
          </span>
          <span className="tool-page-name">{name}</span>
          <span className="tool-page-pill">BETA</span>
          <span className="tool-page-tag">{t('toolbox.pageTag')}</span>
          <div className="tool-page-actions">
            <button type="button" className="tool-page-act" disabled aria-label={t('common.refresh')}>
              <DialogIcon name="refresh" size={13} />
            </button>
            <button type="button" className="tool-page-act" disabled aria-label={t('common.moreActions')}>
              <DialogIcon name="more" size={14} />
            </button>
          </div>
        </header>
      )}

      {content ? (
        <div className={`tool-page-body ${isJsonViewer ? 'is-json' : 'is-tool'}`}>{content}</div>
      ) : (
        <div className="tool-page-body">
          <div className="tool-page-empty">
            <span className="tool-page-ic is-lg">
              <DialogIcon name={tool.icon} size={20} />
            </span>
            <div className="tool-page-empty-title">{t('toolbox.comingSoonTitle', { name })}</div>
            <div className="tool-page-empty-desc">{t('toolbox.comingSoonDesc')}</div>
          </div>
        </div>
      )}
    </section>
  )
}

export default ToolPage
