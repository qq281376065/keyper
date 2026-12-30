// @ts-nocheck
/* JSON 查看器（移植自 firefox-toolkit-addon js/app/json-viewer.js，界面、交互与逻辑保持一致）
 * ---------------------------------------------------------------------------
 * West: JSON 输入区（工具栏 + 行号槽 + textarea + 选项条 + 状态栏）
 * Center: 结构树（搜索 + 匹配导航 + 展开控制 + 按路径定位 + 视图控制）
 * East: 节点属性（路径栏 + 过滤 + 可排序表格 + 统计条）
 * 另有：长值弹窗 / 树与表格右键菜单 / 自定义 tooltip / toast / 可拖拽分栏 / 多标签
 *
 * ⛔ 移植差异（均不改变功能）：
 *   ① ESM 化：jQuery 走 `import $ from 'jquery'`；取词 `t` / `util` / 模板分别来自
 *      ./adapter、./template（Keyper 没有 window.ToolKit）；
 *   ② 长值弹窗：不依赖任何第三方 UI 框架，改为模块内自绘（#jv-dlg-mask + #jv-value-dlg.jv-dlg-win）；
 *   ③ boot() 内补 `var $host = $(container)`：addon 里 $host 是 main.js 赋的隐式全局，
 *      ESM 模块是严格模式，隐式全局会直接 ReferenceError；
 *   ④ 去掉 ToolKitSkin.syncToolboxBg 钩子（Keyper 无皮肤动态背景层）；
 *   ⑤ 动态拼出的 HTML 去掉内联 style 属性（列宽 / 空表行 / 图标占位改 class）——
 *      生产 CSP `style-src 'self'` 会拦截 style 属性，运行时 .css() 走 CSSOM 不受影响。
 * 文件整体为 @ts-nocheck：约 3100 行旧式 ES5，逐行补类型风险大于收益；
 * 对外的 init / _suspend / destroy 契约由 ./JsonViewerTool.tsx 按类型调用。
 */
