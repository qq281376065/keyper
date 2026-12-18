import { DialogIcon } from '@/components/DialogIcon'
import { useI18n } from '@/i18n'
import { TOOLBOX_TOOLS } from './tools'
import { JsonViewerTool } from './tools/json/JsonViewerTool'
import './toolbox.css'

export interface ToolPageProps {
  /** 工具 id（对应 TOOLBOX_TOOLS 里的条目） */
  toolId: string
  /** 非激活页签隐藏但保持挂载（与 Workspace 一致，将来接入真实内容时保留其内部状态） */
  hidden?: boolean
}

/**
 * 工具页（方案 02）：选中工具箱里的工具后，右侧内容区新增的页签内容。
 *
 * 结构：
 *   · 46px 标准页头 —— 工具图标色块 + 名称 + BETA（占位工具另有占位标记与置灰操作位）；
 *   · 主体：已接入的工具挂载真实内容（目前仅 `json` → JSON 查看器，见 ./tools/json/），
 *     其余工具仍为居中空态占位（图标 + 「X · 即将上线」+ 说明）。
 *
 * 样式全部在 toolbox.css 的 `.tool-page*` 命名空间下，颜色走主题令牌 +
 * `--toolbox-hue`（九套皮肤自动适配），不依赖也不影响其他模块；
 * JSON 查看器自身样式收口在 ./tools/json/json-viewer.css（.jv-* 命名空间）。
 */
export function ToolPage({ toolId, hidden }: ToolPageProps) {
  const { t } = useI18n()
  const tool = TOOLBOX_TOOLS.find((item) => item.id === toolId)
  if (!tool) return null

  const name = t(tool.label)
  /* 已接入真实功能的工具：页头不再显示占位标记/置灰操作位，主体挂载真实内容 */
  const isJsonViewer = !!tool.ready && tool.id === 'json'

  return (
    <section
      className={`tool-page toolbox-c-${tool.color}`}
      hidden={hidden}
      style={hidden ? { display: 'none' } : undefined}
      aria-label={name}
    >
      {/* 已接入真实功能的 JSON 查看器不显示工具页头：工具自身已有输入/结构树/节点属性三栏面板，
          页头只保留给占位工具（图标 + 名称 + 占位标记 + 置灰操作位） */}
      {!isJsonViewer && (
        <header className="tool-page-head">
          <span className="tool-page-ic">
            <DialogIcon name={tool.icon} size={16} />
          </span>
          <span className="tool-page-name">{name}</span>
          <span className="tool-page-pill">BETA</span>
          <span className="tool-page-tag">{t('toolbox.pageTag')}</span>
          <div className="tool-page-actions">
            {/* 操作位占位：真实工具接入后再绑定动作，占位阶段置灰不响应 */}
            <button type="button" className="tool-page-act" disabled aria-label={t('common.refresh')}>
              <DialogIcon name="refresh" size={13} />
            </button>
            <button type="button" className="tool-page-act" disabled aria-label={t('common.moreActions')}>
              <DialogIcon name="more" size={14} />
            </button>
          </div>
        </header>
      )}

      {isJsonViewer ? (
        <div className="tool-page-body is-json">
          <JsonViewerTool hidden={hidden} />
        </div>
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