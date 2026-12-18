/**
 * JSON 查看器界面模板（移植自 firefox-toolkit-addon js/app/modules/json-viewer/template.js）。
 *
 * 与原模板的差异（均为适配 Keyper 所必需）：
 *   1. 去掉全部内联 style 属性（生产 CSP `style-src 'self'` 会拦截）：
 *      表头列宽改由 json-viewer.css 的 `th.jv-th-sort[data-sort=...]` 规则给出，
 *      空表体提示行改用 `.jv-grid-empty`；
 *   2. 长值弹窗为纯自绘弹窗（#jv-dlg-mask + #jv-value-dlg.jv-dlg-win，不依赖任何第三方 UI 框架），
 *      结构：页头（图标 + 标题 + 关闭）/ 内容表(.jv-dlg-kv) / 页脚按钮（复制、关闭）；
 *   3. 文案取词函数 t 由调用方注入（默认走适配层 jvT），不再依赖 window.ToolKit。
 *
 * ⛔ 模板字符串内的注释严禁出现反引号（会提前闭合模板）。
 */
export function buildTemplate(
  t: (key: string, args?: Record<string, string | number>) => string,
): string {
  return `
<div id="jv-layout">
  <!-- ============ 标签栏 ============ -->
  <div class="jv-tabs" id="jv-tabs">
    <!-- ⛔ 「新建标签」按钮**不写在这里**：它必须排在**最后一个标签之后**、且与标签同属
         滚动条容器（需求方 2026-09-27：照抄 dist/json.html 的 .tabbar 布局；原实现把按钮
         挂在标签条**外面**独立靠右，与原型不一致）。故由 renderTabs() 每次追加到条尾。
         左右箭头与两端渐隐遮罩则**必须留在条外**（class 以 jv-tabs 开头的 .jv-tabs 直系
         子元素）：它们不参与横向滚动、也不该被当成标签参与计数。
         ⛔⛔ 本段注释**严禁出现反引号**：TEMPLATE 的返回值是**模板字符串**，注释里的一个
             反引号就会提前闭合它，把后面的 HTML 文本当 JS 代码执行 ——
             症状是启动即 ReferenceError: tabs is not defined（2026-09-27 已踩，堆栈指向
             本行 col 35 的 .jv-tabs）。要强调就写「」或单引号。 -->
    <button type="button" class="jv-tabs-nav" id="jv-tabs-prev" data-tip="${t("jv.tab.tipPrev")}" aria-label="${t("jv.tab.tipPrev")}"><i class="fa-solid fa-angle-left jv-fa" aria-hidden="true"></i></button>
    <div class="jv-tabs-bar" id="jv-tabs-bar"></div>
    <!-- 方案 C（2026-10-10 需求方在 dist/jv-tabs-overflow-preview.html 四方案中改选）：
         **「⋯」按钮 + 两列网格浮层 + 顶部过滤输入框**（标签多时单列过长）。
         按钮纯图标（fa-ellipsis）；网格浮层顶部带过滤框，输入即筛（纯前端 indexOf）。
         ⛔ 右箭头 #jv-tabs-next **保留不动**（方案 C 的官方预览里左右箭头仍在，只加菜单键）。
         ⛔ 「⋯」按钮是**模板静态节点**（不随 renderTabs 重建）⇒ 可安全持句柄；
            菜单是浮层，由 openMore() 挂到 **body 直系** 并用 position:fixed + JS 现算坐标 ——
            不能留在 .jv-tabs 内：它是 z-index:2 的层叠上下文，对外只算 2 级，
            会被下方 z-index:3 的吸顶行（.jv-root）盖住（见 app.css .jv-tabs 段注释）。
         ⛔ 本段注释严禁反引号（TEMPLATE 是模板字符串，见上方说明）。 -->
    <button type="button" class="jv-tabs-nav" id="jv-tabs-next" data-tip="${t("jv.tab.tipNext")}" aria-label="${t("jv.tab.tipNext")}"><i class="fa-solid fa-angle-right jv-fa" aria-hidden="true"></i></button>
    <button type="button" class="jv-tabs-more ico" id="jv-tabs-more" data-tip="${t("jv.tab.tipMore")}" aria-label="${t("jv.tab.tipMore")}" aria-haspopup="menu" aria-expanded="false">
      <i class="fa-solid fa-ellipsis jv-fa" aria-hidden="true"></i>
      <span class="jv-tabs-more-n" id="jv-tabs-more-n" hidden></span>
    </button>
    <div class="jv-tabs-fade left" id="jv-tabs-fade-l"></div>
    <div class="jv-tabs-fade right" id="jv-tabs-fade-r"></div>
  </div>
  <!-- ============ 三栏容器 ============ -->
  <div class="jv-columns">
  <!-- ============ West：JSON 输入 ============ -->
  <section class="jv-panel jv-west">
    <div class="jv-ph"><i class="fa-solid fa-database jv-fa" aria-hidden="true"></i><span class="jv-ph-title">${t("jv.input.title")}</span><button type="button" class="jv-btn jv-mini jv-ph-right jv-fold" data-fold="west" data-tip="${t("jv.common.fold")}" aria-label="${t("jv.common.fold")}"><i class="fa-solid fa-caret-left jv-fa" aria-hidden="true"></i></button></div>
    <div class="jv-pb">
      <div class="jv-toolbar">
        <button type="button" class="jv-btn" data-act="parse"><i class="fa-solid fa-arrows-rotate jv-fa" aria-hidden="true"></i>${t("jv.parse")}</button>
        <span class="jv-sep"></span>
        <button type="button" class="jv-btn jv-dd-btn" data-dd="format" data-tip="${t("jv.input.tipFormat")}">
          <i class="fa-solid fa-align-left jv-fa" aria-hidden="true"></i>${t("jv.format")}
        </button>
        <button type="button" class="jv-btn jv-dd-btn" data-dd="convert" data-tip="${t("jv.input.tipConvert")}">
          <i class="fa-solid fa-code jv-fa" aria-hidden="true"></i>${t("jv.input.btnConvert")}
        </button>
        <button type="button" class="jv-btn jv-dd-btn" data-dd="file" data-tip="${t("jv.input.tipFile")}">
          <i class="fa-solid fa-database jv-fa" aria-hidden="true"></i>${t("jv.input.btnFile")}
        </button>
        <span class="jv-sep"></span>
        <button type="button" class="jv-btn" data-act="clear"><i class="fa-solid fa-trash-can jv-fa" aria-hidden="true"></i>${t("jv.clear")}</button>
      </div>
      <div class="jv-input-wrap">
        <div class="jv-gutter" id="jv-gutter">1</div>
        <textarea id="jv-text" spellcheck="false" placeholder="${t("jv.input.placeholder")}"></textarea>
      </div>
      <div class="jv-optbar">
        <label><input type="checkbox" id="jv-auto" checked>${t("jv.autoParse")}</label>
        <span class="jv-charcount" id="jv-charcount">${t("jv.input.chars", { n: 0 })}</span>
      </div>
      <div class="jv-status" id="jv-status">${t("jv.input.idle")}</div>
    </div>
  </section>

  <div class="jv-split" data-split="west" data-tip="${t("jv.common.dragWidth")}"></div>

  <!-- ============ Center：结构树 ============ -->
  <section class="jv-panel jv-center">
    <div class="jv-ph">
      <i class="fa-solid fa-sitemap jv-fa" aria-hidden="true"></i>
      <span class="jv-ph-title">${t("jv.tree.title")}</span>
      <!-- 节点规模徽标（节点数 · 深度）：解析完成后由 updateTreeStat() 填充；无数据时保持 hidden -->
      <span class="jv-tree-stat" id="jv-tree-stat" hidden></span>
      <!-- 卡头右侧工具组（需求方 2026-09-27 批准的 4 项）：
           ① 徽标在上方；② 隐藏叶子值 / ③ 紧凑行高 / ④ 字号，三项均为**全局视图偏好**
             （与「显示类型图标」同类，存 state 不存 tab ⇒ 切标签保持一致）。
           ⛔ 居右靠**容器**统一 margin-left:auto：若让每个按钮各自带自动外边距，第一个按钮会
             吃掉全部剩余间隙、其余紧贴在一起（间距失控）。
           ⛔ 容器类名用 jv-ph-tools 而非 jv-ph-right —— 后者是**按钮自身**的居右类（左右栏折叠钮
             正在使用），混用会把折叠钮那套 font-size/color 串到本容器。 -->
      <div class="jv-ph-tools">
        <button type="button" class="jv-btn jv-mini jv-tree-opt" id="jv-tree-hidevals"
          data-tip="${t("jv.tree.tipHideVals")}" aria-label="${t("jv.tree.tipHideVals")}">
          <i class="fa-solid fa-quote-right jv-fa" aria-hidden="true"></i>
        </button>
        <button type="button" class="jv-btn jv-mini jv-tree-opt" id="jv-tree-compact"
          data-tip="${t("jv.tree.tipCompact")}" aria-label="${t("jv.tree.tipCompact")}">
          <i class="fa-solid fa-bars-staggered jv-fa" aria-hidden="true"></i>
        </button>
        <button type="button" class="jv-btn jv-mini jv-tree-opt" id="jv-tree-font"
          data-tip="${t("jv.tree.tipFontSize")}" aria-label="${t("jv.tree.tipFontSize")}">
          <i class="fa-solid fa-font jv-fa" aria-hidden="true"></i>
        </button>
        <button type="button" class="jv-btn jv-mini jv-tree-opt jv-tree-fs-btn" id="jv-tree-fs"
          data-tip="${t("jv.tree.tipFullscreen")}" aria-label="${t("jv.tree.tipFullscreen")}">
          <i class="fa-solid fa-expand jv-fa" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <div class="jv-pb">
      <div class="jv-toolbar jv-tree-toolbar">
        <div class="jv-search-wrap">
          <i class="jv-search-icon fa-solid fa-magnifying-glass jv-fa" aria-hidden="true"></i>
          <input id="jv-search" class="jv-search" placeholder="${t("jv.tree.searchPh")}" spellcheck="false" autocomplete="off">
          <button type="button" class="jv-search-clear" id="jv-search-clear" hidden aria-label="${t("filterBox.clearSearch")}"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></button>
        </div>
        <button type="button" class="jv-sopt" data-sopt="case" data-tip="${t("jv.tree.tipCase")}">Aa</button>
        <button type="button" class="jv-sopt" data-sopt="regex" data-tip="${t("jv.tree.tipRegex")}">.*</button>
        <button type="button" class="jv-btn jv-mini" data-dd="scope" id="jv-scope-btn" data-tip="${t("jv.tree.tipScope")}">${t("jv.tree.scopeAll")}</button>
        <span class="jv-sep"></span>
        <button type="button" class="jv-btn jv-mini" data-act="prev" data-tip="${t("jv.tree.tipPrev")}"><i class="fa-solid fa-arrow-up jv-fa" aria-hidden="true"></i></button>
        <button type="button" class="jv-btn jv-mini" data-act="next" data-tip="${t("jv.tree.tipNext")}"><i class="fa-solid fa-arrow-down jv-fa" aria-hidden="true"></i></button>
        <span class="jv-match-count" id="jv-match-count"></span>
        <span class="jv-sep"></span>
        <button type="button" class="jv-btn jv-dd-btn" data-dd="expand" data-tip="${t("jv.tree.tipExpand")}">
          <i class="fa-solid fa-angles-down jv-fa" aria-hidden="true"></i>${t("jv.tree.btnExpand")}
        </button>
        <button type="button" class="jv-btn" data-act="jump" data-tip="${t("jv.tree.tipJump")}">
          <i class="fa-solid fa-crosshairs jv-fa" aria-hidden="true"></i>${t("jv.tree.btnJump")}
        </button>
        <button type="button" class="jv-btn jv-dd-btn" data-dd="view" data-tip="${t("jv.tree.tipView")}">
          <i class="fa-solid fa-eye jv-fa" aria-hidden="true"></i>${t("jv.tree.btnView")}
        </button>
      </div>
      <div class="jv-jump-bar" id="jv-jump-bar" hidden>
        <div class="jv-jump-field">
          <input id="jv-jump-input" placeholder="${t("jv.tree.jumpPh")}" spellcheck="false" autocomplete="off">
          <button type="button" class="jv-search-clear" id="jv-jump-clear" hidden aria-label="${t("filterBox.clearSearch")}"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></button>
        </div>
        <button type="button" class="jv-btn jv-btn-primary" data-act="jump-go"><i class="fa-solid fa-crosshairs jv-fa" aria-hidden="true"></i>${t("jv.tree.btnJumpGo")}</button>
        <button type="button" class="jv-btn" data-act="jump-cancel"><i class="fa-solid fa-arrow-left jv-fa" aria-hidden="true"></i>${t("jv.common.cancel")}</button>
      </div>
      <div class="jv-tree-body" id="jv-tree-body">
        <ul id="jv-tree" class="tree tree-lines"></ul>
      </div>
    </div>
  </section>

  <div class="jv-split" data-split="east" data-tip="${t("jv.common.dragWidth")}"></div>

  <!-- ============ East：节点属性 ============ -->
  <section class="jv-panel jv-east">
    <div class="jv-ph"><i class="fa-solid fa-table-list jv-fa" aria-hidden="true"></i><span class="jv-ph-title">${t("jv.props.title")}</span><button type="button" class="jv-btn jv-mini jv-ph-right jv-fold" data-fold="east" data-tip="${t("jv.common.fold")}" aria-label="${t("jv.common.fold")}"><i class="fa-solid fa-caret-right jv-fa" aria-hidden="true"></i></button></div>
    <div class="jv-pb">
      <div class="jv-path-bar">
        <div class="jv-path" id="jv-path"></div>
        <button type="button" class="jv-path-btn" id="jv-path-back" data-tip="${t("jv.props.tipBack")}" disabled>
          <i class="fa-solid fa-arrow-left jv-fa" aria-hidden="true"></i>
        </button>
        <button type="button" class="jv-path-btn" id="jv-path-copy" data-tip="${t("jv.props.tipCopyPath")}">
          <i class="fa-solid fa-copy jv-fa" aria-hidden="true"></i>
        </button>
      </div>
      <div class="jv-grid-bar">
        <div class="jv-filter-group">
          <button type="button" class="jv-grid-scope-btn jv-dd-btn" data-dd="gridScope" id="jv-grid-scope-btn" data-tip="${t("jv.props.tipScope")}">
            ${t("jv.props.scopeAll")}
          </button>
          <div class="jv-search-wrap">
            <i class="jv-search-icon fa-solid fa-magnifying-glass jv-fa" aria-hidden="true"></i>
            <input id="jv-grid-search" class="jv-search" placeholder="${t("jv.props.filterPh")}" spellcheck="false" autocomplete="off">
            <button type="button" class="jv-search-clear" id="jv-grid-search-clear" hidden aria-label="${t("filterBox.clearSearch")}"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></button>
          </div>
        </div>
      </div>
      <div class="jv-grid-body">
        <div class="jv-grid-frame">
        <table class="jv-grid" id="jv-grid-table">
          <thead><tr>
            <th class="jv-th-sort" data-sort="name">${t("jv.colName")}<span class="jv-sort-ind"></span></th>
            <th class="jv-th-sort" data-sort="value">${t("jv.colValue")}<span class="jv-sort-ind"></span></th>
            <th class="jv-th-sort" data-sort="type">${t("jv.colType")}<span class="jv-sort-ind"></span></th>
          </tr></thead>
          <tbody id="jv-grid-body"><tr><td colspan="3" class="jv-grid-empty">${t("jv.props.empty")}</td></tr></tbody>
        </table>
        </div>
      </div>
      <div class="jv-status jv-grid-status" id="jv-grid-stat"></div>
    </div>
  </section>
  </div><!-- /.jv-columns -->
</div>

<div class="jv-menu" id="jv-menu"></div>

<!-- 长值弹窗：自绘（窄屏遮罩 + 居中窗口；样式见 json-viewer.css 的 .jv-dlg-* 段；
     遮罩与窗口均挂在 #jv-layout 内，关闭只切 hidden，清理随容器一起走） -->
<div id="jv-dlg-mask" class="jv-dlg-mask" hidden></div>
<div id="jv-value-dlg" class="jv-dlg-win" role="dialog" aria-modal="true" aria-labelledby="jv-dlg-title" hidden>
  <div class="jv-dlg-head">
    <span class="jv-dlg-ico"><i class="fa-solid fa-code jv-fa" aria-hidden="true"></i></span>
    <span class="jv-dlg-titles">
      <span class="jv-dlg-title" id="jv-dlg-title"></span>
      <span class="jv-dlg-path" id="jv-dlg-path"></span>
    </span>
    <button type="button" class="jv-dlg-x" id="jv-dlg-x" aria-label="${t("jv.dlgClose")}"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></button>
  </div>
  <div class="jv-dlg-meta">
    <span class="jv-dlg-chip">${t("jv.dlgKeyName")} <b id="jv-dlg-name"></b></span>
    <span class="jv-dlg-chip">${t("jv.dlgCharCount")} <b id="jv-dlg-chars"></b></span>
    <span class="jv-dlg-chip jv-dlg-chip--type" id="jv-dlg-type"></span>
  </div>
  <div class="jv-dlg-body" aria-label="${t("jv.dlgFullValue")}">
    <pre class="jv-dlg-value" id="jv-dlg-value"></pre>
  </div>
  <div class="jv-dlg-foot">
    <span class="jv-dlg-esc">Esc · ${t("jv.dlgClose")}</span>
    <span class="jv-dlg-actions">
      <button type="button" class="jv-dlg-btn" id="jv-dlg-close"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i>${t("jv.dlgClose")}</button>
      <button type="button" class="jv-dlg-btn jv-dlg-btn--primary" id="jv-dlg-copy"><i class="fa-solid fa-copy jv-fa" aria-hidden="true"></i>${t("jv.dlgCopy")}</button>
    </span>
  </div>
</div>
`;
}