import { LARGE_TEXT, processJson, DUPLICATE_JSON_KEYS, parseToolDocument, stringifyToolDocument } from '@/utils/jsonWork'
import { runJsonWorker } from '@/utils/jsonWorker'
import $ from 'jquery'
import { jvT, util } from './adapter'
import { buildTemplate } from './template'

  var t = jvT;
  var TEMPLATE = function () { return buildTemplate(t); };

  /* 一次初始化：注入模板后执行界面逻辑 */
  function boot(container) {
    /* ⛔ addon 里 $host 来自 main.js 的隐式全局（window.$host）；ESM 严格模式无此全局 */
    var $host = $(container);
    var MAX_NODES = 50000;
    var documentTask, matchTask, importReader, parseTimer, parsing;
    function cancelJobs() {
      clearTimeout(parseTimer);
      parseTimer = parsing = null;
      clearTimeout(searchTimer);
      clearTimeout(gridSearchTimer);
      documentTask?.abort();
      matchTask?.abort();
      importReader?.abort();
      importReader = null;
    }
    async function documentJob(job) {
      cancelJobs();
      const task = documentTask = new AbortController();
      const owner = tabs[activeIdx];
      if (job.action === "tree") parsing = task;
      status(t("common.loading"), "");
      const reply = await runJsonWorker(job, task.signal);
      if (parsing === task) parsing = null;
      if (!reply || task.signal.aborted || owner !== tabs[activeIdx] || job.text !== ta.val()) return null;
      if (reply.action === "error") {
        resetTree();
        status(errMsg({ message: reply.message }), "error");
        updateTabStatus();
        return null;
      }
      return reply;
    }
    /* 阈值 2026-09-26 需求方两次调整：90 → 80 → **40**；前缀同步为 40（需求方指定）。
     * ⚠️ 前缀 == 阈值时，长度 41 的值折叠后不再缩短（40 + 省略号），如需更短可下调前缀。 */
    var FOLD_THRESHOLD = 40, FOLD_PREFIX = 40, ELLIPSIS = "…";
    /* 结构树单行显示上限：文本按面板宽度自适应省略，真正渲染进 DOM 的字符数封顶，
     * 避免超大字符串撑爆 DOM；超过上限时直接标记为必须展示「查看」入口。 */
    var TREE_TEXT_CAP = 400;
    /* 截断态叶子 tooltip 的长度上限：全站 AppTooltip 是纯展示浮层，无内滚动，
     * 无内滚动 ⇒ 超一屏的完整值本来就看不全；且几 MB 文本 .text() + 量高会卡顿。
     * 超限只放前缀，完整值另有本行必带的「查看」胶囊兜底。 */
    var TIP_MAX = 2000;

    var SAMPLE_JSON = {
      "project": "DevToolkits",
      "version": "1.3.0",
      "enabled": true,
      "count": 3,
      "description": "这是一段刻意写得比较长的字符串值，用来演示长值折叠：超过 40 个字符时树节点只显示前 40 个字符加省略号，右侧出现「查看」入口，点击可看完整内容。",
      "tools": [
        { "id": 1, "name": "JSON 查看器", "type": "viewer", "options": { "expandAll": false, "maxDepth": 10 } },
        { "id": 2, "name": "编码转换", "type": "encoder", "options": { "modes": ["base64", "url", "hex"] } }
      ],
      "meta": {
        "author": "CodeArts",
        "tags": ["json", "tool", "chrome"],
        "stats": { "stars": 0, "forks": null }
      }
    };

    /* ⛔ 查询入口统一返回 **jQuery 集合**（项目口径：照搬来的原生 DOM 调用一律转 jQuery）。
     * q1 与 qall 语义相同 —— jQuery 集合本身就是集合；要单个用 [0]，要判空用 .length。 */
    var q1 = function (sel, root) { return $(sel, root || document); };
    function syncInputClear(inputSel, clearSel) {
      var $clr = q1(clearSel);
      if ($clr.length) { $clr.prop("hidden", !q1(inputSel).val()); }
    }
    function syncSearchClear() { syncInputClear("#jv-search", "#jv-search-clear"); }
    /* ⛔ q1 / qall 本为**同一实现的两个别名**（jQuery 集合本身就是集合，"取一个"用 [0]）。
     *   保留双名仅为调用点可读性（单数 / 复数语义提示），实现只此一份、勿再复制。 */
    var qall = q1;
    /* 元素工厂 —— 返回 **jQuery 集合**（本模块已全量 jQuery 化，2026-09-26）。
     * ⛔ 三条必守规矩，本文件在改造中三条全踩过：
     *   ① **判空一律用 `.length`** —— 空 jQuery 集合是 **truthy** ⇒ `if (el(...))` 恒真；
     *      原先 `if (li)` / `if (rootLi)` / `if (cli)` 这类守卫会**静默失效**，
     *      后面的 `.attr()` 打在空集上无操作、`li[0].offsetTop` 读成 undefined ⇒ NaN。
     *      故「没有」一律返回 `$()`（空集合），**不返回 null**（null 会让 `.length` 抛错）。
     *   ② **data-* 一律走 `.attr()`，不用 `.data()`** —— `.data()` 会把 `data-depth="2"`
     *      读成**数字 2**，而本文件多处是 `=== "0"` / `=== "1"` 的**字符串**比较
     *      （depth / islast / expanded）⇒ 换 `.data()` 会静默判不等、功能整段失效。
     *   ③ 需要**原生专有**成员时显式取 `[0]`：offsetTop / offsetWidth / offsetHeight /
     *      clientHeight / getBoundingClientRect() / select() / click() / contains()。 */
    function el(tag, cls, html) {
      var $n = $("<" + tag + ">");
      if (cls) { $n.attr("class", cls); }
      if (html !== undefined && html !== null) { $n.html(html); }
      return $n;
    }
    function esc(s) {
      return String(s === undefined || s === null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    /* 图标已统一为 Font Awesome solid（需求方：全部用 fa 系列 + 统一实心风格）：
     * 原内联 SVG sprite 全量移除；本表把内部 symbol 名映射到 FA 类名 ⇒ JS 侧调用点
     * svg("i-xxx") / svg(it.ico) 零改动，只换实现。 */
    var FA_ICON = {
      "i-data": "database",
      "i-tree": "sitemap",
      "i-props": "table-list",
      "i-theme": "circle-half-stroke",
      "i-search": "magnifying-glass",
      "i-up": "arrow-up",
      "i-down": "arrow-down",
      "i-parse": "arrows-rotate",
      "i-format": "align-left",
      "i-mini": "compress",
      "i-unesc": "code",
      "i-clear": "trash-can",
      "i-sample": "flask",
      "i-eye": "eye",
      "i-target": "crosshairs",
      "i-sort": "arrow-down-short-wide",
      "i-filter": "filter",
      "i-stats": "chart-simple",
      "i-copy": "copy",
      "i-csv": "file-csv",
      "i-export": "file-export",
      "i-import": "file-import",
      "i-quote": "quote-left",
      "i-ts": "file-code",
      "i-uniq": "layer-group",
      "i-refresh": "rotate",
      "i-arrow-left": "arrow-left",
      "i-arrow-right": "arrow-right",
      "i-caret": "caret-down",
      "i-angles-down": "angles-down",
      "i-angles-up": "angles-up",
      "i-tri-left": "caret-left",
      "i-tri-right": "caret-right",
      "i-expand": "angles-down",
      "i-collapse": "angles-up",
      /* 标签栏左右切换箭头 + 右键菜单新增图标（需求方 2026-09-27）。
         ⛔ 五个都要先在 css/lib/fontawesome.min.css 里核过码点 —— FA 字体已**不是子集**，
            但仍不接受「凭印象写类名」：写错只会渲染出一个空方块，且是**静默**的。 */
      "i-angle-left": "angle-left",
      "i-angle-right": "angle-right",
      "i-plus": "plus",
      "i-pen": "pen",
      "i-xmark": "xmark",
      "i-clone": "clone",
      "i-thumbtack": "thumbtack",
      "i-list": "list",
      "i-tag": "tag",
      "i-font": "font",
      "i-code": "code"
    };
    function svg(id) {
      var fa = FA_ICON[id];
      return fa ? '<i class="fa-solid fa-' + fa + ' jv-fa" aria-hidden="true"></i>' : "";
    }

    function parseJsonSafe(text) {
      if (typeof text !== "string") { return { ok: false, error: { code: "notString" } }; }
      if (!text.trim()) { return { ok: false, error: { code: "empty" } }; }
      try {
        return { ok: true, data: parseToolDocument(text) };
      } catch (e) {
        var msg = String(e.message || e);
        var pos = -1, line = 0, col = 0;
        var m1 = msg.match(/line (\d+) column (\d+)/i);
        var m2 = msg.match(/position (\d+)/i);
        var m3 = msg.match(/\(line (\d+) column (\d+)\)/i);
        if (m3) { line = +m3[1]; col = +m3[2]; }
        else if (m1) { line = +m1[1]; col = +m1[2]; }
        if (m2) { pos = +m2[1]; }
        if (pos < 0 && line > 0) {
          var lines = text.split("\n"), p = 0;
          for (var i = 0; i < line - 1 && i < lines.length; i++) { p += lines[i].length + 1; }
          pos = p + Math.max(0, col - 1);
        }
        return { ok: false, error: { code: "parse", message: msg, pos: pos, line: line, col: col } };
      }
    }
    function isContainer(v) {
      return v !== null && typeof v === "object" && !(v instanceof String);
    }
    function countNodes(v, limit) {
      var n = 0;
      (function walk(x) {
        if (++n > limit || !isContainer(x)) return;
        Object.keys(x).forEach(function (k) { walk(x[k]); });
      })(v);
      return n > limit ? -1 : n;
    }
    function depthOf(v) {
      if (Array.isArray(v)) {
        if (!v.length) { return 1; }
        var m = 0;
        v.forEach(function (x) { m = Math.max(m, depthOf(x)); });
        return 1 + m;
      }
      if (isContainer(v)) {
        var ks = Object.keys(v);
        if (!ks.length) { return 1; }
        var d = 0;
        ks.forEach(function (k) { d = Math.max(d, depthOf(v[k])); });
        return 1 + d;
      }
      return 0;
    }
    function countKeys(v) {
      var n = 0;
      (function walk(x) {
        if (Array.isArray(x)) { x.forEach(walk); }
        else if (isContainer(x)) {
          Object.keys(x).forEach(function (k) { n++; walk(x[k]); });
        }
      })(v);
      return n;
    }
    /* ⛔ 复制统一走 util.copyText（本模块原先自持 fallbackCopy 载体，已收敛）；
     *   保留本地别名 copyText，使原 4 处调用点零改动。
     *   ⚠️ 此处**不得**再声明名为 `t` 的局部变量 —— 会遮蔽模块级 i18n 取词函数
     *      （原实现正是 `var t = String(s…)`，属文件头注释列出的 4 处遮蔽点之一；改后该遮蔽点消失）。 */
    var copyText = function (s) {
      if (!util || !util.copyText) { return Promise.resolve(false); }
      return util.copyText(s);
    };
    function ancestorPaths(path) {
      if (!path || path === "root") { return []; }
      var out = ["root"], i = 4;
      while (i < path.length) {
        var c = path[i], j;
        if (c === ".") {
          j = i + 1;
          while (j < path.length && path[j] !== "." && path[j] !== "[") { j++; }
          out.push(path.slice(0, j));
          i = j;
        } else if (c === "[") {
          j = i + 1;
          while (j < path.length && path[j] !== "]") { j++; }
          out.push(path.slice(0, j + 1));
          i = j + 1;
        } else { i++; }
      }
      return out.slice(0, -1);
    }
    function parsePathSegments(path) {
      var segs = [];
      if (!path || path === "root") {
        return [{ label: "root", path: "root" }];
      }
      segs.push({ label: "root", path: "root" });
      var i = 4, acc = "root", pending = "";
      while (i < path.length) {
        var c = path[i];
        if (c === ".") {
          if (pending) {
            acc += "." + pending;
            segs.push({ label: pending, path: acc });
            pending = "";
          }
          i++;
        } else if (c === "[") {
          if (pending) {
            acc += "." + pending;
            segs.push({ label: pending, path: acc });
            pending = "";
          }
          var j = i + 1;
          while (j < path.length && path[j] !== "]") { j++; }
          var idx = path.slice(i + 1, j);
          acc += "[" + idx + "]";
          segs.push({ label: "[" + idx + "]", path: acc });
          i = j + 1;
        } else {
          pending += c;
          i++;
        }
      }
      if (pending) {
        acc += "." + pending;
        segs.push({ label: pending, path: acc });
      }
      return segs;
    }
    function findNodeByPath(path) {
      if (!state.root) { return null; }
      if (!path || path === "root") { return state.root; }
      if (state.nodeMap[path]) { return state.nodeMap[path]; }
      var keys = [], i = 4;
      while (i < path.length) {
        var c = path[i];
        if (c === ".") {
          var j = i + 1;
          while (j < path.length && path[j] !== "." && path[j] !== "[") { j++; }
          keys.push(path.slice(i + 1, j));
          i = j;
        } else if (c === "[") {
          var j2 = i + 1;
          while (j2 < path.length && path[j2] !== "]") { j2++; }
          keys.push(path.slice(i + 1, j2));
          i = j2 + 1;
        } else { i++; }
      }
      var node = state.root;
      for (var k = 0; k < keys.length; k++) {
        if (!node.children) { return null; }
        var key = keys[k], found = null;
        for (var m = 0; m < node.children.length; m++) {
          var ch = node.children[m];
          if (ch.key === "[" + key + "]" || ch.key === key) { found = ch; break; }
        }
        if (!found) { return null; }
        node = found;
      }
      return node;
    }
    /* 遍历整棵**节点树**（含尚未渲染成行的层级）。
     * ⛔ 不要用 state.nodeMap 代替：它只记录 renderLi 已渲染的行，默认收起时只有 root
     *   ⇒ 搜索 / 过滤 / 统计会漏掉全部深层节点。 */
    function walkNodes(fn) {
      if (!state.root) { return; }
      (function rec(n) {
        fn(n);
        if (n.children) { n.children.forEach(rec); }
      })(state.root);
    }

    /* ======================================================================
       状态
       ====================================================================== */
    var state = {
      root: null, nodeMap: {},
      selected: null,
      matches: [], matchIdx: -1, matchSet: {},
      autoParse: true,
      ctxNode: null, ctxRow: null, dlgValue: "",
      searchCase: false, searchRegex: false, searchScope: "all",
      filterOnly: false, visibleSet: {},
      sortMode: "none", showIcons: true,
      /* 结构树视图偏好（需求方 2026-09-27 批准的 3 项）—— 均为**全局**偏好：与 showIcons 同类，
         存 state 而不进 tab（切标签保持一致）。三者一律靠 body 类生效、**不触发重渲染**：
         懒渲染树只渲染已展开的行，重渲染既昂贵又不会更新未渲染的节点，纯 CSS 切换才既即时又零成本。 */
      hideVals: false, treeCompact: false, treeFont: "md",
      gridNode: null, gridRows: [],
      gridFilter: "",
      gridFilterScope: "all",
      gridSort: { col: null, dir: "asc" },
      history: []
    };

    /* ======================================================================
       多标签状态管理
       ====================================================================== */
    var tabs = [];
    var activeIdx = 0;
    var tabIdSeq = 0;
    var tabsBar = q1("#jv-tabs-bar");
    /* ⛔ 没有 tabsAddBtn 句柄：按钮每轮 renderTabs 都重建 ⇒ 句柄会指向被丢弃的旧节点
     *   （jQuery 事件绑在元素自身上，detach 后不报错但**永远不再触发**）。
     *   点击一律走 tabsBar 上的**委托**（见下），与标签的点击/双击同一入口。
     * —— 左右箭头与渐隐遮罩相反：它们是模板里的**静态**节点、一次生成不再重建 ⇒ 可以安全持句柄。 */
    var tabsPrev = q1("#jv-tabs-prev"), tabsNext = q1("#jv-tabs-next");
    /* 「⋯」菜单按钮（方案 C）与其溢出计数徽标：模板静态节点 ⇒ 可安全持句柄（与箭头同理）。
     * 按钮是**纯图标**（无文字）⇒ 右遮罩起点用固定口径（见 app.css .jv-tabs-fade.right）。 */
    var tabsMore = q1("#jv-tabs-more"), tabsMoreN = q1("#jv-tabs-more-n");
    var tabsFadeL = q1("#jv-tabs-fade-l"), tabsFadeR = q1("#jv-tabs-fade-r");

    /* ---- 标签栏溢出：左右切换 / 两端渐隐（方案 C：‹ › ⋯，菜单键为网格浮层）----
     * 口径与预览页 dist/jv-tabs-overflow-preview.html 方案 C 完全一致：宽高与滚动位置**一律现算**，
     * 绝不缓存布尔值 —— 标签数、标签名长度、窗口宽度任一变化都会改变溢出状态。
     * ⛔ 溢出阈值用 `> 1` 而不是 `> 0`：亚像素舍入会造出 0.5px 的「假溢出」，箭头会无故冒出来。 */
    function tabsMetrics() {
      var bar = tabsBar[0];
      if (!bar) { return { max: 0, x: 0, over: false }; }
      var max = Math.max(0, bar.scrollWidth - bar.clientWidth);
      return { max: max, x: bar.scrollLeft, over: max > 1 };
    }
    /* 未在视野内的标签索引：「⋯」菜单的数据源，同时用作徽标计数。
     * ⛔ 口径 = 只要有任一部分露出视野外就算「未显示」（贴合用户直觉）；阈值 ±1 抵消亚像素舍入。
     * ⛔ 坐标同 tabEnsureVisible：`.jv-tabs-bar` 已设 position:relative ⇒ 它是 offsetParent，
     *   offsetLeft 即条内坐标，与 scrollLeft 同坐标系。 */
    function tabsHiddenIdx() {
      var bar = tabsBar[0], out = [];
      if (!bar) { return out; }
      var l0 = bar.scrollLeft, r0 = l0 + bar.clientWidth;
      tabsBar.find(".jv-tab").each(function () {
        var l = this.offsetLeft, r = l + this.offsetWidth;
        if (r > r0 + 1 || l < l0 - 1) { out.push(parseInt($(this).attr("data-idx"), 10)); }
      });
      return out;
    }
    function tabsSync() {
      var m = tabsMetrics();
      /* 左右箭头（方案 C 保持原状）：同一份 overflow 判据，各自按方向置灰。 */
      tabsPrev.toggleClass("hide", !m.over);
      tabsPrev.toggleClass("off", m.x <= 0);
      tabsNext.toggleClass("hide", !m.over);
      tabsNext.toggleClass("off", m.x >= m.max - 1);
      tabsFadeL.toggleClass("on", m.over && m.x > 1);
      tabsFadeR.toggleClass("on", m.over && m.x < m.max - 1);
      /* 「⋯」菜单按钮：与箭头同判据（仅在真的溢出时出现）；徽标 = 未显示标签数。
       * ⛔ 计数为 0 时用 hidden 收起，而不是渲染「0」—— 溢出但恰好全部可见的瞬间不该显示零。 */
      var hid = tabsHiddenIdx();
      tabsMore.toggleClass("hide", !m.over);
      tabsMoreN.text(hid.length).prop("hidden", !hid.length);
      /* 菜单开着时同步刷新：滚动 / 切换 / 增删标签都会改变「未显示」集合 */
      if (moreOpen) { renderMoreList(); positionMore(); }
    }
    function tabStep(dir) {
      var m = tabsMetrics();
      if (!m.over) { return; }
      /* 一屏的 70%，但不小于 120px —— 标签窄时一屏能装十几个，整屏翻会转晕；保底 120px 保证
         连点方向键总有可见位移（否则会出现「点了没动」的错觉）。 */
      var by = Math.max(120, Math.round(tabsBar[0].clientWidth * 0.7));
      tabsBar[0].scrollLeft = Math.max(0, Math.min(m.x + dir * by, m.max));
      tabsSync();
    }
    /* 激活标签滚入视野。⛔ 直接改 scrollLeft，**不用** scrollIntoView({smooth})：
     *   smooth 会连带滚动**所有**可滚动祖先，且切标签时那截「飞过去」的拖影很干扰。
     * ⛔ 坐标口径：`.jv-tabs-bar` 已设 `position:relative` ⇒ 它就是标签的 offsetParent，
     *   `offsetLeft` 即「条内坐标」（与 scrollLeft 同坐标系）。若不设 relative，offsetParent
     *   会落到 `.jv-tabs`，条前的箭头（28px）+ 内距（6px）全部算进 offsetLeft ⇒ 判断恒偏 34px。 */
    function tabEnsureVisible() {
      var bar = tabsBar[0];
      var tabEl = tabsBar.find(".jv-tab.active")[0];
      if (!bar || !tabEl) { return; }
      var l = tabEl.offsetLeft, r = l + tabEl.offsetWidth, pad = 6;
      if (l < bar.scrollLeft) { bar.scrollLeft = Math.max(0, l - pad); }
      else if (r > bar.scrollLeft + bar.clientWidth) { bar.scrollLeft = r - bar.clientWidth + pad; }
      tabsSync();
    }

    /* ======================================================================
     * 标签溢出菜单（方案 C，2026-10-10 需求方由 D 改选）
     * ----------------------------------------------------------------------
     * 【口径】图标「⋯」按钮 + **两列网格浮层 + 顶部过滤输入框**（当前标签打勾）。
     *   标签很多（20+）时单列菜单会过长 ⇒ 改两列网格，顶部输入框纯前端 `indexOf` 过滤。
     *   过滤不防抖：标签名是小数据量（几十条），逐字符重排的开销可忽略。
     * ----------------------------------------------------------------------
     * 【为什么挂 body，而不是留在 .jv-tabs 内】
     *   `.jv-tabs` 是 position:relative + z-index:2 ⇒ **创建层叠上下文**，内部浮层对外只按 2 级
     *   参与比较；而 #jv-layout 内存在 z-index:3 的吸顶行 ⇒ 菜单向下展开时会被它盖住。
     *   挂到 body 直系后与 .tb-tip(9999) / .dd-menu(1000) 同处顶层上下文，按自身 z-index 比较。
     *   同族样板：自绘下拉浮层一律 `position:fixed` + JS 现算坐标（.tb-ct .ct-panel / .tb-b64 / .tb-rad）。
     * 【生命期】打开时创建、关闭时移除 ⇒ 切走页签不会在 body 留残留节点
     *   （模块 _suspend() / destroy() 另会兜底清理）。
     * 【配色】浮层在 body 直系 ⇒ 直接继承 body 上的皮肤变量（--panel-opl / --ink* / --brand*），
     *   47 套皮肤与亮暗主题**零额外适配**。
     * ====================================================================== */
    var moreOpen = false, $morePanel = null;

    function morePanel() {
      if (!$morePanel || !$morePanel[0].parentNode) {
        $morePanel = $('<div class="jv-more-panel grid" role="dialog" aria-label="'
          + esc(t("jv.tab.tipMore")) + '"></div>').appendTo("body");
      }
      return $morePanel;
    }
    /* 全量标签网格（方案 C 口径）：头部计数 + 过滤输入框 + 两列网格。
     * 每项是「状态点 + 钉 + 名字 + 打勾 + 关闭钮」的同一套结构（见 renderMoreList 注释）。 */
    function renderMoreList() {
      var hidN = tabsHiddenIdx().length;
      var h = '<div class="jv-more-hd">' + esc(t("jv.tab.moreHeadAll", { n: hidN })) + '</div>';
      /* 过滤框：⛔ 必须带 autocomplete=off（否则浏览器下拉会盖住网格）；输入即筛（见下方委托）。 */
      h += '<div class="jv-more-search">'
        + '<i class="fa-solid fa-magnifying-glass jv-fa" aria-hidden="true"></i>'
        + '<input type="text" autocomplete="off" spellcheck="false" '
        + 'placeholder="' + esc(t("jv.tab.moreFilter")) + '" aria-label="' + esc(t("jv.tab.moreFilter")) + '">'
        + '</div>';
      h += '<div class="jv-more-scroll"><div class="jv-more-grid" role="menu">';
      tabs.forEach(function (tab, i) {
        var s = tabStatus(tab);
        /* 关闭钮的渲染条件与标签栏 **完全同口径**（见 renderTabs）：仅剩一个标签不渲染、
         * 置顶标签不渲染。⛔ 关闭钮放在**菜单项按钮之外**（同级 <span role="button">）——
         * 嵌套 button 是非法 HTML，且点击会冒泡进菜单项的「切换标签」委托。 */
        var showClose = tabs.length > 1 && !tab.pinned;
        /* ⛔ data-nm = 小写标签名，**过滤专用**：过滤时不必再穿透 DOM 取 .jv-more-nm 文本。 */
        h += '<div class="jv-more-item' + (i === activeIdx ? " active" : "")
          + '" data-idx="' + i + '" data-nm="' + esc(tab.name.toLowerCase()) + '" role="menuitem">'
          /* 与标签栏**同款状态点**（三态色一致）⇒ 菜单里读到的状态与标签上一致 */
          + '<span class="jv-tab-dot' + (s === "empty" ? "" : " " + s) + '"></span>'
          + (tab.pinned ? '<i class="fa-solid fa-thumbtack jv-more-pin jv-fa" aria-hidden="true"></i>' : '')
          + '<span class="jv-more-nm">' + esc(tab.name) + '</span>'
          + (i === activeIdx ? '<i class="fa-solid fa-check jv-more-tick jv-fa" aria-hidden="true"></i>' : '')
          + (showClose
            ? '<span class="jv-tab-close" role="button" tabindex="-1" data-idx="' + i + '"'
              + ' data-tip="' + esc(t("jv.tab.tipClose")) + '" aria-label="' + esc(t("jv.tab.close")) + '">'
              + '<i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></span>'
            : '')
          + '</div>';
      });
      h += '</div></div>';
      morePanel().html(h);
    }
    /* 纯前端过滤：输入即筛（不防抖 —— 标签名几十条，重排开销可忽略）。
     * ⛔ 用 data-nm（渲染时已小写）直接比较，不再穿透 DOM 取文本；空查询恢复全部。 */
    function filterMore(q) {
      if (!$morePanel) { return; }
      var kw = (q || "").trim().toLowerCase();
      $morePanel.find(".jv-more-item").each(function () {
        var nm = this.getAttribute("data-nm") || "";
        this.style.display = (!kw || nm.indexOf(kw) >= 0) ? "" : "none";
      });
    }
    /* 现算视口坐标：默认贴按钮**左下方**并**左对齐**（按钮在标签栏最右端 ⇒ 菜单向左展开才不会出屏）；
     * 下方空间不足时翻到按钮上方。
     * ⛔ 只写 top/left，宽度交给 CSS（min/max-width）—— 与 .ct-panel 同口径。
     * ⛔ 方案 C 浮层更宽（376~452px）⇒ 左对齐按钮后必须 clamp 右边界，再 clamp 左边界（双保险）。 */
    function positionMore() {
      var btn = tabsMore[0], p = $morePanel && $morePanel[0];
      if (!btn || !p) { return; }
      var r = btn.getBoundingClientRect();
      var ph = p.offsetHeight, pw = p.offsetWidth, gap = 7;
      var vw = window.innerWidth || document.documentElement.clientWidth;
      var vh = window.innerHeight || document.documentElement.clientHeight;
      var below = (r.bottom + gap + ph) <= (vh - 8);
      p.style.top = (below ? r.bottom + gap : Math.max(8, r.top - gap - ph)) + "px";
      /* 左对齐按钮 → 若右溢出则左移 → 再兜底不左溢出（宽浮层贴右端时的标准两步 clamp）。 */
      var left = Math.min(r.left, vw - pw - 6);
      p.style.left = Math.max(6, left) + "px";
      p.style.right = "auto";
    }
    function openMore() {
      if (moreOpen || !tabsMetrics().over) { return; }
      moreOpen = true;
      renderMoreList();
      positionMore();
      tabsMore.addClass("on").attr("aria-expanded", "true");
    }
    function closeMore() {
      if (!moreOpen && !$morePanel) { return; }
      moreOpen = false;
      if ($morePanel) { $morePanel.remove(); $morePanel = null; }
      tabsMore.removeClass("on").attr("aria-expanded", "false");
    }
    function toggleMore() { if (moreOpen) { closeMore(); } else { openMore(); } }
    function tabStatus(tab) {
      if (!tab.parsed && !tab.text) return "empty";
      if (tab.parsed) return "ok";
      return "err";
    }
    function saveTabState() {
      var tab = tabs[activeIdx];
      if (!tab) return;
      tab.text = ta.val();
      // 切走时取消的解析在返回页签后重新执行。
      tab.parsed = !!state.root || !!parsing || !!parseTimer;
      tab.sortMode = state.sortMode;
      tab.searchKeyword = q1("#jv-search").val() || "";
      tab.searchCase = state.searchCase;
      tab.searchRegex = state.searchRegex;
      tab.searchScope = state.searchScope;
      tab.filterOnly = state.filterOnly;
      tab.gridFilter = state.gridFilter;
      tab.gridFilterScope = state.gridFilterScope;
      tab.gridSort = $.extend({}, state.gridSort);
      /* 保存展开路径 */
      var expandedPaths = [];
      treeUl.find("li.jv-open").each(function () {
        var p = $(this).attr("data-path");
        if (p) expandedPaths.push(p);
      });
      tab.expandedPaths = expandedPaths;
      /* 保存选中节点路径 */
      tab.selectedPath = state.selected ? state.selected.path : null;
    }
    function applyTabState(tab) {
      cancelJobs();
      ta.val(tab.text || "");
      refreshGutter(); charCount();
      /* 解析 */
      if (tab.parsed && tab.text) {
        if (tab.text.length >= LARGE_TEXT) {
          doParse(true, () => restoreTab(tab));
          return;
        }
        doParse(true);
      }
      restoreTab(tab);
    }
    function restoreTab(tab) {
      if (tab.parsed && tab.text) {
        /* 恢复展开 */
        if (tab.expandedPaths && tab.expandedPaths.length) {
          treeUl.find("li").removeClass("jv-open");
          tab.expandedPaths.forEach(function (p) { openPath(p); });
        }
        /* 恢复选中 */
        if (tab.selectedPath && tab.selectedPath !== "root") {
          var node = findNodeByPath(tab.selectedPath);
          if (node) { selectNode(node); }
        } else {
          state.selected = null;
          treeUl.find(".tree-node").removeClass("tree-node-selected");
          pathEl.text("root").attr("data-full", "root");
          gridBody.html('<tr><td colspan="3" class="jv-grid-empty">' + esc(t("jv.props.empty")) + '</td></tr>');
        }
      } else {
        state.root = null; state.selected = null;
        state.matches = []; state.matchIdx = -1; state.matchSet = {};
        state.filterOnly = false; state.visibleSet = {};
        state.gridNode = null; state.gridRows = []; state.gridFilter = "";
        state.gridFilterScope = "all";
        state.gridSort = { col: null, dir: "asc" };
        state.history = [];
        renderTree();
        gridBody.html('<tr><td colspan="3" class="jv-grid-empty">' + esc(t("jv.props.empty")) + '</td></tr>');
        showPath(null);
        updateMatchCount();
      }
      /* 恢复搜索 */
      q1("#jv-search").val(tab.searchKeyword || "");
      syncSearchClear();
      state.searchCase = !!tab.searchCase;
      state.searchRegex = !!tab.searchRegex;
      state.searchScope = tab.searchScope || "all";
      qall(".jv-sopt").each(function (i, btn) {
        var key = $(btn).attr("data-sopt");
        if (key === "case") { $(btn).toggleClass("on", state.searchCase); }
        else if (key === "regex") { $(btn).toggleClass("on", state.searchRegex); }
      });
      updateScopeBtn();
      if (tab.searchKeyword) { doSearch(tab.searchKeyword); }
      /* 恢复排序 */
      state.sortMode = tab.sortMode || "none";
      updateSortIndicators();
      /* 恢复属性表过滤 */
      q1("#jv-grid-search").val(tab.gridFilter || "");
      syncInputClear("#jv-grid-search", "#jv-grid-search-clear");
      state.gridFilterScope = tab.gridFilterScope || "all";
      state.gridSort = $.extend({ col: null, dir: "asc" }, tab.gridSort);
      updateGridScopeBtn();
      /* 恢复过滤开关 */
      state.filterOnly = !!tab.filterOnly;
      /* 状态栏：doParse 失败时已自行设过 error 状态，不覆盖 */
      if (!tab.text) {
        status(t("jv.input.idleEmpty"), "");
      } else if (state.root) {
        var n = 0; if (state.root) { (function rec(nd) { n++; if (nd.children) nd.children.forEach(rec); })(state.root); }
        status(t("jv.st.parseAutoOk", { n: n }), "ok");
      } else if (!tab.parsed) {
        /* doParse 已设过 error 状态，此处不覆盖 */;
      }
    }
    function createTab(name) {
      tabIdSeq++;
      var tab = {
        id: tabIdSeq,
        name: name || t("jv.tab.defaultName", { n: tabIdSeq }),
        text: "",
        parsed: false,
        expandedPaths: [],
        selectedPath: null,
        searchKeyword: "",
        searchCase: false,
        searchRegex: false,
        searchScope: "all",
        sortMode: "none",
        gridFilter: "",
        gridFilterScope: "all",
        gridSort: { col: null, dir: "asc" },
        filterOnly: false,
        pinned: false
      };
      tabs.push(tab);
      switchTab(tabs.length - 1);
      return tab;
    }
    function closeTab(idx) {
      if (tabs.length <= 1) {
        /* 最后一个标签：清空但不关闭 */
        doClear();
        tabs[0].text = "";
        tabs[0].parsed = false;
        tabs[0].expandedPaths = [];
        tabs[0].selectedPath = null;
        tabs[0].searchKeyword = "";
        renderTabs();
        toast(t("jv.tab.lastTab"));
        return;
      }
      /* 置顶标签禁关（需求方 2026-09-27）：UI 不渲染关闭钮；此处挡住菜单 / Ctrl+W */
      if (tabs[idx] && tabs[idx].pinned) {
        toast(t("jv.tab.pinnedNoClose"));
        return;
      }
      var wasActive = (idx === activeIdx);
      tabs.splice(idx, 1);
      if (wasActive) {
        /* 关闭的是当前标签：切换到最近的标签并恢复其状态 */
        activeIdx = Math.min(idx, tabs.length - 1);
        applyTabState(tabs[activeIdx]);
      } else if (idx < activeIdx) {
        /* 关闭的是当前标签之前的标签：仅调整索引，不切换状态 */
        activeIdx--;
      }
      /* else: 关闭的是当前标签之后的标签：索引不变，无需切换状态 */
      renderTabs();
    }
    function switchTab(idx) {
      if (idx === activeIdx && tabs[idx]) return;
      if (idx < 0 || idx >= tabs.length) return;
      saveTabState();
      activeIdx = idx;
      applyTabState(tabs[activeIdx]);
      renderTabs();
    }
    /* 关闭其他 / 关闭右侧 —— 右键菜单专属（浏览器同款语义，需求方 2026-09-27 追加）。
     * ⛔ 两个都自带**函数侧兜底**：菜单项虽然已置灰（`.jv-mi.off`），但置灰只是样式，
     *   一旦样式没生效（漏改/被覆写），点下去就会把标签删空 —— 把最后一个标签也删掉 = 整页白屏。
     *   与 closeTab() 的 `tabs.length <= 1` 同一条纪律：UI 拦一层，函数再拦一层。 */
    function closeOtherTabs(idx) {
      if (tabs.length <= 1) { return; }             /* 只剩一个 ⇒ 没有「其他」可关 */
      if (idx < 0 || idx >= tabs.length) { return; }
      /* 置顶标签一律保留（与「置顶禁关」同口径）；只关未置顶的「其他」 */
      var keepId = tabs[idx].id;
      var wasActiveId = tabs[activeIdx] ? tabs[activeIdx].id : null;
      var next = [];
      for (var i = 0; i < tabs.length; i++) {
        if (i === idx || tabs[i].pinned) { next.push(tabs[i]); }
      }
      if (next.length === tabs.length) { return; }  /* 没有可关的未置顶「其他」 */
      tabs = next;
      var newActive = -1;
      for (var j = 0; j < tabs.length; j++) {
        if (tabs[j].id === wasActiveId) { newActive = j; break; }
      }
      if (newActive < 0) {
        for (var k = 0; k < tabs.length; k++) {
          if (tabs[k].id === keepId) { newActive = k; break; }
        }
        activeIdx = newActive >= 0 ? newActive : 0;
        applyTabState(tabs[activeIdx]);
      } else {
        activeIdx = newActive;
      }
      renderTabs();
    }
    function closeRightTabs(idx) {
      if (idx >= tabs.length - 1) { return; }       /* 已在最右 ⇒ 右侧没有标签可关 */
      /* 置顶区在左侧 ⇒ 右侧通常无置顶；仍跳过 pinned，防不变量被破坏时误关 */
      var next = tabs.slice(0, idx + 1);
      for (var r = idx + 1; r < tabs.length; r++) {
        if (tabs[r].pinned) { next.push(tabs[r]); }
      }
      if (next.length === tabs.length) { return; }
      var wasActiveId = tabs[activeIdx] ? tabs[activeIdx].id : null;
      tabs = next;
      var newActive = -1;
      for (var j = 0; j < tabs.length; j++) {
        if (tabs[j].id === wasActiveId) { newActive = j; break; }
      }
      if (newActive < 0) {
        activeIdx = Math.min(idx, tabs.length - 1);
        applyTabState(tabs[activeIdx]);
      } else {
        activeIdx = newActive;
      }
      renderTabs();
    }
    /* ---- 标签拖拽排序（需求方 2026-09-27）----
     * HTML5 DnD：拖到目标标签左/右半区 ⇒ insertAt 插入点。
     * ⛔ 用 tab.id 回找 activeIdx（splice 后下标漂移，手算易错）。
     * ⛔ 拖完浏览器常再发一次 click ⇒ tabDidDrag 闸抑制 switchTab，否则会「排完又切回去」。
     * ⛔ 关闭钮 / 重命名输入上禁止起拖；仅 1 个标签时不设 draggable。 */
    var tabDragFrom = -1;
    var tabDragInsert = -1;
    var tabDidDrag = false;
    function clearTabDropMarks() {
      tabsBar.find(".jv-tab").removeClass("drop-before drop-after dragging");
    }
    function markTabDragging() {
      tabsBar.find(".jv-tab").removeClass("drop-before drop-after");
      if (tabDragFrom >= 0) {
        tabsBar.find('.jv-tab[data-idx="' + tabDragFrom + '"]').addClass("dragging");
      }
    }
    function moveTab(fromIdx, insertAt) {
      if (tabs.length <= 1) { return; }
      if (fromIdx < 0 || fromIdx >= tabs.length) { return; }
      if (insertAt < 0) { insertAt = 0; }
      if (insertAt > tabs.length) { insertAt = tabs.length; }
      /* 先删后插：insertAt 是「删除前」的落点；from 左侧的落点在删后下标不变，
         from 右侧的落点因少了一格要 -1。 */
      if (insertAt > fromIdx) { insertAt--; }
      if (insertAt === fromIdx) { return; }
      var keepId = tabs[activeIdx] ? tabs[activeIdx].id : null;
      var item = tabs.splice(fromIdx, 1)[0];
      /* 置顶区守恒：置顶标签只能落在左侧置顶区内；未置顶不得插到置顶区前面。
         此时 item 已取出，remaining 里的 pinned 数 = 仍置顶的个数。 */
      var pinnedLeft = 0;
      for (var p = 0; p < tabs.length; p++) {
        if (tabs[p].pinned) { pinnedLeft++; }
      }
      if (item.pinned) {
        if (insertAt > pinnedLeft) { insertAt = pinnedLeft; }
      } else if (insertAt < pinnedLeft) {
        insertAt = pinnedLeft;
      }
      tabs.splice(insertAt, 0, item);
      if (keepId != null) {
        var ni = -1;
        for (var i = 0; i < tabs.length; i++) {
          if (tabs[i].id === keepId) { ni = i; break; }
        }
        if (ni >= 0) { activeIdx = ni; }
      }
      tabDidDrag = true;
      renderTabs();
    }
    /* 置顶 / 取消置顶（需求方 2026-09-27）：置顶标签集中在条左侧，文案前显示图钉图标。
     * 置顶 ⇒ 移到「当前置顶区」末尾；取消 ⇒ 移到「未置顶区」开头（紧贴置顶区之后）。 */
    function togglePinTab(idx) {
      if (idx < 0 || idx >= tabs.length) { return; }
      var tab = tabs[idx];
      var keepId = tabs[activeIdx] ? tabs[activeIdx].id : null;
      tabs.splice(idx, 1);
      tab.pinned = !tab.pinned;
      var insertAt = 0;
      while (insertAt < tabs.length && tabs[insertAt].pinned) { insertAt++; }
      /* 刚置顶：落在置顶区末（insertAt 已是第一个未置顶下标 = 新区尾）；
         刚取消：同样落在 insertAt（第一个未置顶位置 = 未置顶区头）。 */
      tabs.splice(insertAt, 0, tab);
      if (keepId != null) {
        var ni = -1;
        for (var i = 0; i < tabs.length; i++) {
          if (tabs[i].id === keepId) { ni = i; break; }
        }
        if (ni >= 0) { activeIdx = ni; }
      }
      renderTabs();
    }
    /* 内联重命名 —— 双击标签 与 右键「重命名」**共用同一实现**。
     * ⛔ 输入框上的 click / mousedown 必须 stopPropagation：否则冒泡到 bar 的 click 委托
     *   ⇒ 触发 switchTab → renderTabs 把输入框整个重建掉，刚敲的字瞬间消失。
     * ⛔ finished 闸：Enter 提交后会连带产生一次 blur ⇒ 无闸会 render 两次。 */
    function startTabRename(idx) {
      if (idx < 0 || idx >= tabs.length) { return; }
      var $tab = tabsBar.find('.jv-tab[data-idx="' + idx + '"]');
      if (!$tab.length) { return; }
      var $name = $tab.find(".jv-tab-name");
      var oldName = tabs[idx].name;
      $name.html('<input class="jv-tab-name-input" value="' + esc(oldName) + '">');
      var $input = $name.find(".jv-tab-name-input");
      $input.focus().select();
      var finished = false;
      function finish(commit) {
        if (finished) { return; }
        finished = true;
        if (commit) {
          var newName = $.trim($input.val());
          if (newName) { tabs[idx].name = newName; }
        }
        renderTabs();
      }
      $input.on("blur", function () { finish(true); });
      $input.on("keydown", function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
        else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
      });
      $input.on("click mousedown", function (ev) { ev.stopPropagation(); });
    }
    function renderTabs() {
      var html = "";
      /* ⛔ 「始终保留一个标签」（需求方 2026-09-27）：**仅剩一个标签时不渲染关闭图标**
       *   （浏览器标签页同款规则）。与 closeTab() 里 `tabs.length <= 1` 的「清空但不关闭」
       *   分支互为兜底 —— 图标虽然没了，键盘 Ctrl+W 仍会走到那条分支，不会把标签删空。
       * ⛔ 置顶标签也不渲染关闭图标（须先取消置顶）；拖拽与关闭解耦 —— 多标签时仍可拖。 */
      var canDrag = tabs.length > 1;
      tabs.forEach(function (tab, i) {
        var s = tabStatus(tab);
        var cls = "jv-tab " + s + (i === activeIdx ? " active" : "") + (tab.pinned ? " pinned" : "");
        var showClose = canDrag && !tab.pinned;
        /* 提示文案 = **该标签自己的名字**（需求方 2026-09-27：悬停要看得到 tab 上的文案，
         * 而不是写死的「切换标签」）+ 该标签的解析状态。
         * ⛔ 名字来自用户输入 ⇒ 必须走 esc() 再进 data-tip（否则引号会撑破属性、注入标签）。
         * ⛔ 状态用 i18n 键拼在名字后面（仍是「这一条标签」的信息，不是通用口号）。 */
        var tipTitle = tab.name;
        if (tab.pinned) tipTitle += " — " + t("jv.tab.statusPinned");
        if (s === "ok") tipTitle += " — " + t("jv.tab.statusOk");
        else if (s === "err") tipTitle += " — " + t("jv.tab.statusErr");
        html += '<div class="' + cls + '" data-idx="' + i + '" data-tip="' + esc(tipTitle) + '"'
          + (canDrag ? ' draggable="true"' : '')
          + '>'
          /* ⛔ `hvr-ripple-in` 来自 `css/lib/hover-min.css`（方案 F「波纹内收」，需求方
             2026-09-27 在 dist/jv-tab-dot-preview 中选定）：该类提供 `::before` 的波纹盒
             （`top/right/bottom/left:-12px`、`opacity:0`、`animation-duration:1s`）与
             `@keyframes hvr-ripple-in`；css/app.css 只补「悬停标签触发 + 4 项尺寸/色彩适配」。
             ✅ 若 hover.min.css 未加载，这个类**完全无副作用**（该类只加定位与零投影），
                圆点仍是普通 6px 点 ⇒ 天然优雅降级。 */
          + '<span class="jv-tab-dot hvr-ripple-in"></span>'
          /* 置顶标识：文案前的图钉（仅 pinned 时渲染；尺寸写在 .jv-tab-pin .jv-fa，勿只写父块） */
          + (tab.pinned
            ? '<span class="jv-tab-pin" aria-hidden="true"><i class="fa-solid fa-thumbtack jv-fa"></i></span>'
            : '')
          + '<span class="jv-tab-name">' + esc(tab.name) + '</span>'
          + (showClose
            ? '<span class="jv-tab-close" data-tip="' + esc(t("jv.tab.tipClose")) + '" aria-label="' + esc(t("jv.tab.close")) + '"><i class="fa-solid fa-xmark jv-fa" aria-hidden="true"></i></span>'
            : '')
          + '</div>';
      });
      tabsBar.html(html);
      /* 「新建标签」按钮：⛔ 必须 append 到**标签条的末尾**（排在最后一个标签之后）。
       * 照抄 dist/json.html 的 renderTabs()：原型也是每轮重建时把 .tab-new 追加进 .tabbar，
       * 因此按钮随标签一起横向滚动（而不是固定钉在右侧）。jQuery 构造（el 工厂）而非拼串：
       * `t("jv.tab.new")` 一旦含引号/尖括号，拼串写法会直接破坏属性；.attr() 由 jQuery 转义。 */
      tabsBar.append(
        el("button", "jv-tabs-add", '<i class="fa-solid fa-plus jv-fa" aria-hidden="true"></i>')
          .attr("type", "button")
          .attr("data-tip", t("jv.tab.tipNew"))
          .attr("aria-label", t("jv.tab.new"))
      );
      /* 激活标签滚入视野 + 重算箭头/遮罩显隐 —— 新建、关闭、重命名（名字变长/变短）都会
         改变溢出状态，故与渲染同批收口，不另设调用点。 */
      tabEnsureVisible();
      /* 初始化 tooltip */
      util.initTips();
    }
    function updateTabStatus() {
      var tab = tabs[activeIdx];
      if (!tab) return;
      tab.parsed = !!state.root;
      tab.text = ta.val();
      renderTabs();
    }

    /* 初始化第一个标签 */
    tabs.push({
      id: ++tabIdSeq,
      name: t("jv.tab.defaultName", { n: 1 }),
      text: "",
      parsed: false,
      expandedPaths: [],
      selectedPath: null,
      searchKeyword: "",
      searchCase: false,
      searchRegex: false,
      searchScope: "all",
      sortMode: "none",
      gridFilter: "",
      gridFilterScope: "all",
      gridSort: { col: null, dir: "asc" },
      filterOnly: false,
      pinned: false
    });
    renderTabs();

    /* 标签栏事件委托 */
    tabsBar.on("click", function (e) {
      /* 拖拽排序刚结束：浏览器常再发一次 click ⇒ 抑制，避免「排完又切到被拖标签」 */
      if (tabDidDrag) { tabDidDrag = false; return; }
      /* 新建标签按钮（条尾）—— 委托：按钮本身每轮重建，绑自身会失效 */
      if ($(e.target).closest(".jv-tabs-add").length) {
        createTab();
        return;
      }
      var $close = $(e.target).closest(".jv-tab-close");
      if ($close.length) {
        e.stopPropagation();
        var $tab = $close.closest(".jv-tab");
        var idx = parseInt($tab.attr("data-idx"), 10);
        closeTab(idx);
        return;
      }
      var $tab = $(e.target).closest(".jv-tab");
      if ($tab.length) {
        var idx = parseInt($tab.attr("data-idx"), 10);
        switchTab(idx);
      }
    });
    tabsBar.on("dblclick", function (e) {
      var $tab = $(e.target).closest(".jv-tab");
      if (!$tab.length) return;
      startTabRename(parseInt($tab.attr("data-idx"), 10));
    });
    /* 标签拖拽排序 —— 委托在 bar 上（标签每轮重建） */
    tabsBar.on("dragstart", ".jv-tab", function (e) {
      if ($(e.target).closest(".jv-tab-close, .jv-tab-name-input").length) {
        e.preventDefault();
        return;
      }
      var idx = parseInt($(this).attr("data-idx"), 10);
      if (isNaN(idx) || tabs.length <= 1) { e.preventDefault(); return; }
      tabDragFrom = idx;
      tabDragInsert = -1;
      tabDidDrag = false;
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt) {
        dt.effectAllowed = "move";
        /* Firefox 无 setData 则后续 drop 不触发 */
        dt.setData("text/plain", String(idx));
      }
      $(this).addClass("dragging");
    });
    tabsBar.on("dragend", ".jv-tab", function () {
      clearTabDropMarks();
      tabDragFrom = -1;
      tabDragInsert = -1;
    });
    tabsBar.on("dragover", ".jv-tab", function (e) {
      if (tabDragFrom < 0) { return; }
      e.preventDefault();
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt) { dt.dropEffect = "move"; }
      var $t = $(this);
      var idx = parseInt($t.attr("data-idx"), 10);
      if (isNaN(idx) || idx === tabDragFrom) {
        markTabDragging();
        tabDragInsert = -1;
        return;
      }
      var rect = this.getBoundingClientRect();
      var before = (e.originalEvent.clientX - rect.left) < rect.width / 2;
      markTabDragging();
      $t.addClass(before ? "drop-before" : "drop-after");
      tabDragInsert = before ? idx : idx + 1;
    });
    tabsBar.on("dragleave", ".jv-tab", function (e) {
      /* 只清离开本标签时的指示；relatedTarget 仍在子节点内则忽略 */
      var rel = e.relatedTarget;
      if (rel && this.contains(rel)) { return; }
      $(this).removeClass("drop-before drop-after");
    });
    tabsBar.on("drop", ".jv-tab", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var from = tabDragFrom;
      var insertAt = tabDragInsert;
      clearTabDropMarks();
      tabDragFrom = -1;
      tabDragInsert = -1;
      if (from < 0 || insertAt < 0) { return; }
      moveTab(from, insertAt);
    });
    /* 拖到加号按钮左侧：落到末尾 */
    tabsBar.on("dragover", ".jv-tabs-add", function (e) {
      if (tabDragFrom < 0) { return; }
      e.preventDefault();
      markTabDragging();
      var $last = tabsBar.find(".jv-tab").last();
      if ($last.length) { $last.addClass("drop-after"); }
      tabDragInsert = tabs.length;
    });
    tabsBar.on("drop", ".jv-tabs-add", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var from = tabDragFrom;
      clearTabDropMarks();
      tabDragFrom = -1;
      tabDragInsert = -1;
      if (from < 0) { return; }
      moveTab(from, tabs.length);
    });
    /* ---- 左右切换 / 「⋯」菜单 / 滚轮横滚 / 溢出重算（方案 C：‹ › ⋯ 并存）----
     * 左右箭头各管一个方向的纯滚动；「⋯」键开网格菜单。三者互不替代。 */
    tabsPrev.on("click", function () { tabStep(-1); });
    tabsNext.on("click", function () { tabStep(1); });
    tabsBar.on("scroll", tabsSync);
    /* 「⋯」菜单按钮：开合菜单（stopPropagation 防止同一次点击立刻被外部关闭收掉） */
    tabsMore.on("click", function (e) {
      e.stopPropagation();
      if (tabsMetrics().over) { toggleMore(); }
    });
    /* 菜单项：切到该标签（浮层每次重建 ⇒ 必须委托，绑自身会失效）
     * ⛔ 关闭钮判定**必须在切换之前**：关闭钮是菜单项的子元素，否则同一次点击会先 closeTab 再 switchTab。 */
    $(document).off("click.jvmore", ".jv-more-item").on("click.jvmore", ".jv-more-item", function (e) {
      if (!$host[0].isConnected) { return; }
      e.stopPropagation();
      /* 菜单内「关闭」：关掉该标签，菜单**保持打开**（菜单项是「未显示」集合的快照，
       * 关一个后仍要看剩下的 —— 与浏览器标签溢出菜单一致）。列表由 tabsSync→renderMoreList 刷新。 */
      var $c = $(e.target).closest(".jv-tab-close");
      if ($c.length) {
        var ci = parseInt($c.attr("data-idx"), 10);
        if (!isNaN(ci)) { closeTab(ci); }
        renderMoreList();
        positionMore();
        return;
      }
      var idx = parseInt($(this).attr("data-idx"), 10);
      closeMore();
      if (!isNaN(idx)) { switchTab(idx); }
    });
    /* 点击按钮与浮层**之外**的任意处 ⇒ 关闭。
     * ⛔ 用 closest 判定而不是 stopPropagation 串联：浮层挂在 body 下、菜单项又走 document 委托，
     *   多个同元素委托之间的 stopPropagation 不保证顺序（须 stopImmediatePropagation 才拦得住），
     *   按目标判定更稳且与事件顺序无关。 */
    $(document).off("mousedown.jvmoreout").on("mousedown.jvmoreout", function (e) {
      if (!$host[0].isConnected || !moreOpen) { return; }
      if ($(e.target).closest("#jv-tabs-more, .jv-more-panel").length) { return; }
      closeMore();
    });
    /* 过滤输入（方案 C）：浮层每轮重建 ⇒ 走 document 委托（绑自身会失效）。
     * ⛔ 用 `input` 事件而非 `keyup` —— 中文输入法组合结束、粘贴、清空按钮都能正确触发。 */
    $(document).off("input.jvmore").on("input.jvmore", ".jv-more-search input", function () {
      if ($host[0].isConnected) { filterMore(this.value); }
    });
    /* Esc 关闭（与右键菜单同口径）。⛔ 焦点在过滤框里时，Esc 应**先清空过滤**再关菜单，
     *   否则输错一个字就得整菜单重开（去掉「一步多义」的挫败感）。 */
    $(document).off("keydown.jvmore").on("keydown.jvmore", function (e) {
      if (!$host[0].isConnected || !moreOpen || e.key !== "Escape") { return; }
      var $inp = $morePanel && $morePanel.find(".jv-more-search input");
      if ($inp && $inp.length && $inp[0].value) {
        $inp[0].value = "";
        filterMore("");
        return;
      }
      closeMore();
    });
    /* ⛔ 浮层是 fixed ⇒ 页面滚动后坐标失真，直接收起（不跟着滚）；窗口尺寸变化则重定位。
     *   注意 `.jv-tabs-bar` 的横向滚动**不冒泡到 window** ⇒ 不会误关（那条路径交给 tabsSync 刷新列表）。 */
    $(window).off("scroll.jvmore").on("scroll.jvmore", function () {
      if ($host[0].isConnected && moreOpen) { closeMore(); }
    });
    $(window).off("resize.jvmore").on("resize.jvmore", function () {
      if ($host[0].isConnected && moreOpen) { positionMore(); }
    });
    /* 竖向滚轮 → 横向滚动：**只在真的溢出时接管**（未溢出直接放行，不阻断页面纵向滚动）。
     * ⛔ 用原生 addEventListener + `{passive:false}`：jQuery 的 `.on` 不接受 passive 选项，
     *    而 wheel 监听一旦是 passive 就无权 preventDefault ⇒ 会「滚了页面又滚了标签栏」。 */
    tabsBar[0].addEventListener("wheel", function (e) {
      if (!tabsMetrics().over) { return; }
      var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) { return; }
      var before = tabsBar[0].scrollLeft;
      tabsBar[0].scrollLeft = before + d;
      if (tabsBar[0].scrollLeft !== before) { e.preventDefault(); }
    }, { passive: false });
    /* ⛔ 带命名空间 + 先 off：boot 每轮重建都会重新绑一次，而 window 不随模板重建 ⇒
     *   不加命名空间会线性累积监听（内存慢慢涨、且旧闭包引着已丢弃的 DOM）。 */
    $(window).off("resize.jvtabs").on("resize.jvtabs", function () {
      if ($host[0].isConnected) { tabsSync(); }
    });

    /* ---- 标签栏右键菜单（需求方 2026-09-27 追加）----
     * ⛔ 只在**标签上**接管（标签栏空白处保留浏览器默认菜单）—— 与树节点、属性表行同口径。
     * 标签每轮重建 ⇒ 必须走 bar 委托，绑标签自身等于每轮都失效。 */
    tabsBar.on("contextmenu", function (e) {
      var $tab = $(e.target).closest(".jv-tab");
      if (!$tab.length) { return; }
      e.preventDefault();
      menuTabIdx = parseInt($tab.attr("data-idx"), 10);
      /* 若右键的不是当前标签，先高亮的仍是它自己 ⇒ 不必切换激活标签（浏览器同款：右键不改选中） */
      showMenu(e.clientX, e.clientY, "tab");
    });

    var statusEl = q1("#jv-status");
    function status(msg, cls) {
      statusEl.text(msg);
      statusEl.removeClass("ok", "error");
      if (cls) { statusEl.addClass(cls); }
    }
    /* 轻反馈：**转发到 util 的公共 toast**（全站唯一实现；连点去重 / 弹窗之上可见）。
     * ⛔ `util` 是 IIFE 顶层符号，boot 内可直接引用 —— 但**不得**在此调裸名的 boot 内局部
     *    函数（见文件头「init 在 boot() 之外」告警；initTips 已踩过一次）。
     * ⛔ 历史坑：旧实现自持 toastEl + `.on` 类切换，曾因句柄是原生元素而抛 TypeError 且异常
     *    落在 rAF 回调里 ⇒ 提示恒透明（2026-09-26 报障）—— 公共实现全程 jQuery 句柄，无此风险。 */
    function toast(msg, isErr) {
      util.toast(msg, isErr ? "err" : "");
    }
    function charCount() {
      var text = q1("#jv-text").val() || "";
      q1("#jv-charcount").text(t("jv.input.chars", { n: text.replace(/\s/g, "").length }));
    }

    var gutter = q1("#jv-gutter"), ta = q1("#jv-text");
    function refreshGutter() {
      var v = ta.val();
      var lines = 1;
      for (let i = v.indexOf("\n"); i >= 0; i = v.indexOf("\n", i + 1)) lines++;
      var out = "";
      for (var i = 1; i <= lines; i++) { out += i + "\n"; }
      gutter.text(out);
    }
    ta.on("input", refreshGutter);
    ta.on("scroll", function () { gutter.scrollTop(ta.scrollTop()); });

    /* ======================================================================
       建树
       ====================================================================== */
    function nodeIcon(cls) {
      if (cls === "object") { return "jv-ico-object"; }
      if (cls === "array") { return "jv-ico-array"; }
      if (cls === "null") { return "jv-ico-null"; }
      if (cls === "bool") { return "jv-ico-bool"; }
      if (cls === "int") { return "jv-ico-int"; }
      if (cls === "status") { return "jv-ico-status"; }
      return "jv-ico-basic";
    }
    function iconOf(key, value) {
      if (Array.isArray(value)) { return nodeIcon("array"); }
      if (isContainer(value)) { return nodeIcon("object"); }
      if (value === null) { return nodeIcon("null"); }
      if (typeof value === "boolean") { return nodeIcon("bool"); }
      if (typeof value === "number" && Number.isInteger(value)) { return nodeIcon("int"); }
      if (/^status$/i.test(key)) { return nodeIcon("status"); }
      return nodeIcon("basic");
    }
    function formatLeaf(v) {
      if (v === null) { return "null"; }
      if (typeof v === "string") { return '"' + v.replace(/[\u0000-\u001f\u007f]/g, " ") + '"'; }
      return String(v);
    }
    function buildNode(value, key, path, depth) {
      var node = {
        key: key, path: path, value: value, children: null,
        isLong: false, fullText: "", text: "",
        depth: depth || 0, isArray: Array.isArray(value),
        _origIndex: 0
      };
      if (Array.isArray(value)) {
        node.text = key + "  [Array:" + value.length + "]";
        node.children = value.map(function (v, i) {
          var c = buildNode(v, "[" + i + "]", path + "[" + i + "]", node.depth + 1);
          c._origIndex = i; return c;
        });
      } else if (isContainer(value)) {
        var keys = Object.keys(value);
        node.text = key + "  {Object:" + keys.length + "}";
        node.children = keys.map(function (k, i) {
          var c = buildNode(value[k], k, path + "." + k, node.depth + 1);
          c._origIndex = i; return c;
        });
      } else {
        node.text = key + ": " + formatLeaf(value);
        if (typeof value === "string") {
          var s = value.replace(/[\u0000-\u001f\u007f]/g, " ");
          node.fullText = '"' + s + '"';
          if (s.length > TREE_TEXT_CAP) {
            node.text = key + ": " + '"' + s.slice(0, TREE_TEXT_CAP) + ELLIPSIS + '"';
            node.treeCapped = true;
            node.isLong = true;
          } else {
            /* 不再按固定字符数截断：完整文本交给 CSS 单行省略，宽度够就完整显示 */
            node.text = key + ": " + '"' + s + '"';
            node.isLong = s.length > FOLD_THRESHOLD;
          }
        }
      }
      return node;
    }

    /* 节点规模徽标（需求方 2026-09-27 批准的 ① ）：统计**节点总数**与**最大深度**。
     * ⛔ 必须遍历原始 node 树（含尚未渲染的节点）；**不得**用 state.nodeMap —— 它只登记
     *    「已渲染成行」的节点（懒渲染），统计值会随展开程度漂移。
     * 元素每次现查（而非模块级缓存）：避免依赖「TEMPLATE 注入早于本变量初始化」这一隐含时序。 */
    function updateTreeStat(root) {
      var elStat = q1("#jv-tree-stat");
      if (!elStat.length) { return; }        /* ⛔ el()/q1 返回 jQuery 集合 ⇒ 判空用 .length */
      if (!root) { elStat.attr("hidden", "hidden").text(""); return; }
      var n = 0, maxD = 0;
      (function walk(nd) {
        n++;
        if (nd.depth > maxD) { maxD = nd.depth; }
        if (nd.children) { for (var i = 0; i < nd.children.length; i++) { walk(nd.children[i]); } }
      })(root);
      elStat.text(t("jv.tree.stat", { n: n, d: maxD })).removeAttr("hidden");
    }

    /* ======================================================================
       渲染树（懒渲染）
       ====================================================================== */
    var treeUl = q1("#jv-tree"), treeBody = q1("#jv-tree-body");

    /* ⛔ 返回 **jQuery 集合**（查不到时是空集合，不是 null）—— 调用方一律 `.length` 判空。 */
    function liOf(node) {
      if (!node) { return $(); }
      return treeUl.find('li[data-path="' + cssEsc(node.path) + '"]').first();
    }
    /* ⛔ 属性选择器里的引号字符串必须同时转义 `"` 与 `\`：原实现只转 `"`，
     *   键名含反斜杠（如 `{"a\\b": 1}`）时路径带 `\`，CSS 会把 `\b` 当**转义序列**解析
     *   ⇒ `li[data-path="…"]` 静默查不到 ⇒ 该节点的展开 / 选中 / 定位全部失效（无报错）。 */
    function cssEsc(s) { return String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"'); }

    /* 树行装饰件全部由 CSS 自绘（样式见 json-viewer.css 的 .tree-indent / .tree-hit /
     * .tree-icon / .tree-title 段；结构一旦偏离，± 箭头与 │├└ 连线即失效）：
     *   div.tree-node
     *     ├ span.tree-indent[.tree-line] × depth          祖先层的缩进 / 竖线
     *     ├ span.tree-indent.tree-join|.tree-joinbottom    本层连线（根节点不画）
     *     ├ span.tree-hit[.tree-collapsed]                 ± 折叠箭头（叶子留空占位）
     *     ├ span.tree-icon.jv-ico-*                        类型图标（SVG mask 形状）
     *     └ span.tree-title                                标题（长值的「查看」胶囊挂其内）
     * depth / flags / isLast 由父级传入：flags[d] = 第 d 层祖先是否需要竖线。
     * ⛔ 连线类名挂 span.tree-indent（不是 .tree-node）；箭头只写 tree-collapsed，
     *    展开态的「−」图由 CSS 的 `li.jv-open > …` 直接改，无需 JS 同步状态类。 */
    function renderLi(node, depth, flags, isLast) {
      if (state.filterOnly && !state.visibleSet[node.path]) { return $(); }
      state.nodeMap[node.path] = node;
      var li = el("li")
        .attr("data-path", node.path)
        .attr("data-depth", String(depth))
        .attr("data-flags", flags.join(","))
        .attr("data-islast", isLast ? "1" : "0");
      var row = el("div", "tree-node");
      var d;
      for (d = 0; d < depth; d++) {
        row.append(el("span", "tree-indent" + (flags[d] ? " tree-line" : "")));
      }
      if (depth > 0) {
        row.append(el("span", "tree-indent " + (isLast ? "tree-joinbottom" : "tree-join")));
      }
      /* ⛔ 叶子必须插 .tree-indent 占位，**不能**插裸 .tree-hit：旧段 CSS 给「所有
       * `.tree-hit`」都设了 background-color: var(--jv-arrow)，而 mask 图只定义在
       * .tree-collapsed / .tree-expanded 上 ⇒ 无状态类的 .tree-hit 会渲染成一个
       * 灰色实心方块（叶子节点只插 .tree-indent 占位）。 */
      row.append(el("span", node.children ? "tree-hit tree-collapsed" : "tree-indent"));
      row.append(el("span", "tree-icon " + iconOf(node.key, node.value)));
      /* 标题拆两段**仅叶子节点**需要（结构节点保留 `key  [Array:n]` 整段、不参与隐藏 ——
         那个后缀是结构信息，藏掉反而看不出数组长度）。
         拆出的值段 .jv-tv 是「隐藏叶子值」的挂点：靠 body 类 display:none 切换，
         ⛔ 不能靠重渲染 —— 懒渲染树只渲染已展开的行，重渲染既贵又漏。
         切分点取 node.key.length：node.text 恒为 `key + 分隔 + 值`（见 buildNode 三种分支）。 */
      var title;
      if (node.children) {
        title = el("span", "tree-title");
        title.append(el("span", "jv-tt", esc(node.text)));
      } else {
        var klen = node.key.length;
        title = el("span", "tree-title");
        title.append(el("span", "jv-tk", esc(node.text.slice(0, klen))));
        title.append(el("span", "jv-tv", esc(node.text.slice(klen))));
        /* 字符串叶子统一预置「查看」入口，默认隐藏；渲染后由 updateTreeOverflow
         * 按实际可用宽度决定是否显示，实现随面板宽度自适应的省略号 + 查看。
         * 非字符串叶子（数字/布尔等）不需要查看完整值。 */
        if (typeof node.value === "string") {
          var vb = el("span", "jv-view-btn", t("jv.props.btnView"))
            .attr("data-view", node.path)
            .attr("data-tip", t("jv.dlgTitle"))
            .attr("hidden", "hidden");
          title.append(vb);
        }
      }
      row.append(title);
      li.append(row);
      return li;
    }

    function ensureChildren(node) {
      var li = liOf(node);
      if (!li.length) { return $(); }
      if (li.attr("data-expanded") === "1") { return li; }
      if (!node.children) { li.attr("data-expanded", "1"); return li; }
      var ul = el("ul", "tree tree-lines"), count = 0;
      var depth = parseInt(li.attr("data-depth") || "0", 10);
      var flags = (li.attr("data-flags") || "").split(",").filter(function (x) { return x !== ""; }).map(Number);
      var sibs = node.children.length;
      /* ⛔ 追加的必须是「父节点自己是否末位」（= 本层要不要画竖线），不是子节点的。
       * 语义：flags[d] = 第 d 层祖先是否需要竖线延伸过来。末位节点的子层不画线，
       * 非末位节点那层的竖线必须贯穿 —— 写反会让所有连线位置整体错一层。 */
      var selfLast = (li.attr("data-islast") === "1");
      node.children.forEach(function (c, i) {
        var isLast = (i === sibs - 1);
        var cli = renderLi(c, depth + 1, flags.concat([selfLast ? 0 : 1]), isLast);
        if (cli.length) { ul.append(cli); count++; }
      });
      if (count) { li.append(ul); }
      li.attr("data-expanded", "1");
      queueTreeOverflow();
      return li;
    }

    /* 结构树长文本自适应：按当前面板宽度判断值段是否溢出，
     * 溢出（或超过 DOM 渲染上限）时显示「查看」入口并挂完整值 tooltip；宽度够则隐藏。 */
    function updateTreeOverflow() {
      if (!treeBody || !treeBody.length) { return; }
      if (!treeBody[0].clientWidth) { return; }
      if ($("body").hasClass("jv-hide-vals")) { return; }
      treeBody.find(".tree-title").each(function () {
        var titleEl = this;
        var $title = $(titleEl);
        var $tv = $title.find(".jv-tv");
        if (!$tv.length) { return; }
        var li = $title.closest("li");
        var node = state.nodeMap[li.attr("data-path")];
        if (!node || typeof node.value !== "string") { return; }
        var $tk = $title.find(".jv-tk");
        var $vb = $title.find(".jv-view-btn");
        var tkW = $tk.length ? $tk[0].getBoundingClientRect().width : 0;
        var availNoBtn = titleEl.clientWidth - tkW;
        var overflow = !!node.treeCapped || $tv[0].scrollWidth > availNoBtn + 0.5;
        if (overflow) {
          if ($vb.length) { $vb.removeAttr("hidden"); }
          if (node.fullText) {
            $tv.attr("data-tip", node.fullText.length > TIP_MAX
              ? node.fullText.slice(0, TIP_MAX) + ELLIPSIS
              : node.fullText);
          }
        } else {
          if ($vb.length) { $vb.attr("hidden", "hidden"); }
          $tv.removeAttr("data-tip");
        }
      });
    }

    var treeOverflowRaf = 0;
    function queueTreeOverflow() {
      if (treeOverflowRaf) { return; }
      treeOverflowRaf = requestAnimationFrame(function () {
        treeOverflowRaf = 0;
        updateTreeOverflow();
      });
    }

    function renderTree() {
      treeUl.html("");
      state.nodeMap = {};
      if (!state.root) { return; }
      var rootLi = renderLi(state.root, 0, [], true);
      if (rootLi.length) { treeUl.append(rootLi); }
      queueTreeOverflow();
    }

    function openPath(p) {
      var n = state.nodeMap[p] || findNodeByPath(p);
      if (!n || !n.children) { return; }
      state.nodeMap[p] = n;
      var li = ensureChildren(n);
      if (li.length) { li.addClass("jv-open"); }
    }

    function scrollTreeToNode(node) {
      var li = liOf(node);
      if (!li.length) { return; }
      /* 尺寸类走原生成员（jQuery 集合无 offsetTop / offsetHeight） */
      var top = li[0].offsetTop - treeBody[0].clientHeight / 2 + li[0].offsetHeight / 2;
      treeBody.scrollTop(Math.max(0, top));
    }

    treeUl.on("click", function (e) {
      var $tgt = $(e.target);
      var vb = $tgt.closest(".jv-view-btn");
      var li = $tgt.closest("li");
      if (!li.length) { return; }
      var node = state.nodeMap[li.attr("data-path")];
      if (!node) { return; }
      if (vb.length) { e.stopPropagation(); openDialog(node); return; }
      if ($tgt.closest(".tree-hit").length && node.children) {
        ensureChildren(node);
        li.toggleClass("jv-open");
        queueTreeOverflow();
        return;
      }
      selectNode(node);
      /* 需求方：树滚到下方、root 行吸顶时，点击 root 即把视图带回树顶（自动定位）。 */
      if (li.attr("data-depth") === "0" && treeBody.length) { treeBody.scrollTop(0); }
    });
    /* 双击节点（需求方 2026-09-28）：有子节点就打开下一级（ensureChildren 懒渲染 + jv-open），
     * 叶子节点不处理。
     * ⛔ 只「打开」不做 toggle —— 需求字面是「打开下一级」，没提折叠；已展开的节点双击后保持展开。
     * ⛔ 与单击不冲突：单击标题只 selectNode、不切换展开 ⇒ 双击（两次 click + 一次 dblclick）
     *    不会出现「开又关」抖动。双击 ± 箭头的净效果也为「开」（toggle 两次回原态 + addClass）。
     * ⛔ 长值「查看」胶囊要排除：双击它不该顺带展开节点（单击已有 stopPropagation，但 dblclick
     *    是独立事件、仍会冒泡到 treeUl）。 */
    treeUl.on("dblclick", function (e) {
      var $tgt = $(e.target);
      if ($tgt.closest(".jv-view-btn").length) { return; }
      var li = $tgt.closest("li");
      if (!li.length) { return; }
      var node = state.nodeMap[li.attr("data-path")];
      if (!node || !node.children) { return; }   /* 叶子（或未知节点）：不处理 */
      ensureChildren(node);
      li.addClass("jv-open");
      queueTreeOverflow();
    });
    treeUl.on("contextmenu", function (e) {
      var li = $(e.target).closest("li");
      if (!li.length) { return; }
      e.preventDefault();
      var node = state.nodeMap[li.attr("data-path")];
      if (!node) { return; }
      selectNode(node);
      state.ctxNode = node;
      showMenu(e.clientX, e.clientY, "tree");
    });

    /* ======================================================================
       选中节点 → 属性表 + 路径栏
       ====================================================================== */
    var gridBody = q1("#jv-grid-body"), pathEl = q1("#jv-path");
    var gridStatEl = q1("#jv-grid-stat");
    var pathBackBtn = q1("#jv-path-back");

    function selectNode(node) {
      state.selected = node;
      treeUl.find(".tree-node").removeClass("tree-node-selected");
      var li = liOf(node);
      if (li.length) { li.children(".tree-node").addClass("tree-node-selected"); }
      showNodeData(node);
      showPath(node);
    }
    function formatValue(v) {
      if (v === null) { return "null"; }
      if (Array.isArray(v)) { return "Array[" + v.length + "]"; }
      if (isContainer(v)) { return "Object{" + Object.keys(v).length + "}"; }
      if (typeof v === "string") { return v; }
      return String(v);
    }
    function getType(v) {
      if (v === null) { return "null"; }
      if (Array.isArray(v)) { return "array"; }
      return v instanceof String ? "number" : typeof v;
    }
    function typeRank(v) {
      if (v === null) { return 0; }
      if (typeof v === "boolean") { return 1; }
      if (v instanceof String || typeof v === "number") { return 2; }
      if (typeof v === "string") { return 3; }
      if (Array.isArray(v)) { return 4; }
      if (isContainer(v)) { return 5; }
      return 6;
    }

    function collectRows(node) {
      var v = node.value, rows = [];
      if (Array.isArray(v)) {
        v.forEach(function (x, i) {
          rows.push({
            name: "[" + i + "]", value: formatValue(x), type: getType(x),
            raw: x, path: node.path + "[" + i + "]",
            isContainer: isContainer(x)
          });
        });
      } else if (isContainer(v)) {
        Object.keys(v).forEach(function (k) {
          var x = v[k];
          rows.push({
            name: k, value: formatValue(x), type: getType(x),
            raw: x, path: node.path + "." + k,
            isContainer: isContainer(x)
          });
        });
      } else {
        rows.push({
          name: node.key, value: formatValue(v), type: getType(v),
          raw: v, path: node.path, isContainer: false
        });
      }
      return rows;
    }

    function showNodeData(node) {
      state.gridNode = node;
      state.gridRows = collectRows(node);
      state.gridFilter = "";
      q1("#jv-grid-search").val("");
      syncInputClear("#jv-grid-search", "#jv-grid-search-clear");
      renderGridRows();
    }

    function renderGridRows() {
      var all = state.gridRows;
      var rows = all.slice();

      var kw = (state.gridFilter || "").trim().toLowerCase();
      var filtered = false;
      if (kw) {
        var scope = state.gridFilterScope;
        rows = rows.filter(function (r) {
          var nameMatch = (r.name || "").toLowerCase().indexOf(kw) >= 0;
          var valueMatch = (r.value || "").toLowerCase().indexOf(kw) >= 0;
          var typeMatch = (r.type || "").toLowerCase().indexOf(kw) >= 0;
          if (scope === "name") { return nameMatch; }
          if (scope === "value") { return valueMatch; }
          if (scope === "type") { return typeMatch; }
          return nameMatch || valueMatch || typeMatch;
        });
        filtered = true;
      }

      var s = state.gridSort;
      if (s.col) {
        var dir = s.dir === "desc" ? -1 : 1;
        rows.sort(function (a, b) {
          if (s.col === "name") {
            return a.name < b.name ? -dir : (a.name > b.name ? dir : 0);
          }
          if (s.col === "value") {
            var av = String(a.value), bv = String(b.value);
            return av < bv ? -dir : (av > bv ? dir : 0);
          }
          if (s.col === "type") {
            var ra = typeRank(a.raw), rb = typeRank(b.raw);
            if (ra !== rb) { return (ra - rb) * dir; }
            return a.name < b.name ? -dir : (a.name > b.name ? dir : 0);
          }
          return 0;
        });
      }

      /* 底部状态栏：统计信息，数字使用类型颜色 */
      var stats = {};
      all.forEach(function (r) { stats[r.type] = (stats[r.type] || 0) + 1; });
      var order = ["object", "array", "string", "number", "boolean", "null"];
      var parts = [];
      /* ⛔ 形参不能叫 `t`：模块级 t() 是 i18n 取词函数，被同名形参遮蔽后
       * 本函数内所有 t("key") 都会静默抛 TypeError（类型名当函数调）。 */
      order.forEach(function (ty) {
        if (stats[ty]) {
          parts.push(ty + ' <b class="v-' + ty + '">' + stats[ty] + '</b>');
        }
      });
      if (!all.length) {
        gridStatEl.html("");
      } else {
        var prefix = filtered
          ? t("jv.props.statFiltered", { n: rows.length, m: all.length })
          : t("jv.props.statAll", { n: all.length });
        var tail = parts.length ? '<span class="jv-stat-sep">·</span>' + parts.join(" · ") : "";
        gridStatEl.html(prefix + tail);
      }

      gridBody.html("");
      if (!rows.length) {
        var tip = state.gridRows.length === 0 ? t("jv.props.emptyContainer") : t("jv.props.noMatch");
        gridBody.append(el("tr", "", '<td colspan="3" class="jv-grid-empty">' + tip + '</td>'));
        return;
      }
      rows.forEach(function (r) {
        /* ⛔ 行数据原本挂在原生属性 `tr._row` 上（jQuery 句柄读不到）⇒ 改用 .data("row")。
         *   .data() 存对象走 jQuery 内部存储，不写进 DOM 属性，随元素重建自然回收。 */
        var tr = el("tr").data("row", r);

        var cellValueHtml = esc(r.value);
        if (r.isContainer) {
          cellValueHtml = esc(r.value) +
            '<span class="jv-grid-act" data-grid-act="enter" data-tip="' + esc(t("jv.props.tipEnter")) + '">' + esc(t("jv.props.enter")) + '</span>';
        } else if (typeof r.raw === "string" && r.raw.length > FOLD_THRESHOLD) {
          cellValueHtml = '<span class="jv-grid-value">' +
            esc(r.raw.slice(0, FOLD_PREFIX)) + '…</span>' +
            '<span class="jv-grid-act" data-grid-act="view" data-tip="' + esc(t("jv.dlgTitle")) + '">' + esc(t("jv.props.btnView")) + '</span>';
        }

        tr.html(
          '<td class="c-name" data-tip="' + esc(r.name) + '">' + esc(r.name) + "</td>" +
          '<td class="c-val v-' + esc(r.type) + '" data-tip="' + esc(r.value) + '">' + cellValueHtml + '</td>' +
          '<td class="c-type"><span class="node-type-tag type-' + r.type + '">' + r.type + "</span></td>");
        gridBody.append(tr);
      });
    }

    function showPath(node) {
      var p = node && node.path ? node.path : "root";
      pathEl.attr("data-full", p);
      pathEl.html("");
      var segs = parsePathSegments(p);
      segs.forEach(function (seg, i) {
        var span = el("span", "jv-path-seg", esc(seg.label))
          .attr("data-path", seg.path)
          .attr("data-tip", t("jv.st.jumpTo", { p: seg.path }));
        pathEl.append(span);
        if (i < segs.length - 1) {
          pathEl.append(el("span", "jv-path-sep", "›"));
        }
      });
      updateBackBtn();
    }

    function updateBackBtn() {
      pathBackBtn.prop("disabled", state.history.length === 0);
      pathBackBtn.attr("data-tip", state.history.length
        ? t("jv.props.tipBackWith", { n: state.history.length })
        : t("jv.props.tipBackNone"));
    }

    pathEl.on("click", function (e) {
      var seg = $(e.target).closest(".jv-path-seg");
      if (!seg.length) { return; }
      var path = seg.attr("data-path");
      var node = findNodeByPath(path);
      if (!node) { return; }
      if (state.selected && state.selected.path === node.path) { return; }
      state.history.push(state.selected.path);
      updateBackBtn();
      ancestorPaths(node.path).forEach(openPath);
      selectNode(node);
      scrollTreeToNode(node);
      status(t("jv.st.jumped", { p: path }), "ok");
    });

    q1("#jv-path-copy").on("click", function () {
      var p = pathEl.attr("data-full") || "root";
      copyText(p).then(function (ok) {
        status(ok ? t("jv.st.copiedPath", { v: p }) : t("jv.common.copyFail"), ok ? "ok" : "error");
      });
    });

    function goBack() {
      if (!state.history.length) {
        status(t("jv.props.tipBackNone"), "");
        return;
      }
      var prevPath = state.history.pop();
      var node = findNodeByPath(prevPath);
      updateBackBtn();
      if (!node) {
        status(t("jv.st.backInvalid"), "error");
        return;
      }
      ancestorPaths(node.path).forEach(openPath);
      if (node.children) { openPath(node.path); }
      selectNode(node);
      scrollTreeToNode(node);
      status(t("jv.st.backOk", { p: node.path }), "ok");
    }
    pathBackBtn.on("click", goBack);

    function enterGridRow(row) {
      var node = findNodeByPath(row.path);
      if (!node) { status(t("jv.st.nodeMissing", { p: row.path }), "error"); return; }
      if (state.selected && state.selected.path !== node.path) {
        state.history.push(state.selected.path);
        updateBackBtn();
      }
      ancestorPaths(node.path).forEach(openPath);
      if (node.children) { openPath(node.path); }
      selectNode(node);
      scrollTreeToNode(node);
    }

    gridBody.on("click", function (e) {
      var $tgt = $(e.target);
      var actEl = $tgt.closest("[data-grid-act]");
      var tr = $tgt.closest("tr");
      var row = tr.data("row");
      if (!tr.length || !row) { return; }
      if (actEl.length) {
        if (actEl.attr("data-grid-act") === "enter") {
          enterGridRow(row);
        } else if (actEl.attr("data-grid-act") === "view") {
          openDialog({ key: row.name, path: row.path, value: row.raw, isLong: true });
        }
        return;
      }
      gridBody.find("tr").removeClass("sel");
      tr.addClass("sel");
      var node = findNodeByPath(row.path);
      if (node) { scrollTreeToNode(node); }
    });

    gridBody.on("dblclick", function (e) {
      var $tgt = $(e.target);
      if ($tgt.closest("[data-grid-act]").length) { return; }
      var tr = $tgt.closest("tr");
      var row = tr.data("row");
      if (!tr.length || !row) { return; }
      enterGridRow(row);
    });

    function updateSortIndicators() {
      qall("#jv-grid-table th[data-sort]").each(function (i, th) {
        var ind = q1(".jv-sort-ind", th);
        if (!ind.length) { return; }
        if ($(th).attr("data-sort") === state.gridSort.col) {
          ind.text(state.gridSort.dir === "asc" ? "▲" : "▼");
        } else {
          ind.text("");
        }
      });
    }
    qall("#jv-grid-table th[data-sort]").each(function (i, th) {
      $(th).on("click", function () {
        var col = $(th).attr("data-sort");
        if (state.gridSort.col === col) {
          state.gridSort.dir = state.gridSort.dir === "asc" ? "desc" : "asc";
        } else {
          state.gridSort.col = col;
          state.gridSort.dir = "asc";
        }
        updateSortIndicators();
        renderGridRows();
      });
    });

    var gridSearchEl = q1("#jv-grid-search");
    var gridSearchClearEl = q1("#jv-grid-search-clear");
    var gridSearchTimer = null;
    gridSearchEl.on("input", function () {
      syncInputClear("#jv-grid-search", "#jv-grid-search-clear");
      if (gridSearchTimer) { clearTimeout(gridSearchTimer); }
      var v = gridSearchEl.val();
      gridSearchTimer = setTimeout(function () {
        state.gridFilter = v;
        renderGridRows();
      }, 150);
    });
    gridSearchEl.on("keydown", function (e) {
      if (e.key === "Escape") {
        gridSearchEl.val("");
        syncInputClear("#jv-grid-search", "#jv-grid-search-clear");
        state.gridFilter = "";
        renderGridRows();
      }
    });
    gridSearchClearEl.on("click", function () {
      if (gridSearchTimer) { clearTimeout(gridSearchTimer); }
      gridSearchEl.val("").trigger("input").trigger("focus");
    });

    /* ========== 属性表：过滤方式按钮 ========== */
    function updateGridScopeBtn() {
      var labels = {
        all: t("jv.props.scopeAll"), name: t("jv.colName"),
        value: t("jv.colValue"), type: t("jv.colType")
      };
      var ph = {
        all: t("jv.props.filterPh"),
        name: t("jv.props.filterNamePh"),
        value: t("jv.props.filterValuePh"),
        type: t("jv.props.filterTypePh")
      };
      var btn = q1("#jv-grid-scope-btn");
      btn.html(esc(labels[state.gridFilterScope] || labels.all));
      btn.attr("data-tip", t("jv.props.tipScopeWith", { v: labels[state.gridFilterScope] || labels.all }));
      gridSearchEl.attr("placeholder", ph[state.gridFilterScope] || ph.all);
    }
    function setGridScope(scope) {
      if (state.gridFilterScope === scope) { return; }
      state.gridFilterScope = scope;
      updateGridScopeBtn();
      renderGridRows();
      var labels = {
        all: t("jv.props.scopeAllFull"), name: t("jv.colName"),
        value: t("jv.colValue"), type: t("jv.colType")
      };
      status(t("jv.props.tipScopeWith", { v: labels[scope] || scope }), "");
    }

    gridBody.parent().on("contextmenu", function (e) {
      var $tr = $(e.target).closest("tr");
      var row = $tr.data("row");
      e.preventDefault();
      state.ctxRow = row || null;
      if (row) {
        gridBody.find("tr").removeClass("sel");
        $tr.addClass("sel");
      }
      showMenu(e.clientX, e.clientY, "grid");
    });

    /* ======================================================================
       右键菜单
       ====================================================================== */
    var menuEl = q1("#jv-menu");
    var MENU_ITEMS = {
      tree: [
        { act: "view", ico: "i-eye", text: t("jv.dlgTitle") },
        { sep: true },
        { act: "copyName", ico: "i-copy", text: t("jv.ctxCopyName") },
        { act: "copyValue", ico: "i-copy", text: t("jv.ctxCopyValue") }
      ],
      grid: [
        { act: "refresh", ico: "i-refresh", text: t("jv.ctxRefresh") },
        { sep: true },
        { act: "view", ico: "i-eye", text: t("jv.dlgTitle") },
        { act: "copyPath", ico: "i-target", text: t("jv.menu.copyPath") },
        { act: "copyName", ico: "i-copy", text: t("jv.ctxCopyName") },
        { act: "copyValue", ico: "i-copy", text: t("jv.ctxCopyValue") }
      ],
      /* 标签栏右键菜单（需求方 2026-09-27 追加）—— 条目顺序与预览页 dist/jv-tabs-preview
         逐条对齐；`k` = 行尾快捷键提示，`dis(c)` 返回 true ⇒ 置灰（c.one 只剩一个标签 /
         c.last 目标已在最右）。⛔ `dis` 只是**第一道闸**，函数侧另有兜底（见 closeOtherTabs）。 */
      tab: [
        { act: "new", ico: "i-plus", text: t("jv.tab.menuNew"), k: "Ctrl+T" },
        { sep: true },
        { act: "rename", ico: "i-pen", text: t("jv.tab.menuRename") },
        /* 置顶 / 取消置顶：文案随 tabs[menuTabIdx].pinned 在 showMenu 里现算（textUnpin） */
        { act: "pin", ico: "i-thumbtack", text: t("jv.tab.menuPin"), textUnpin: t("jv.tab.menuUnpin") },
        { act: "copyName", ico: "i-copy", text: t("jv.tab.menuCopyName") },
        { act: "reload", ico: "i-refresh", text: t("jv.tab.menuReload") },
        { sep: true },
        /* close：单标签 或 目标已置顶 ⇒ 置灰；closeOthers：无可关的未置顶「其他」⇒ 置灰 */
        { act: "close", ico: "i-xmark", text: t("jv.tab.menuClose"), k: "Ctrl+W", dis: function (c) { return c.one || c.pinned; } },
        { act: "closeOthers", ico: "i-clone", text: t("jv.tab.menuCloseOthers"), dis: function (c) { return c.one || !c.hasUnpinnedOther; } },
        { act: "closeRight", ico: "i-angle-right", text: t("jv.tab.menuCloseRight"), dis: function (c) { return c.last; } }
      ]
    };
    var menuCtx = "tree";
    /* 右键菜单**单例**，但其「目标」随上下文而异：tree → state.ctxNode、grid → state.ctxRow、
     * tab → menuTabIdx（标签是每轮重建的临时节点，故只存**索引**，不存节点引用）。 */
    var menuTabIdx = -1;
    function showMenu(x, y, ctx) {
      menuCtx = ctx;
      menuEl.html("");
      /* 属性表没有有效行时（表头 / 空表 / 占位提示行 ⇒ state.ctxRow 为空），行级操作
       * 置灰并在点击时给出提示 —— 否则「点『查看』毫无反应」，看起来像功能坏了。 */
      var rowMissing = (ctx === "grid" && !state.ctxRow);
      /* 标签上下文：先加一行**菜单头部**显式写出被右键的标签名（超长省略号）⇒ 不必猜「操作的是谁」。
       * 置灰条件现算：c.one / c.last / c.pinned / c.hasUnpinnedOther（置顶禁关相关）。 */
      var cond = { one: tabs.length <= 1, last: menuTabIdx >= tabs.length - 1, pinned: false, hasUnpinnedOther: false };
      if (ctx === "tab") {
        /* 目标标签加高亮环（`outline` 收进盒内，不会被 `.jv-tabs-bar` 的 overflow 裁掉）。
         * ⛔ 先清后标：单例菜单连续右键两个标签时，不清会留下两圈环。 */
        clearTabCtx();
        tabsBar.find('.jv-tab[data-idx="' + menuTabIdx + '"]').addClass("ctx");
        menuEl.append(el("div", "jv-mi-hd", esc(t("jv.tab.menuHead")) + "<b>" + esc(tabs[menuTabIdx].name) + "</b>"));
        cond.pinned = !!(tabs[menuTabIdx] && tabs[menuTabIdx].pinned);
        for (var oi = 0; oi < tabs.length; oi++) {
          if (oi !== menuTabIdx && !tabs[oi].pinned) { cond.hasUnpinnedOther = true; break; }
        }
      }
      MENU_ITEMS[ctx].forEach(function (it) {
        if (it.sep) { menuEl.append(el("div", "jv-mi-sep")); return; }
        var label = it.text;
        /* 置顶项文案随当前标签状态切换（同一 act，避免两套菜单项） */
        if (it.act === "pin" && ctx === "tab" && tabs[menuTabIdx] && tabs[menuTabIdx].pinned) {
          label = it.textUnpin;
        }
        var d = el("div", "jv-mi", svg(it.ico) + esc(label)).attr("data-act", it.act);
        /* 快捷键提示推到行尾（`.jv-mi-k` 靠 `margin-left:auto`，见 css/app.css） */
        if (it.k) { d.append(el("span", "jv-mi-k", it.k)); }
        if (rowMissing && it.act !== "refresh") { d.addClass("off"); }
        if (it.dis && it.dis(cond)) { d.addClass("off"); }
        menuEl.append(d);
      });
      menuEl.addClass("on");
      var w = menuEl[0].offsetWidth, h = menuEl[0].offsetHeight;
      /* ⛔ 两端都要收敛：旧实现只写 `Math.min(..., 视口宽-菜单宽-8)`，没做**下界**钳制 ——
       *   在窄窗口里 `innerWidth - w - 8` 可能为负 ⇒ 菜单被推到屏幕外（左侧只露一条边）。 */
      menuEl.css("left", Math.max(8, Math.min(x, window.innerWidth - w - 8)) + "px");
      menuEl.css("top", Math.max(8, Math.min(y, window.innerHeight - h - 8)) + "px");
    }
    /* 关闭菜单 = 收起浮层 **+ 清掉目标标签的高亮环**（`markTabCtx` 的反操作）。
     * 高亮环若不清，会一直挂在上次右键的那个标签上，看起来像「这个标签被选中了」。 */
    function clearTabCtx() { tabsBar.find(".jv-tab.ctx").removeClass("ctx"); }
    function hideMenu() {
      if (!menuEl.hasClass("on")) { return; }
      menuEl.removeClass("on");
      clearTabCtx();
    }
    $(document).off("click.jvmenu").on("click.jvmenu", function () {
      if ($host[0].isConnected) { hideMenu(); }
    });
    /* ⛔「别处右键」必须走**捕获阶段**：tabsBar 上的 contextmenu 监听在冒泡阶段，
     *   捕获先关旧菜单、冒泡再开新菜单，顺序才对。若两者都在冒泡，document 上的 hideMenu
     *   会紧跟在新菜单打开之后把它关掉 —— 表现是「右键完全没反应」（且是静默的）。 */
    document.addEventListener("contextmenu", hideMenu, true);
    /* Esc 关菜单。⛔ 带命名空间 + 先 off：document 不随模板重建，而 boot 每轮都会重新绑一次，
     *   不加命名空间会线性累积监听（每个都还闭包引用着已被移除的那份 DOM）。 */
    $(document).off("keydown.jvmenu").on("keydown.jvmenu", function (e) {
      if ($host[0].isConnected && e.key === "Escape") { hideMenu(); }
    });
    $(window).off("blur.jvmenu").on("blur.jvmenu", function () {
      if ($host[0].isConnected) { hideMenu(); }
    });
    menuEl.on("click", function (e) {
      var it = $(e.target).closest(".jv-mi");
      if (!it.length) { return; }
      /* 置灰项点了不响应（与预览页同口径）。⛔ 这只是第一道闸 —— 每个动作函数**自身**
       * 也必须能挡住非法调用（置灰靠样式，样式一旦失效就只剩函数兜底）。 */
      if (it.hasClass("off")) { return; }
      var act = it.attr("data-act");
      /* ⛔ 上下文与索引都要**先取到局部变量**再 hideMenu() —— hideMenu 会把 menuTabIdx 之外的
       *   状态清掉，且菜单关闭后菜单节点即被替换，晚取就拿不到了。 */
      var ctx = menuCtx, tabIdx = menuTabIdx;
      hideMenu();
      /* ⛔ 标签分支必须**最先返回**：旧实现用 `menuCtx === "tree" ? A : B` 的二选一写死两种上下文，
       *   新增第三种后 tab 会掉进 grid 分支去读 state.ctxRow（可能恰好非空）⇒ 误执行复制/查看。 */
      if (ctx === "tab") { tabAction(act, tabIdx); return; }
      var node = ctx === "tree" ? state.ctxNode : null;
      var row = ctx === "grid" ? state.ctxRow : null;
      if (act === "refresh") {
        if (state.selected) { showNodeData(state.selected); status(t("jv.st.refreshed"), ""); }
        return;
      }
      if (act === "view") {
        /* ⛔ 树上下文取 state.ctxNode；属性表上下文取 state.ctxRow。
         * 旧实现只判 row（= 属性表的行），树里点「查看完整值」直接 return ⇒ 看着像没反应。 */
        var src = (ctx === "tree")
          ? (node ? { key: node.key, path: node.path, value: node.value } : null)
          : (row ? { key: row.name, path: row.path, value: row.raw } : null);
        if (!src) {
          status(ctx === "grid" ? t("jv.err.pickGridRow") : t("jv.err.pickTreeNode"), "error");
          return;
        }
        src.isLong = true;
        openDialog(src);
        return;
      }
      var val;
      if (ctx === "tree") {
        if (!node) { status(t("jv.err.pickTreeNode"), "error"); return; }
        val = act === "copyName" ? node.key : (node.value === null || typeof node.value !== "object" ? String(node.value) : stringifyToolDocument(node.value));
      } else {
        if (!row) { status(t("jv.err.pickGridRowPlain"), "error"); return; }
        if (act === "copyPath") { val = row.path; }
        else if (act === "copyName") { val = row.name; }
        else { val = row.value; }
      }
      copyText(val).then(function (ok) {
        /* ⛔ 三个键写成**字面量直调**，不要先取键名再 t(whatKey)：
         * test-i18n-wiring.js 扫的是 `t("字面量")`，间接键名一旦拼错就无人发现。 */
        var copied = act === "copyPath" ? t("jv.st.copiedPath", { v: val })
          : (act === "copyName" ? t("jv.st.copiedName", { v: val }) : t("jv.st.copiedValue", { v: val }));
        status(ok ? copied : t("jv.common.copyFail"), ok ? "ok" : "error");
      });
    });

    /* 标签右键菜单的动作分派（与标签栏的 click 委托**共用同一批底层函数** —— createTab /
     * closeTab / closeOtherTabs / closeRightTabs / startTabRename，避免两套实现漂移）。
     * ⛔ 每个分支都先做**索引有效性 + 语义合法性**校验：菜单项可能因置灰样式失效而被点到，
     *   这里必须自己挡住（删空标签 = 白屏）。 */
    function tabAction(act, idx) {
      if (idx < 0 || idx >= tabs.length) { return; }
      if (act === "new") { createTab(); return; }
      if (act === "rename") { startTabRename(idx); return; }
      if (act === "copyName") {
        var nm = tabs[idx].name;
        copyText(nm).then(function (ok) {
          status(ok ? t("jv.tab.copiedName", { v: nm }) : t("jv.common.copyFail"), ok ? "ok" : "error");
        });
        return;
      }
      if (act === "reload") {
        /* 「重新载入」= 用**该标签自己保存的文本**重跑一遍解析管线（不是复位状态、更不是伪造成功）。
         * 非激活标签先切过去，applyTabState 会把它的文本灌回编辑区，随后 doParse 直接读编辑区。 */
        if (idx !== activeIdx) { switchTab(idx); }
        var raw = tabs[idx].text;
        if (!raw || !$.trim(raw)) { status(t("jv.tab.reloadEmpty"), "error"); return; }
        doParse(false);   /* 非 silent：成功/失败都由状态栏给出反馈（失败信息由 errMsg 生成） */
        return;
      }
      if (act === "close") { closeTab(idx); return; }
      if (act === "closeOthers") { closeOtherTabs(idx); return; }
      if (act === "closeRight") { closeRightTabs(idx); return; }
      if (act === "pin") { togglePinTab(idx); return; }
    }

    /* ======================================================================
       长值弹窗
       ====================================================================== */
    var dlgChars = q1("#jv-dlg-chars"), dlgName = q1("#jv-dlg-name"), dlgValue = q1("#jv-dlg-value");
    var dlgType = q1("#jv-dlg-type"), dlgPath = q1("#jv-dlg-path");
    var $dlgMask = q1("#jv-dlg-mask"), $dlgWin = q1("#jv-value-dlg"), $dlgTitle = q1("#jv-dlg-title");
    /* 长值弹窗 = 方案 A 文档卡片：页头（图标 + 标题/路径 + ×）/ 信息胶囊行（键名/字符数/类型）/
     * 圆角代码区 / 页脚（Esc 提示 + 关闭/复制）。样式见 json-viewer.css 的 .jv-dlg-* 段。
     * 复制走 toast；右上角 ×、关闭按钮与点遮罩同样关闭。 */
    $dlgWin.on("click", "#jv-dlg-copy", function () {
      copyText(state.dlgValue).then(function (ok) {
        toast(ok ? t("jv.toast.copyOk") : t("jv.status.copyFail"), !ok);
      });
    });
    $dlgWin.on("click", "#jv-dlg-close, #jv-dlg-x", function () { closeDialog(); });
    $dlgMask.on("click", function () { closeDialog(); });

    function openDialog(node) {
      var v = node.value;
      var text = typeof v === "string" ? v : (v === undefined ? "" : String(v));
      state.dlgValue = text;
      if (!$dlgWin.length) { return; }
      $dlgTitle.text(t("jv.dlgTitle"));
      if (dlgPath.length) { dlgPath.text(node.path || ""); }
      dlgChars.text(String(text.length));
      dlgName.text((node.key === undefined || node.key === null || node.key === "") ? "-" : String(node.key));
      if (dlgType.length) { dlgType.text(getType(v)); }
      dlgValue.text(text);
      $dlgMask.prop("hidden", false);
      $dlgWin.prop("hidden", false);
    }
    function closeDialog() {
      if (!$dlgWin.length) { return; }
      $dlgMask.prop("hidden", true);
      $dlgWin.prop("hidden", true);
    }
    /* Esc 关闭 */
    $(document).off("keydown.jvdialog").on("keydown.jvdialog", function (e) {
      if ($host[0].isConnected && e.key === "Escape") { closeDialog(); }
    });

    /* ======================================================================
       核心动作
       ====================================================================== */
    function errMsg(err) {
      if (err.message === DUPLICATE_JSON_KEYS) return t("jv.err.duplicateKeys");
      if (err.code === "empty") { return t("jv.err.emptyInput"); }
      if (err.code === "notString") { return t("jv.err.notString"); }
      if (err.line > 0) { return t("jv.err.parseFailAt", { line: err.line, col: err.col, msg: err.message }); }
      return t("jv.err.parseFail", { msg: err.message });
    }
    function selectErrorPos(err) {
      if (err.pos < 0) { return; }
      ta.trigger("focus");
      if (ta.setSelectionRange) { ta[0].setSelectionRange(err.pos, Math.min(err.pos + 1, ta.val().length)); }
    }
    async function doParse(silent, afterParse) {
      cancelJobs();
      var text = ta.val();
      resetTree();
      const job = { action: "tree", text, limit: MAX_NODES };
      const parsed = text.length >= LARGE_TEXT ? await documentJob(job) : processJson(job);
      if (!parsed) return;
      if (parsed.action === "error") {
        var err = parseJsonSafe(text).error || { message: parsed.message };
        status(errMsg(err), "error");
        selectErrorPos(err);
        updateTabStatus();
        return;
      }
      var n = parsed.count;
      if (n < 0) { status(t("jv.err.nodeLimit", { n: MAX_NODES }), "error"); updateTabStatus(); return; }
      state.root = buildNode(parsed.data, "root", "root", 0);
      updateTreeStat(state.root);            /* ① 节点规模徽标：遍历原始树，与展开程度无关 */
      if (state.sortMode !== "none") { applySort(state.root, state.sortMode); }
      state.filterOnly = false;
      state.matches = []; state.matchIdx = -1; state.matchSet = {};
      state.history = [];
      state.gridFilterScope = "all";
      updateGridScopeBtn();
      computeVisible();
      renderTree();
      /* 需求方：默认展开到「仅展开根节点」的效果 —— root 展开、显示一级子节点，不展开
       * 更深层（与「展开」菜单里的「仅展开根节点」一致）。
       * ⛔ 无论展开与否，state.nodeMap 都只记录「已渲染成行」的节点 ⇒ 搜索与过滤一律
       * 走 walkNodes 遍历整棵节点树，不能依赖 nodeMap。 */
      openPath("root");
      /* 需求方：**解析后不默认选中节点** —— 只展开树，不选中（属性表回到空态引导，
       * 由用户点击节点后再填充）。 */
      state.selected = null;
      treeUl.find(".tree-node").removeClass("tree-node-selected");
      gridBody.html('<tr><td colspan="3" class="jv-grid-empty">' + esc(t("jv.props.empty")) + '</td></tr>');
      pathEl.text("root").attr("data-full", "root");
      updateMatchCount();
      clearHit();
      clearHitAll();
      status(silent ? t("jv.st.parseAutoOk", { n: n }) : t("jv.st.parseOk", { n: n }), "ok");
      updateTabStatus();
      if (afterParse) afterParse();
    }
    async function doFormatIndent(indent) {
      const text = ta.val();
      const job = { action: "format", text, indent, document: true };
      const result = text.length >= LARGE_TEXT ? await documentJob(job) : processJson(job);
      if (!result) return;
      if (!result.ok) {
        resetTree();
        status(errMsg({ message: result.message || "JSON" }), "error");
        updateTabStatus();
        return;
      }
      ta.val(result.text);
      refreshGutter(); charCount();
      status(indent === 0 ? t("jv.st.minifyOk") :
        t("jv.st.formatOk", { i: indent === "\t" ? "Tab" : indent + " " + t("jv.st.spaces") }), "ok");
    }
    function doMinify() {
      return doFormatIndent(0);
    }
    function doUnescape() {
      var raw = ta.val().trim();
      if (!raw) { status(t("jv.err.emptyNoUnescape"), "error"); return; }
      var out;
      try {
        out = JSON.parse(raw);
        if (typeof out !== "string") return doFormatIndent(2);
      } catch (e) {
        try { out = JSON.parse('"' + raw.replace(/^"|"$/g, "") + '"'); }
        catch (e2) { status(t("jv.err.unescapeFail"), "error"); return; }
      }
      ta.val(typeof out === "string" ? out : String(out));
      refreshGutter(); charCount();
      status(t("jv.status.unescapeOk"), "ok");
    }
    function doEscape() {
      if (!ta.val().trim()) { status(t("jv.err.emptyNoEscape"), "error"); return; }
      var n = ta.val().length;
      ta.val(JSON.stringify(ta.val()));
      refreshGutter(); charCount();
      status(t("jv.st.escapeOk", { a: n, b: ta.val().length }), "ok");
    }
    function doRestoreJson() {
      var raw = ta.val().trim();
      if (!raw) { status(t("jv.err.emptyNoRestore"), "error"); return; }
      var data, depth = 0;
      try {
        data = JSON.parse(raw);
      } catch (e) {
        status(t("jv.err.restoreInvalid"), "error");
        return;
      }
      while (typeof data === "string") {
        var inner = data.trim();
        if (!inner) { break; }
        var parsed;
        try { parsed = JSON.parse(inner); }
        catch (e2) { break; }
        data = parsed;
        raw = inner;
        depth++;
        if (depth > 5) { break; }
      }
      if (data === null || typeof data !== "object") {
        status(t("jv.err.restoreNotObj", { t: (data === null ? "null" : typeof data) }), "error");
        return;
      }
      const formatted = processJson({ action: "format", text: raw, indent: 2, document: true });
      if (!formatted.ok) { status(t("jv.err.restoreInvalid"), "error"); return; }
      ta.val(formatted.text);
      refreshGutter(); charCount();
      doParse(true);
      status(depth > 0 ? t("jv.st.restoreOkDeep", { n: depth }) : t("jv.st.restoreOk"), "ok");
    }

    function doTransform(fn, okMsg) {
      var r = parseJsonSafe(ta.val());
      if (!r.ok) { status(errMsg(r.error), "error"); return; }
      ta.val(stringifyToolDocument(fn(r.data), 2));
      refreshGutter(); charCount();
      doParse(true);
      status(okMsg, "ok");
    }
    function sortDeep(v) {
      if (Array.isArray(v)) { return v.map(sortDeep); }
      if (isContainer(v)) {
        var o = Object.create(null);
        Object.keys(v).sort(function (a, b) { return a < b ? -1 : (a > b ? 1 : 0); })
          .forEach(function (k) { o[k] = sortDeep(v[k]); });
        return o;
      }
      return v;
    }
    function isEmptyVal(x) {
      return x === null || x === "" ||
        (Array.isArray(x) && !x.length) ||
        (isContainer(x) && !Array.isArray(x) && !Object.keys(x).length);
    }
    function removeEmptyDeep(v) {
      if (Array.isArray(v)) { return v.map(removeEmptyDeep).filter(function (x) { return !isEmptyVal(x); }); }
      if (isContainer(v)) {
        var o = Object.create(null);
        Object.keys(v).forEach(function (k) {
          var r = removeEmptyDeep(v[k]);
          if (!isEmptyVal(r)) { o[k] = r; }
        });
        return o;
      }
      return v;
    }
    function uniqueDeep(v) {
      if (Array.isArray(v)) {
        var seen = [], out = [];
        v.forEach(function (x) {
          var u = uniqueDeep(x);
          var key = stringifyToolDocument(u);
          if (seen.indexOf(key) < 0) { seen.push(key); out.push(u); }
        });
        return out;
      }
      if (isContainer(v)) {
        var o = Object.create(null);
        Object.keys(v).forEach(function (k) { o[k] = uniqueDeep(v[k]); });
        return o;
      }
      return v;
    }
    function tsTypeOf(v, depth) {
      if (v === null) { return "null"; }
      if (Array.isArray(v)) {
        if (!v.length) { return "any[]"; }
        var set = [];
        v.forEach(function (x) {
          var t = tsTypeOf(x, depth);
          if (set.indexOf(t) < 0) { set.push(t); }
        });
        return set.length === 1 ? set[0] + "[]" : "(" + set.join(" | ") + ")[]";
      }
      if (isContainer(v)) {
        var keys = Object.keys(v);
        if (!keys.length) { return "{}"; }
        var pad = new Array(depth + 2).join("  ");
        var body = keys.map(function (k) {
          return pad + JSON.stringify(k) + ": " + tsTypeOf(v[k], depth + 1) + ";";
        }).join("\n");
        return "{\n" + body + "\n" + new Array(depth + 1).join("  ") + "}";
      }
      if (v instanceof String || typeof v === "number") { return "number"; }
      if (typeof v === "boolean") { return "boolean"; }
      return "string";
    }
    function doToTs() {
      var r = parseJsonSafe(ta.val());
      if (!r.ok) { status(errMsg(r.error), "error"); return; }
      ta.val("type Root = " + tsTypeOf(r.data, 0) + ";\n");
      refreshGutter(); charCount();
      status(t("jv.st.tsOk"), "ok");
    }
    function csvCell(v) {
      if (v === undefined || v === null) { return ""; }
      var s = (typeof v === "object") ? stringifyToolDocument(v) : String(v);
      if (/[",\n\r]/.test(s)) { s = '"' + s.replace(/"/g, '""') + '"'; }
      return s;
    }
    function doToCsv() {
      var r = parseJsonSafe(ta.val());
      if (!r.ok) { status(errMsg(r.error), "error"); return; }
      var d = r.data;
      var arr = Array.isArray(d) ? d : [d];
      var cols = [], seen = {};
      arr.forEach(function (o) {
        if (isContainer(o) && !Array.isArray(o)) {
          Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = 1; cols.push(k); } });
        }
      });
      if (!cols.length) { status(t("jv.err.csvNoCols"), "error"); return; }
      var lines = [cols.map(csvCell).join(",")];
      arr.forEach(function (o) {
        lines.push(cols.map(function (c) {
          return csvCell(isContainer(o) ? o[c] : "");
        }).join(","));
      });
      ta.val(lines.join("\n"));
      refreshGutter(); charCount();
      status(t("jv.st.csvOk", { r: arr.length, c: cols.length }), "ok");
    }

    function doImportFile() {
      var $inp = el("input")
        .attr({ type: "file", accept: ".json,.txt,application/json,text/plain" })
        .css("display", "none")
        .on("change", function () {
          /* ⛔ this = 原生 input ⇒ `.files` 只能从原生拿（jQuery 集合没有该成员） */
          var f = this.files && this.files[0];
          $inp.remove();
          if (!f) { return; }
          cancelJobs();
          var fr = importReader = new FileReader();
          fr.onload = function () {
            importReader = null;
            ta.val(String(fr.result === undefined || fr.result === null ? "" : fr.result));
            refreshGutter(); charCount();
            doParse(true, () => status(t("jv.st.importOk", { name: f.name, size: f.size }), "ok"));
          };
          fr.onerror = function () { status(t("jv.err.fileReadFail", { name: f.name }), "error"); };
          fr.readAsText(f, "utf-8");
        });
      $inp.appendTo("body");
      $inp[0].click();   /* .click() 是原生成员（jQuery 的 .click() 是「触发 click 事件」语义） */
    }
    function doExportFile() {
      var text = ta.val();
      if (!text.trim()) { status(t("jv.err.emptyNoExport"), "error"); return; }
      var isJson = parseJsonSafe(text).ok;
      var name = isJson ? "data.json" : "data.txt";
      var type = isJson ? "application/json;charset=utf-8" : "text/plain;charset=utf-8";
      /* 下载载体收敛到 util.downloadText（revokeDelay 沿用原来的 1500ms） */
      util.downloadText(text, name, type, 1500);
      status(t("jv.st.exportOk", { name: name, n: text.length }), "ok");
    }
    function doCopyAll() {
      var text = ta.val();
      if (!text) { status(t("jv.err.emptyNoCopy"), "error"); return; }
      copyText(text).then(function (ok) {
        toast(ok ? t("jv.st.copyAllOk", { n: text.length }) : t("jv.common.copyFail"), !ok);
      });
    }
    function doStats() {
      var r = parseJsonSafe(ta.val());
      if (!r.ok) { status(errMsg(r.error), "error"); return; }
      var nodes = countNodes(r.data, 1000000);
      var depth = depthOf(r.data);
      var keys = countKeys(r.data);
      var bytes = new Blob([ta.val()]).size;
      toast(t("jv.st.stats", { nodes: nodes, depth: depth, keys: keys, chars: ta.val().length, bytes: bytes }));
    }

    function doClear() {
      cancelJobs();
      closeDialog();
      ta.val("");
      refreshGutter(); charCount();
      resetTree();
      status(t("jv.status.cleared"), "");
      updateTabStatus();
    }
    function resetTree() {
      closeDialog();
      clearHit();
      clearHitAll();
      state._lastKw = "";
      state.root = null; state.selected = null;
      updateTreeStat(null);                  /* 与解析后的 updateTreeStat(root) 配对，清空 ① 徽标 */
      state.matches = []; state.matchIdx = -1; state.matchSet = {};
      state.filterOnly = false; state.visibleSet = {};
      state.gridNode = null; state.gridRows = []; state.gridFilter = "";
      state.gridFilterScope = "all";
      state.gridSort = { col: null, dir: "asc" };
      state.history = [];
      q1("#jv-grid-search").val("");
      syncInputClear("#jv-grid-search", "#jv-grid-search-clear");
      gridStatEl.html("");
      updateGridScopeBtn();
      renderTree();
      gridBody.html('<tr><td colspan="3" class="jv-grid-empty">' + esc(t("jv.props.empty")) + '</td></tr>');
      showPath(null);
      updateMatchCount();
      updateSortIndicators();
    }
    function doSample() {
      ta.val(JSON.stringify(SAMPLE_JSON, null, 2));
      refreshGutter(); charCount();
      doParse();
    }

    /* ======================================================================
       搜索（树）
       ====================================================================== */
    var matchCountEl = q1("#jv-match-count");

    function updateMatchCount() {
      if (!state.matches.length) { matchCountEl.text(""); return; }
      matchCountEl.text((state.matchIdx + 1) + "/" + state.matches.length);
    }
    function buildMatcher(kw) {
      if (state.searchRegex) {
        try {
          var flags = state.searchCase ? "" : "i";
          var re = new RegExp(kw, flags);
          return function (s) { return re.test(s); };
        } catch (e) {
          status(t("jv.err.regexInvalid", { msg: e.message }), "error");
          return null;
        }
      }
      if (state.searchCase) {
        return function (s) { return s.indexOf(kw) >= 0; };
      }
      var k = kw.toLowerCase();
      return function (s) { return s.toLowerCase().indexOf(k) >= 0; };
    }
    function nodeSearchText(node) {
      var keyStr = String(node.key === undefined || node.key === null ? "" : node.key);
      var valStr;
      if (node.value === null) { valStr = "null"; }
      else if (isContainer(node.value)) { valStr = node.fullText || node.text || ""; }
      else { valStr = node.fullText || String(node.value); }
      if (state.searchScope === "key") { return keyStr; }
      if (state.searchScope === "value") { return valStr; }
      return keyStr + " " + valStr;
    }
    async function doSearch(kw) {
      matchTask?.abort();
      clearTimeout(searchTimer);
      var k = String(kw || "").trim();
      clearHitAll();
      if (!k) {
        state.matches = []; state.matchIdx = -1; state.matchSet = {};
        updateMatchCount();
        if (state.filterOnly) { state.filterOnly = false; rerenderTree(); }
        return;
      }
      var test = buildMatcher(k);
      if (!test) { return; }
      state.matches = []; state.matchIdx = -1;
      state.matchSet = {};
      if (state.root && (ta.val().length >= LARGE_TEXT || state.searchRegex)) {
        const controller = matchTask = new AbortController();
        const root = state.root;
        const nodes = [];
        walkNodes(n => nodes.push(n));
        updateMatchCount();
        const result = await runJsonWorker({
          action: "search", rows: nodes.map(nodeSearchText), keyword: k,
          sensitive: state.searchCase, regex: state.searchRegex,
        }, controller.signal);
        if (!result || controller.signal.aborted || state.root !== root) return;
        if (result.action === "error") { status(result.message, "error"); return; }
        state.matches = result.indices.map(i => nodes[i]);
      } else {
        walkNodes(n => { if (test(nodeSearchText(n))) state.matches.push(n); });
      }
      state.matches.forEach(n => { state.matchSet[n.path] = true; });
      if (!state.matches.length) {
        updateMatchCount();
        status(t("jv.err.noMatchFound", { kw: kw }), "error");
        return;
      }
      updateMatchCount();
      if (state.filterOnly) { rerenderTree(); }
      gotoMatch(1);
    }
    function gotoMatch(dir) {
      if (!state.matches.length) { status(t("jv.err.searchEmpty"), "error"); return; }
      state.matchIdx += dir;
      if (state.matchIdx >= state.matches.length) { state.matchIdx = 0; }
      if (state.matchIdx < 0) { state.matchIdx = state.matches.length - 1; }
      var node = state.matches[state.matchIdx];
      expandTo(node);
      clearHit();
      // 只标记挂载节点。折叠树内的命中项无需逐个查询 DOM。
      treeUl.find("li[data-path]").each(function () {
        if (state.matchSet[this.dataset.path]) $(this).children(".tree-node").addClass("hit-all");
      });
      var li = liOf(node);
      if (li.length) {
        li.children(".tree-node").addClass("hit");
        var top = li[0].offsetTop - treeBody[0].offsetTop;
        treeBody.scrollTop(top - treeBody[0].clientHeight / 2);
      }
      selectNode(node);
      updateMatchCount();
      status(t("jv.st.match", { a: state.matchIdx + 1, b: state.matches.length }), "ok");
    }
    function expandTo(node) {
      ancestorPaths(node.path).forEach(openPath);
      if (node.children) { openPath(node.path); }
    }
    function clearHit() { treeUl.find(".tree-node.hit").removeClass("hit"); }
    function clearHitAll() { treeUl.find(".tree-node.hit-all").removeClass("hit-all"); }

    function computeVisible() {
      state.visibleSet = {};
      if (!state.filterOnly) {
        walkNodes(function (n) { state.visibleSet[n.path] = true; });
        return;
      }
      Object.keys(state.matchSet).forEach(function (p) {
        state.visibleSet[p] = true;
        ancestorPaths(p).forEach(function (ap) { state.visibleSet[ap] = true; });
      });
    }
    function rerenderTree() {
      /* 重建前先记下「当前已展开的节点路径」，重建后原样恢复。
       * ⛔ 旧实现在非过滤态写死「展开 root + 一级子节点」⇒ 用户改排序 / 切高亮开关
       *   会莫名把树重置展开，与「默认只展示根节点」冲突，也会丢掉用户手动展开的层级。 */
      var openPaths = [];
      treeUl.find("li.jv-open").each(function () {
        var p = $(this).attr("data-path");
        if (p && p !== "root") { openPaths.push(p); }
      });
      treeUl.html("");
      if (!state.root) { return; }
      var rootLi = renderLi(state.root, 0, [], true);
      if (rootLi.length) { treeUl.append(rootLi); }
      if (state.filterOnly) {
        Object.keys(state.visibleSet)
          .sort(function (a, b) { return a.length - b.length; })
          .forEach(function (p) {
            var n = findNodeByPath(p);   /* 不用 nodeMap：它只含已渲染的行 */
            if (n && n.children) {
              var li = ensureChildren(n);
              if (li.length) { li.addClass("jv-open"); }
            }
          });
      } else if (openPaths.length) {
        /* ⛔ 必须先展开 root：重建后只有 root 的 li 存在，一级节点的 li 要等 root 展开才被
         * 创建；直接从深层 path 恢复时 liOf 全返回 null ⇒ 静默失败（实测 collect=8 而
         * jv-open 仍为 0）。之后再按 path 长度升序逐层往下恢复。 */
        openPath("root");
        openPaths.sort(function (a, b) { return a.length - b.length; });
        openPaths.forEach(openPath);
      }
      if (state.selected) {
        var sli = liOf(state.selected);
        if (sli.length) { sli.children(".tree-node").addClass("tree-node-selected"); }
      }
    }
    function toggleFilterOnly() {
      if (!state.filterOnly && !state.matches.length) {
        status(t("jv.err.filterNeedSearch"), "error");
        return;
      }
      state.filterOnly = !state.filterOnly;
      computeVisible();
      rerenderTree();
      updateMatchCount();
      status(state.filterOnly ? t("jv.st.filterOn") : t("jv.st.filterOff"), "ok");
    }

    /* ======================================================================
       排序 / 展开 / 定位
       ====================================================================== */
    function applySort(node, mode) {
      if (!node || !node.children) { return; }
      if (node._origChildren) {
        node.children = node._origChildren.slice();
      } else {
        node._origChildren = node.children.slice();
      }
      if (mode !== "none" && !node.isArray) {
        node.children.sort(function (a, b) {
          if (mode === "keyAsc") { return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0); }
          if (mode === "keyDesc") { return a.key > b.key ? -1 : (a.key < b.key ? 1 : 0); }
          if (mode === "type") {
            var ra = typeRank(a.value), rb = typeRank(b.value);
            if (ra !== rb) { return ra - rb; }
            return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
          }
          return 0;
        });
      }
      node.children.forEach(function (c) { applySort(c, mode); });
    }
    function doSort(mode) {
      if (!state.root) { status(t("jv.err.needParse"), "error"); return; }
      state.sortMode = mode;
      applySort(state.root, mode);
      rerenderTree();
      var labels = { none: t("jv.st.sortNone"), keyAsc: t("jv.st.sortKeyAsc"), keyDesc: t("jv.st.sortKeyDesc"), type: t("jv.st.sortType") };
      status(t("jv.st.sortSwitched", { v: labels[mode] || mode }), "ok");
    }

    function expandToDepth(depth) {
      if (!state.root) { status(t("jv.err.needParse"), "error"); return; }
      treeUl.find("li").removeClass("jv-open");
      ensureChildren(state.root);
      var rootLi = liOf(state.root);
      if (rootLi.length) { rootLi.addClass("jv-open"); }
      if (depth > 0) { expandRec(state.root, 0, depth); }
      treeBody.scrollTop(0);
      status(t("jv.st.expandedTo", { n: depth }), "ok");
    }
    function expandRec(node, cur, max) {
      if (cur >= max || !node.children) { return; }
      node.children.forEach(function (c) {
        if (!c.children) { return; }
        var li = ensureChildren(c);
        if (li.length) { li.addClass("jv-open"); }
        expandRec(c, cur + 1, max);
      });
    }
    function expandAll() {
      if (!state.root) { return; }
      ensureChildren(state.root);
      (function rec(node) {
        if (!node.children) { return; }
        var li = ensureChildren(node);
        if (li.length) { li.addClass("jv-open"); }
        node.children.forEach(rec);
      })(state.root);
      status(t("jv.st.expandAllOk"), "");
    }
    function collapseAll() {
      /* 需求方：**全部收缩 = 收回到默认展示状态**（root 展开、显示一级子节点），
       * 与「仅展开根节点」一致 —— 不再连 root 一起收起。 */
      if (!state.root) { status(t("jv.err.needParse"), "error"); return; }
      treeUl.find("li").removeClass("jv-open");
      openPath("root");
      if (treeBody.length) { treeBody.scrollTop(0); }
      status(t("jv.st.collapseRootOk"), "");
    }
    function expandSelected() {
      var n = state.selected;
      if (!n || !n.children) { status(t("jv.err.noChildren"), "error"); return; }
      ancestorPaths(n.path).forEach(openPath);
      openPath(n.path);
      var li = liOf(n);
      if (li.length) { treeBody.scrollTop(li[0].offsetTop - treeBody[0].offsetTop - 40); }
      status(t("jv.st.expandSelOk"), "ok");
    }
    function collapseSelected() {
      var n = state.selected;
      if (!n) { status(t("jv.err.needSelect"), "error"); return; }
      var li = liOf(n);
      if (li.length) { li.removeClass("jv-open"); }
      status(t("jv.st.collapseSelOk"), "ok");
    }

    var jumpBar = q1("#jv-jump-bar"), jumpInput = q1("#jv-jump-input"),
        jumpBtn = q1('[data-act="jump"]');
    /* 需求方：定位栏展开时按钮呈选中态、取消后还原。
     * ⛔ 用**内联样式**而非 CSS 类：实测 `#jv-layout .jv-btn.on`（(1,2,0)，且排在 .jv-btn 之后）
     *    「规则已解析、选择器已匹配、特异性更高」却仍被 .jv-btn 的 transparent 压住（原因未明）。
     *    内联样式优先级最高，稳定生效；主题色在每次展开时按当前主题取，无需暗色覆写。 */
    function setJumpBtnOn(on) {
      if (!jumpBtn.length) { return; }
      if (on) {
        var dark = $("body").hasClass("dark");
        jumpBtn.css({
          "background-color": dark ? "rgba(90,180,255,.16)" : "#eef3fa",
          "color": dark ? "#5ab4ff" : "#1a73e8",
          "border-color": dark ? "rgba(90,180,255,.38)" : "rgba(26,115,232,.35)"
        });
      } else {
        jumpBtn.css({ "background-color": "", "color": "", "border-color": "" });
      }
    }
    function showJumpBar() {
      jumpBar.prop("hidden", false);
      setJumpBtnOn(true);

      jumpInput.val(state.selected ? state.selected.path : "root");
      syncInputClear("#jv-jump-input", "#jv-jump-clear");
      setTimeout(function () { jumpInput.trigger("focus"); jumpInput[0].select(); }, 0);
    }
    function hideJumpBar() {
      jumpBar.prop("hidden", true);
      setJumpBtnOn(false);        /* 取消 / 完成定位后还原 */
    }
    function jumpToPath(p) {
      var path = String(p || "").trim();
      if (!path) { return; }
      var node = findNodeByPath(path);
      if (!node) { status(t("jv.err.pathNotFound", { p: path }), "error"); return; }
      hideJumpBar();
      if (state.selected && state.selected.path !== node.path) {
        state.history.push(state.selected.path);
        updateBackBtn();
      }
      expandTo(node);
      var li = liOf(node);
      if (li.length) {
        selectNode(node);
        treeBody.scrollTop(li[0].offsetTop - treeBody[0].clientHeight / 2);
        status(t("jv.st.located", { p: path }), "ok");
      }
    }

    /* ======================================================================
       工具栏下拉
       ====================================================================== */
    var DROPDOWNS = {
      format: [
        { act: "format2", ico: "i-format", text: t("jv.menu.format2") },
        { act: "format4", ico: "i-format", text: t("jv.menu.format4") },
        { act: "formatTab", ico: "i-format", text: t("jv.menu.formatTab") },
        { act: "minify", ico: "i-mini", text: t("jv.menu.minify") },
        { sep: true },
        { act: "unescape", ico: "i-unesc", text: t("jv.unescape") },
        { act: "escape", ico: "i-quote", text: t("jv.menu.escape") }
      ],
      convert: [
        { act: "restoreJson", ico: "i-parse", text: t("jv.menu.restoreJson") },
        { sep: true },
        { act: "sortKeys", ico: "i-sort", text: t("jv.menu.sortKeys") },
        { act: "removeEmpty", ico: "i-filter", text: t("jv.menu.removeEmpty") },
        { act: "uniqueArray", ico: "i-uniq", text: t("jv.menu.uniqueArray") },
        { sep: true },
        { act: "toTs", ico: "i-ts", text: t("jv.menu.toTs") },
        { act: "toCsv", ico: "i-csv", text: t("jv.menu.toCsv") }
      ],
      file: [
        { act: "sample", ico: "i-sample", text: t("jv.menu.sample") },
        { sep: true },
        { act: "importFile", ico: "i-import", text: t("jv.menu.importFile") },
        { act: "exportFile", ico: "i-export", text: t("jv.menu.exportFile") },
        { sep: true },
        { act: "copyAll", ico: "i-copy", text: t("jv.menu.copyAll") },
        { act: "stats", ico: "i-stats", text: t("jv.menu.stats") }
      ],
      scope: [
        { act: "scope-all", text: t("jv.tree.scopeAllFull") },
        { act: "scope-key", text: t("jv.tree.scopeKeyOnly") },
        { act: "scope-value", text: t("jv.tree.scopeValueOnly") }
      ],
      gridScope: [
        { act: "gs-all", ico: "i-list", text: t("jv.props.scopeAllFull") },
        { act: "gs-name", ico: "i-tag", text: t("jv.props.gsName") },
        { act: "gs-value", ico: "i-font", text: t("jv.props.gsValue") },
        { act: "gs-type", ico: "i-code", text: t("jv.props.gsType") }
      ],
      expand: [
        /* 第一组：整体开关（需求方：全部展开 / 全部收缩放一组） */
        { act: "expandAll", ico: "i-angles-down", text: t("jv.expandAll") },
        { act: "collapseAll", ico: "i-angles-up", text: t("jv.collapseAll") },
        { sep: true },
        /* 第二组：按层展开 */
        { act: "expandTo1", ico: "i-tree", text: t("jv.menu.expandTo", { n: 1 }) },
        { act: "expandTo2", ico: "i-tree", text: t("jv.menu.expandTo", { n: 2 }) },
        { act: "expandTo3", ico: "i-tree", text: t("jv.menu.expandTo", { n: 3 }) },
        { act: "expandRoot", ico: "i-tree", text: t("jv.menu.expandRoot") },
        { sep: true },
        /* 第三组：针对选中节点 */
        { act: "expandSel", ico: "i-expand", text: t("jv.menu.expandSel") },
        { act: "collapseSel", ico: "i-collapse", text: t("jv.menu.collapseSel") }
      ],
      view: [
        { act: "sortNone", ico: "i-sort", text: t("jv.menu.sortNone") },
        { act: "sortAsc", ico: "i-up", text: t("jv.menu.sortAsc") },
        { act: "sortDesc", ico: "i-down", text: t("jv.menu.sortDesc") },
        { act: "sortType", ico: "i-filter", text: t("jv.menu.sortType") },
        { sep: true },
        { act: "toggleIcons", ico: "i-eye", text: t("jv.menu.toggleIcons") },
        { act: "toggleFilter", ico: "i-search", text: t("jv.menu.toggleFilter") },
        { sep: true },
        { act: "stats", ico: "i-stats", text: t("jv.menu.stats") }
      ]
    };

    function dropdownItems(key) {
      var base = DROPDOWNS[key].map(function (it) { return it; });
      base.forEach(function (it) {
        if (key === "scope") {
          it.state = (it.act === "scope-" + state.searchScope);
        } else if (key === "gridScope") {
          it.state = (it.act === "gs-" + state.gridFilterScope);
        } else if (key === "view") {
          if (it.act === "sortNone") { it.state = state.sortMode === "none"; }
          else if (it.act === "sortAsc") { it.state = state.sortMode === "keyAsc"; }
          else if (it.act === "sortDesc") { it.state = state.sortMode === "keyDesc"; }
          else if (it.act === "sortType") { it.state = state.sortMode === "type"; }
          else if (it.act === "toggleIcons") { it.state = state.showIcons; }
          else if (it.act === "toggleFilter") { it.state = state.filterOnly; }
        }
      });
      return base;
    }

    /* ⛔ ddBtn 存**原生节点**而非 jQuery 集合：两个调用点都要做 `ddBtn === this` /
     *   `ddBtn === btn` 的同一性判断，而 jQuery 集合每次 $() 都是新对象（`===` 恒不等）
     *   ⇒ 判断退化成「永远不相等」＝「点一次开、再点还是开」。 */
    var ddEl = null, ddBtn = null;
    function closeDropdown() {
      if (ddEl && ddEl.length) { ddEl.remove(); }
      ddEl = null;
      if (ddBtn) { $(ddBtn).removeClass("on"); }
      ddBtn = null;
    }
    function openDropdown(btn) {
      /* ⛔ btn 由 .jv-dd-btn 的 each 回调传入（**原生元素**），必须归一化 ——
       * 否则 btn.attr(...) 抛 "btn.attr is not a function"，整个下拉打不开。 */
      var $btn = $(btn);
      var items = dropdownItems($btn.attr("data-dd"));
      if (!items) { return; }
      var m = el("div", "jv-menu jv-dd-menu on" + ($btn.attr("data-dd") === "gridScope" ? " jv-dd-menu-narrow" : ""));
      items.forEach(function (it) {
        if (it.sep) { m.append(el("div", "jv-mi-sep")); return; }
        var chk = '<span class="jv-mi-chk">' + (it.state ? "✓" : "") + "</span>";
        var ico = it.ico ? svg(it.ico) : '<span class="jv-ico-pad"></span>';
        m.append(el("div", "jv-mi", chk + ico + esc(it.text)).attr("data-act", it.act));
      });
      m.appendTo("body");
      var r = btn.getBoundingClientRect();   /* 视口坐标走原生测量（jQuery 无对应 API） */
      var w = m[0].offsetWidth, h = m[0].offsetHeight;
      var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      var top = r.bottom + 5;
      if (top + h > window.innerHeight - 8) { top = Math.max(8, r.top - h - 5); }
      if (r.left + w > window.innerWidth - 8) {
        left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
      }
      m.css({ left: left + "px", top: top + "px" });
      ddEl = m; ddBtn = btn;   /* btn 为原生节点（见 closeDropdown 上方说明） */
      $btn.addClass("on");
      m.on("click", function (e) {
        var mi = $(e.target).closest(".jv-mi");
        if (!mi.length) { return; }
        var act = mi.attr("data-act");
        closeDropdown();
        runAction(act);
      });
    }
    qall(".jv-dd-btn").each(function (i, btn) {
      $(btn).on("click", function (e) {
        e.stopPropagation();
        if (ddBtn === btn) { closeDropdown(); }
        else { closeDropdown(); openDropdown(btn); }
      });
    });
    $(document).off("click.jvdropdown").on("click.jvdropdown", function () {
      if ($host[0].isConnected) { closeDropdown(); }
    });
    $(window).off("resize.jvdropdown").on("resize.jvdropdown", function () {
      if ($host[0].isConnected) { closeDropdown(); }
    });
    $(window).off("blur.jvdropdown").on("blur.jvdropdown", function () {
      if ($host[0].isConnected) { closeDropdown(); }
    });
    q1("#jv-scope-btn").on("click", function (e) {
      e.stopPropagation();
      if (ddBtn === this) { closeDropdown(); }
      else { closeDropdown(); openDropdown(this); }
    });

    function updateScopeBtn() {
      var labels = { all: t("jv.tree.scopeAll"), key: t("jv.tree.scopeKey"), value: t("jv.tree.scopeValue") };
      q1("#jv-scope-btn").text(labels[state.searchScope] || labels.all);
    }

    function runAction(act) {
      switch (act) {
        case "format2": doFormatIndent(2); break;
        case "format4": doFormatIndent(4); break;
        case "formatTab": doFormatIndent("\t"); break;
        case "minify": doMinify(); break;
        case "unescape": doUnescape(); break;
        case "escape": doEscape(); break;
        case "restoreJson": doRestoreJson(); break;
        case "sortKeys": doTransform(sortDeep, t("jv.st.sortKeysOk")); break;
        case "removeEmpty": doTransform(removeEmptyDeep, t("jv.st.removeEmptyOk")); break;
        case "uniqueArray": doTransform(uniqueDeep, t("jv.st.uniqueOk")); break;
        case "toTs": doToTs(); break;
        case "toCsv": doToCsv(); break;
        case "sample": doSample(); break;
        case "importFile": doImportFile(); break;
        case "exportFile": doExportFile(); break;
        case "copyAll": doCopyAll(); break;
        case "stats": doStats(); break;
        case "scope-all": state.searchScope = "all"; updateScopeBtn(); doSearch(q1("#jv-search").val()); break;
        case "scope-key": state.searchScope = "key"; updateScopeBtn(); doSearch(q1("#jv-search").val()); break;
        case "scope-value": state.searchScope = "value"; updateScopeBtn(); doSearch(q1("#jv-search").val()); break;
        case "gs-all": setGridScope("all"); break;
        case "gs-name": setGridScope("name"); break;
        case "gs-value": setGridScope("value"); break;
        case "gs-type": setGridScope("type"); break;
        case "expandAll": expandAll(); break;
        case "expandTo1": expandToDepth(1); break;
        case "expandTo2": expandToDepth(2); break;
        case "expandTo3": expandToDepth(3); break;
        case "expandRoot":
          treeUl.find("li").removeClass("jv-open");
          openPath("root");
          status(t("jv.st.expandRootOk"), "ok"); break;
        case "expandSel": expandSelected(); break;
        case "collapseSel": collapseSelected(); break;
        case "collapseAll": collapseAll(); break;
        case "sortNone": doSort("none"); break;
        case "sortAsc": doSort("keyAsc"); break;
        case "sortDesc": doSort("keyDesc"); break;
        case "sortType": doSort("type"); break;
        case "toggleIcons":
          state.showIcons = !state.showIcons;
          $("body").toggleClass("jv-hide-icons", !state.showIcons);
          status(state.showIcons ? t("jv.st.iconsOn") : t("jv.st.iconsOff"), "ok");
          break;
        case "toggleFilter": toggleFilterOnly(); break;
      }
    }

    /* ======================================================================
       事件绑定
       ====================================================================== */
    $(document).off("click.jvactions").on("click.jvactions", function (e) {
      if (!$host[0].isConnected) { return; }
      var $btn = $(e.target).closest(".jv-btn[data-act]");
      if (!$btn.length) { return; }
      var act = $btn.attr("data-act");
      if (act === "parse") { doParse(); }
      else if (act === "clear") { doClear(); }
      else if (act === "prev") { gotoMatch(-1); }
      else if (act === "next") { gotoMatch(1); }
      else if (act === "jump") {
        /* 需求方：定位栏做 **toggle** —— 首次点击展开，再次点击收起。 */
        if (jumpBar.prop("hidden")) { showJumpBar(); } else { hideJumpBar(); }
      }
      else if (act === "jump-go") { jumpToPath(jumpInput.val()); }
      else if (act === "jump-cancel") { hideJumpBar(); }
    });
    jumpInput.on("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); jumpToPath(jumpInput.val()); }
      else if (e.key === "Escape") { e.preventDefault(); hideJumpBar(); }
    });
    jumpInput.on("input", function () {
      syncInputClear("#jv-jump-input", "#jv-jump-clear");
    });
    q1("#jv-jump-clear").on("click", function () {
      jumpInput.val("").trigger("input").trigger("focus");
    });
    q1("#jv-auto").on("change", function () { state.autoParse = this.checked; });
    ta.on("input", function () {
      cancelJobs();
      charCount();
      if (!state.autoParse) return;
      if (ta.val().length < LARGE_TEXT) doParse(true);
      else parseTimer = setTimeout(() => doParse(true), 160);
    });
    ta.on("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); doParse(); }
    });

    var searchEl = q1("#jv-search");
    var searchClearEl = q1("#jv-search-clear");
    var searchTimer = null;
    searchEl.on("input", function () {
      matchTask?.abort();
      syncSearchClear();
      if (searchTimer) { clearTimeout(searchTimer); }
      var v = searchEl.val();
      searchTimer = setTimeout(function () { doSearch(v); }, 200);
    });
    searchEl.on("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        if (searchTimer) { clearTimeout(searchTimer); }
        var v = searchEl.val();
        if (v !== (state._lastKw || "")) { state._lastKw = v; doSearch(v); }
        else { gotoMatch(e.shiftKey ? -1 : 1); }
      } else if (e.key === "Escape") {
        searchEl.val("");
        syncSearchClear();
        doSearch("");
      }
    });
    searchClearEl.on("click", function () {
      if (searchTimer) { clearTimeout(searchTimer); }
      searchEl.val("").trigger("input").trigger("focus");
    });

    qall(".jv-sopt").each(function (i, btn) {
      $(btn).on("click", function () {
        var key = $(btn).attr("data-sopt");
        if (key === "case") { state.searchCase = !state.searchCase; $(btn).toggleClass("on", state.searchCase); }
        else if (key === "regex") { state.searchRegex = !state.searchRegex; $(btn).toggleClass("on", state.searchRegex); }
        if (searchEl.val()) { doSearch(searchEl.val()); }
      });
    });

    /* 面板「收起 / 展开」：左右栏各一个按钮（需求方：旧版左右栏右上角的收缩图标不见了）。
     * 收起后面板收成 34px 窄条，标题转竖排，按钮图标翻转用于再展开。 */
    qall(".jv-fold").each(function (i, btn) {
      $(btn).on("click", function (e) {
        e.stopPropagation();
        var panel = $(btn).closest(".jv-panel");
        var folded = panel.toggleClass("jv-folded").hasClass("jv-folded");
        $(btn).attr("data-tip", folded ? t("jv.common.unfold") : t("jv.common.fold"))
               .attr("aria-label", folded ? t("jv.common.unfold") : t("jv.common.fold"));
        status(folded ? t("jv.common.folded") : t("jv.common.unfolded"), "");
      });
    });

    /* 结构树全屏工作台（需求方 2026-09-27 → 同日升级方案 1）：
     * 居右图标；壳在菜单栏以下（top:60px）；Esc / 再点退出。
     * 固定壳挂在 `.jv-columns`（类 `#jv-layout.jv-tree-fs-mode`），内并排
     * 「结构树 + 节点属性」，藏 west；进全屏若属性栏已收起则临时展开，退出时还原。 */
    var treeFsBtn = q1("#jv-tree-fs");
    var treePanel = q1(".jv-center");
    var layoutRoot = q1("#jv-layout");
    var eastPanel = q1(".jv-east");
    var treeFsEastWasFolded = false;
    function setTreeFullscreen(on) {
      var want = !!on;
      var now = layoutRoot.hasClass("jv-tree-fs-mode");
      if (want === now) { return; }
      if (want) {
        treeFsEastWasFolded = eastPanel.hasClass("jv-folded");
        if (treeFsEastWasFolded) {
          eastPanel.removeClass("jv-folded");
          eastPanel.find(".jv-fold")
            .attr("data-tip", t("jv.common.fold"))
            .attr("aria-label", t("jv.common.fold"));
        }
      } else if (treeFsEastWasFolded && !eastPanel.hasClass("jv-folded")) {
        eastPanel.addClass("jv-folded");
        eastPanel.find(".jv-fold")
          .attr("data-tip", t("jv.common.unfold"))
          .attr("aria-label", t("jv.common.unfold"));
        treeFsEastWasFolded = false;
      }
      layoutRoot.toggleClass("jv-tree-fs-mode", want);
      treePanel.toggleClass("jv-tree-fs", want);
      treeFsBtn.toggleClass("on", want);
      var tip = want ? t("jv.tree.tipExitFullscreen") : t("jv.tree.tipFullscreen");
      treeFsBtn.attr("data-tip", tip).attr("aria-label", tip);
      treeFsBtn.find(".jv-fa")
        .toggleClass("fa-expand", !want)
        .toggleClass("fa-compress", !!want);
    }
    treeFsBtn.on("click", function (e) {
      e.stopPropagation();
      setTreeFullscreen(!layoutRoot.hasClass("jv-tree-fs-mode"));
    });
    $(document).off("keydown.jvtreefs").on("keydown.jvtreefs", function (e) {
      if ($host[0].isConnected && e.key === "Escape" && layoutRoot.hasClass("jv-tree-fs-mode")) {
        setTreeFullscreen(false);
      }
    });

    /* ---- 结构树视图偏好三项（需求方 2026-09-27 批准的 ②③④）----
     * 全部「body 类 + 按钮 .on」双写，**不重渲染**（理由见 state 处注释）。
     * 提示文案走 status()，与「显示类型图标」同口径（jv.st.* 键）。 */
    var hideValsBtn = q1("#jv-tree-hidevals");
    hideValsBtn.on("click", function (e) {
      e.stopPropagation();
      state.hideVals = !state.hideVals;
      $("body").toggleClass("jv-hide-vals", state.hideVals);
      hideValsBtn.toggleClass("on", state.hideVals);
      queueTreeOverflow();
      status(state.hideVals ? t("jv.st.valsHidden") : t("jv.st.valsShown"), "");
    });

    var compactBtn = q1("#jv-tree-compact");
    compactBtn.on("click", function (e) {
      e.stopPropagation();
      state.treeCompact = !state.treeCompact;
      $("body").toggleClass("jv-compact", state.treeCompact);
      compactBtn.toggleClass("on", state.treeCompact);
      status(state.treeCompact ? t("jv.st.compactOn") : t("jv.st.compactOff"), "");
    });

    /* 字号三档循环：小 → 标准 → 大 → 小。标准档**不加类**（默认字号即标准），
       故只需管 sm / lg 两个类 —— 这样 CSS 不必为「标准」再写一遍默认值。 */
    var fontBtn = q1("#jv-tree-font");
    function applyTreeFont() {
      var f = state.treeFont;
      $("body").toggleClass("jv-font-sm", f === "sm").toggleClass("jv-font-lg", f === "lg");
      fontBtn.toggleClass("on", f !== "md");   /* 非标准档高亮，提示「已偏离默认」 */
      queueTreeOverflow();
    }
    fontBtn.on("click", function (e) {
      e.stopPropagation();
      state.treeFont = state.treeFont === "sm" ? "md" : (state.treeFont === "md" ? "lg" : "sm");
      applyTreeFont();
      /* ⛔ 键名一律字面量：不得写成 t("jv.st.font" + 变量)（i18n 铁律：键名禁间接传参）。 */
      status(state.treeFont === "sm" ? t("jv.st.fontSm")
           : state.treeFont === "lg" ? t("jv.st.fontLg")
           : t("jv.st.fontMd"), "");
    });
    applyTreeFont();

    qall(".jv-split").each(function (i, sp) {
      $(sp).on("mousedown", function (e) {
        e.preventDefault();
        var side = $(sp).attr("data-split");
        var panel = side === "west" ? q1(".jv-west") : q1(".jv-east");
        var startX = e.clientX, startW = panel[0].getBoundingClientRect().width;
        function move(ev) {
          var d = ev.clientX - startX;
          var w = side === "west" ? startW + d : startW - d;
          panel.css("flex", "0 0 " + Math.max(240, Math.min(720, w)) + "px");
        }
        function up() { $(document).off(".jvdrag"); $("body").css("cursor", ""); }
        $(document).off(".jvdrag").on("mousemove.jvdrag", move).on("mouseup.jvdrag", up);
        $("body").css("cursor", "col-resize");
      });
    });


    /* ======================================================================
       快捷键：多标签
       ====================================================================== */
    $(document).off("keydown.jvtabs").on("keydown.jvtabs", function (e) {
      if (!$host[0].isConnected) { return; }
      if (!e.ctrlKey && !e.metaKey) { return; }
      /* Ctrl+T：新建标签 */
      if (e.key === "t" || e.key === "T") {
        /* 不在输入框内时才拦截，避免与输入冲突 */
        var tag = (e.target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea") { return; }
        e.preventDefault();
        createTab();
      }
      /* Ctrl+W：关闭当前标签 */
      else if (e.key === "w" || e.key === "W") {
        var tag = (e.target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea") { return; }
        e.preventDefault();
        closeTab(activeIdx);
      }
      /* Ctrl+Tab / Ctrl+Shift+Tab：前后切换标签 */
      else if (e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) {
          switchTab(activeIdx > 0 ? activeIdx - 1 : tabs.length - 1);
        } else {
          switchTab(activeIdx < tabs.length - 1 ? activeIdx + 1 : 0);
        }
      }
      /* Ctrl+1~9：跳到第 N 个标签 */
      else if (e.key >= "1" && e.key <= "9") {
        var tag = (e.target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea") { return; }
        var idx = parseInt(e.key, 10) - 1;
        if (idx < tabs.length) {
          e.preventDefault();
          switchTab(idx);
        }
      }
    });


    /* ======================================================================
       启动
       ====================================================================== */
    refreshGutter();
    charCount();
    updateScopeBtn();
    updateGridScopeBtn();
    updateSortIndicators();
    updateBackBtn();
    /* 需求方：**不默认加载示例数据** —— 首屏保持空态（示例改由「载入示例数据」菜单项触发）。
     * 空态给一句引导，免得看着像坏了。 */
    status(t("jv.input.idleEmpty"), "");

    /* 结构树容器宽度变化（拖拽分栏 / 窗口缩放）时重新计算省略与「查看」入口 */
    var treeResizeObs = null;
    if (typeof ResizeObserver !== "undefined" && treeBody.length) {
      treeResizeObs = new ResizeObserver(queueTreeOverflow);
      treeResizeObs.observe(treeBody[0]);
    }

    function suspend() {
      hideMenu();
      closeMore();
      closeDropdown();
      closeDialog();
      $("body").css("cursor", "");
    }

    function cleanup() {
      cancelJobs();
      if (treeResizeObs) { treeResizeObs.disconnect(); treeResizeObs = null; }
      if (treeOverflowRaf) { cancelAnimationFrame(treeOverflowRaf); treeOverflowRaf = 0; }
      document.removeEventListener("contextmenu", hideMenu, true);
      $(document).off(".jvmenu .jvdialog .jvdropdown .jvactions .jvtreefs .jvdrag .jvtabs .jvmore .jvmoreout");
      $(window).off(".jvmenu .jvdropdown .jvtabs .jvmore");
      $host.off();
      hideMenu();
      closeDropdown();
      closeDialog();
      $("#jv-value-dlg, #jv-dlg-mask").remove();
      $("body > .jv-menu, body > .jv-more-panel").remove();
      $("body").removeClass("jv-font-sm jv-font-lg").css("cursor", "");
    }
    cleanup.suspend = suspend;
    return cleanup;
  }

  var jsonViewer = {
    /* runtime 传入独立模块宿主，可能为 jQuery 或 DOM，这里统一归一化。
     * 不能改回 container.innerHTML：jQuery 对象没有该 DOM 属性，会导致模板从未注入。 */
    init: function (container) {
      var $host = $(container);
      if (!$host.length) { return; }
      this.destroy();
      /* 清掉上一轮残留在 body 上的右键菜单：
       * 它们 appendTo(body)，容器的 html() 清不到；语言切换重建时会留僵尸节点。
       * tooltip / toast 已复用全站单例（AppTooltip / global.toast），不在此处清理。 */
      $("body > .jv-menu").remove();
      /* 通用提示接线（幂等）：绑一次全局 [data-tip] 委托，之后新增元素自动生效。
       * 提示渲染委托给全站 AppTooltip 单例（@/components/tip 的 showTip），与其它界面同一套视觉。
       * ⛔ 此处必须带 `util.` 前缀：init 在 boot() **之外**，boot 内的局部函数
       *    （el / esc / svg / parseJsonSafe …）在此作用域不可见 ⇒ 写裸 `initTips()`
       *    会 ReferenceError（与下方 q1/qall 同源，2026-09-26 已踩过一次）。 */
      if (util && util.initTips) { util.initTips(); }
      /* 清掉残留在 body 直系的浮层（标签溢出面板 / 右键菜单），再注入新一轮模板。
       * 必须用 $() 而不是 q1()：q1/qall 定义在 boot() 内部，init 在外层访问不到。
       * 长值弹窗为自绘节点（#jv-dlg-mask / #jv-value-dlg），位于 #jv-layout 内，随 $host.html() 一并替换。 */
      $("body > .jv-more-panel").remove();
      $host.html(TEMPLATE());
      this._cleanup = boot($host);
    },

    _suspend: function () {
      if (this._cleanup && typeof this._cleanup.suspend === "function") {
        this._cleanup.suspend();
      }
    },

    destroy: function () {
      var cleanup = this._cleanup;
      this._cleanup = null;
      if (typeof cleanup === "function") { cleanup(); }
    }
  };
  export default jsonViewer;
