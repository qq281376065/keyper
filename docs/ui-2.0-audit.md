# Keyper UI 2.0 组件审计与设计选型

**v1.2.12 · 030be2c · feat/ui-2.0-refinement**　　[打开独立交互预览](ui-2.0-preview.html)　·　[现有开发约定](conventions.md)

**已选 A · 朱砂，已接入正式渲染层。** 以下清点和原型数据保留为改版前的基线。[查看本轮实现和验证范围](#implementation)

## 01　选型建议

**选型依据**　 A 最接近现版品牌和键值工作流，适合作为全局基础。B 能快速暴露密集场景的问题，适合经常查大集合、同时开 CLI 的用户。C 更适合连接管理、设置和工具页。终版要让用户原有的 18 套皮肤决定颜色，选型重点是层级、间距与操作反馈。

| 预览 | A 朱砂 | B 墨绿 | C 雾蓝 |
| --- | --- | --- | --- |
| 表面 | 连续浅底、弱分隔线 | 深底、分栏网格、低阴影 | 独立面板、柔和底色、悬浮标签 |
| 导航与操作 | 胶囊操作、选中行侧边标记 | 下划线页签、短按钮、常驻命令区 | 圆角导航、浮动选中态 |
| 默认行高 / 控件高 | 38 / 30 px | 30 / 27 px | 42 / 32 px |
| 相对现版 35 px 行高 | 每行多 3 px | 每行少 5 px | 每行多 7 px |
| 1440 × 900 演示窗口完整记录数 | 11 条 | 12 条，包含 CLI 区域 | 10 条 |
| 适合 | 日常查看、编辑、跨主题迁移 | 高频运维、键盘操作 | 长时间阅读、低密度工作 |
| 需要取舍 | 控制胶囊数量，避免按钮等权 | 小按钮与数值列要保持可读 | 小窗口会减少同屏记录数 |

表中完整记录数按默认模拟 ZSet，扣除表头、可视区域内整行计数。浏览器缩放、字体和字号会影响实际数字。B 的低圆角与 C 的分区属于对比试验。正式迁移前要结合现有胶囊白名单和阴影约定确认边界。

### 五分钟对比方法

1. 直接打开 HTML。按 1、2、3 轮换方案。点右上角日月图标对比亮暗。使用展开按钮进入沉浸预览，Esc 退出。外部选型条和“组件展台”仅供本次评审。
2. 在排行榜里筛选 `10482`，再试 `unknown`。从无结果页进入全局精确查找，改查 `user:10482`。也可从“更多操作”进入查找和范围查询。右键记录试菜单，双击试编辑，切到生产连接看只读状态。
3. 切换到 `queue:jobs` 查看时间提示。再检查 Hash、字符串和 Memcached 示例。对照默认、选中、悬停、无匹配和只读五种状态。
4. 打开监控，试时间窗口与曲线指示。打开工具箱，试 JSON 格式化、时间戳和同键差异。打开组件展台，检查下拉、开关、端口校验、错误通知、二次确认、骨架屏及空态。
5. 打开全局设置，切换显示密度，观察行内按钮和标题是否挤压。最后点击“复制方案”，可将选中的名称发回评审。

预览采用演示数据，连接和命令只在内存中模拟。页面不会连接数据库、写入应用配置或上传数据。点击复制会写入剪贴板，导出仅下载示例 JSON。刷新可重置。模拟字段、条形长度、示例只读限制和监控数据用于对比交互。正式版不会据此变更原始数据、权限策略和查询入口。

## 02　现版证据

### 静态清点

针对 Git 跟踪的 src 源码解析 JSX 起始标签，共 134 个 TSX 文件。下表将业务代码、UI 基础件、演示代码拆开。数字为源码调用位置，循环渲染的行按钮只计一次。未把直接写的 HTML 标签全部视为样式问题。

| 范围 | TSX | button | Button | 文本等 input | Input | checkbox | select | Select | textarea | Textarea |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 主应用与业务组件 | 81 | 469 | 64 | 26 | 30 | 11 | 7 | 8 | 3 | 14 |
| 工具箱与工具页面 | 36 | 300 | 0 | 26 | 0 | 19 | 4 | 3 | 30 | 0 |
| UI 基础件内部 | 11 | 7 | 1 | 2 | 0 | 0 | 0 | 0 | 1 | 0 |
| 原有预览目录 | 6 | 4 | 0 | 0 | 0 | 1 | 2 | 0 | 0 | 0 |

文本等 input 排除 checkbox、range、file，包含动态 type。业务合计 **117 个 TSX，11 个原生 select，30 个 checkbox，33 个直接书写的 textarea**。部分已有自定义外观。例如自动刷新通过隐藏的复选框和单独轨道绘制，应该保留键盘焦点和状态语义。工具箱 [32 个工具入口](../src/toolbox/tools.ts) 复用了业务层包装，直接调用数不能推导出需要重写的数量。

| 优先 | 已定位的差异 | 最小处理办法 |
| --- | --- | --- |
| P0 | [键浏览器](../src/components/KeyBrowser.tsx#L1137)、[日志筛选](../src/components/LogPanel.tsx#L278)、[慢日志](../src/components/SlowlogCard.tsx#L819)、[消费者组](../src/components/StreamAdminPanel.tsx#L266) 与设置页选择器来源不同 | 用既有 [Select](../src/components/ui/select.tsx) 做紧凑样式适配，先验证菜单宽度、滚动定位、输入跳转、Esc 返回焦点 |
| P0 | [Base64](../src/toolbox/tools/Base64Tool.tsx#L235)、[只读对比](../src/toolbox/tools/ReadonlyCompareTool.tsx#L225)、[Cron](../src/toolbox/tools/extra/Cron.tsx#L169) 和 [TTL](../src/toolbox/tools/extra/Ttl.tsx#L106) 仍有直接下拉 | 共用高度、箭头、已选符号和禁用样式。保留时间单位、字符串值与数字转换 |
| P0 | ZSet 详情复选框、树形批选、连接批选、工具开关的实现不同 | 建立勾选、部分勾选、开关三类语义。树节点点击与勾选不能互相触发，隐藏输入也要显示焦点 |
| P0 | 值查看器 93 处 button，两个键浏览器各 29 处。部分次级动作默认半透明 | 优先统一图标尺寸、命中区、只读说明和危险态，避免逐个漂移。保留“更多操作”和无结果页的精确查询入口 |
| P1 | 业务层有 45 处 div、span 或 li 绑定 onClick 且该元素无 onKeyDown/onKeyUp | 逐个区分遮罩、代理事件、菜单项和真正的按钮。检查键盘等效路径，数字只作复核线索 |
| P1 | 工具箱直接文本域 30 处，多个独立样式表维护行高、换行和焦点 | 先改短输入、双栏编辑器、固定行号编辑器三类模板，再迁移各工具。长文本滚动、粘贴性能和选区必须保留 |

### 改版前窗口实测

使用开发服务器的 web 模式、模拟连接和 Chromium DOM 计算样式读取，窗口 1440 × 900，默认字号，打开 `queue:jobs`。以下仅代表本次工作台抽样。

| 对象 | 实测尺寸 px | 字号 px | 判断 |
| --- | --- | --- | --- |
| 数据库选择器 | 128 × 28 | 12 | SELECT，appearance 为 auto，圆角 4。优先统一弹出列表与外框 |
| 键模式输入 | 232 × 28 | 12 | 与下拉高度一致，可保留整行宽度比例 |
| 键树 mini 按钮 | 22 × 20 | 11 | 控制入口多，优先扩大点击区域 |
| 排行榜数据行 | 711 × 35 | 13 | 值列采用等宽数字。增大行高需要检查虚拟列表 |
| 行内操作 | 22 × 20 | 13 | 静止透明度 0.5。检查键盘焦点、选中行可见性与禁用态区分 |
| 值区工具按钮 / 筛选框 | 57 × 24 / 237 × 30 | 11 / 13 | 同一条操作栏相差 6px，应优先对齐 |
| 自动刷新 | 轨道 32 × 18 | 13 | 自绘轨道，保留原生输入语义 |
| 连接项 / 顶栏按钮 | 219 × 65 / 28 × 28 | 13 / 14 | 连接名称、地址、环境和保护标识按主次组织 |

### 样式层的限制

业务样式源文件共 14 份，约 4.65 万行，排除预览和第三方字体图标表。搜索到 83 处 !important、515 处 :hover、134 处 :focus-visible 和 20 处 prefers-reduced-motion，均为文本命中量，不能当作覆盖率。

- [main.css](../src/styles/main.css#L1093) 已有按钮形状白名单和主题变量。修改局部圆角可能被覆盖。避免以增加 !important 的方式互相抵消。
- [components.css](../src/styles/components.css#L8168) 维护值区工具条、列表、菜单与弹窗等。[工具样式](../src/toolbox/tools/tools.css) 和 [开发工具样式](../src/toolbox/tools/dev/dev-tools.css) 又包含独立的控件规则。统一从共享语义变量读取，为工具表面提供局部尺寸。
- [VirtualRows](../src/components/VirtualRows.tsx#L15) 有行高估计、测量缓存和可见区计算。切换密度时核对滚动锚点、混合高度行、列拖拽、Activity 保活和光标位置。避免仅改 CSS 高度。
- 使用既有品牌图形、DialogIcon 与 EngineGlyph。系统文件选择器、窗口边框、输入法候选窗等交给系统。预览内的控件只表达设计方向。

## 03　实施清单与验收目标

| 批次 | 覆盖组件 | 具体动作与验收 |
| --- | --- | --- |
| 1 · 共享控件 | 按钮、图标按钮、分段控件、输入、下拉、多行文本、数字与日期、复选框、单选框、Switch、滑杆 | 对齐边缘、基线、焦点环、选中标识和键盘逻辑。高频按钮在默认密度至少提供 24 × 24 px 点击区，输入状态切换不改变布局 |
| 2 · 弹层与反馈 | DialogShell、确认框、提示框、右键菜单、工具提示、Toast、通知抽屉、错误边界、加载、无结果 | 统一边框层级，浮层贴边翻转。Esc 逐层关闭、焦点回到触发器、切标签不残留。删除确认与保护短语保留 |
| 3 · 导航外壳 | 顶栏、主题与语言、标签、侧栏、连接弹窗、导入导出、欢迎页、快捷动作、分栏拖拽 | 连接名、引擎、环境和只读锁可同时辨认，固定及溢出页签可操作。窗口控制与拖拽区互不遮挡 |
| 4 · 双引擎工作台 | 键树、平铺、收藏、搜索、批选、TTL、表头、列宽、分页、行操作、六种值类型、编辑器、Memcached 对应操作 | 以 DB 下拉 → 键筛选 → ZSet 精确查询 → 编辑或只读 → 退出还原作首条回归链。保留时间戳、全局名次、数据截断和导出范围 |
| 5 · 诊断工具 | 概览、图表、内存、慢日志、键空间、消息、Stream、CLI、Lua、批量操作 | 图例与浮层不依赖颜色，异常可复查。高频刷新不引发行高、刻度和滚动跳动。命令区保留多行和快捷键 |
| 6 · 设置与工具箱 | 设置、日志、版本及更新、工具菜单、32 个工具 | 优先验证只读对比、JSON、时间戳、正则、WebSocket 和 SQL 六种代表布局，再按文末索引逐页核对 |
| 7 · 统一验证 | 18 套主题、6 种语言、双引擎及窗口组合 | 每套主题覆盖按钮、表格、菜单和弹窗。简中、繁中、英文、俄文、日文、韩文检查长字段。重点窗口 1080 × 660、1280 × 800、1440 × 900 和高缩放 |

### 建议的共享规则

- 按基础值、语义、组件三层组织。复用当前 --fs-base、--row-h、--radius-*、--accent、--lift-shadow。主题决定表面、边框、正文、品牌、错误、警告和成功色，组件只决定各自尺寸与状态映射。
- 表单与按钮覆盖默认、悬停、键盘聚焦、按下、选中、禁用、忙碌和错误。选中使用背景加标记，危险动作显示文字。保护状态显示原因，不让用户只能猜测置灰含义。
- 文字与表面目标对比度 4.5∶1。短反馈 120–160ms，浮层 160–200ms，退出更快。减少动态效果时停用位移和持续循环。超长列表不为每条记录绑定循环动画。
- 评审用的标识图案、分数条和常驻命令区为可选设计。遇到负分、混合业务分数或时间戳时默认保留原始文本。直方长度不用于推断真实业务含义。
- 每批只接入一条可回放的工作流，按 [项目检查清单](conventions.md) 验证。保持功能入口、命令语义、持久化格式和权限边界。选型前不改正式源码。

## 04　预览验证记录

- 用离线 Chromium DOM 检查三套方案的亮暗组合。覆盖下拉选择、筛选、精确与范围查询、增删模拟成员、只读保护、Memcached、设置、校验、监控和工具箱。共 108 个检查点通过。
- 1440 × 900、1080 × 660、760 × 720、390 × 800 下，四个场景的顶级容器未检测到横向溢出。更窄时按键名条横向滑动。1080 × 660 时检查过三套数据区的独立滚动。
- 本次对现版做静态审计及模拟工作台抽测，对原型做交互验证。未执行真实数据库读写或全量回归。多语言与全部皮肤的应用级验收留到正式迁移阶段。

<a id="implementation"></a>

## 05　朱砂版实现与复测

[共享样式](../src/styles/vermilion.css) 在应用组件之后加载。默认浅色、深色使用方案 A 的纸面与朱砂色，其他皮肤沿用已有语义色。连接状态、只读保护、时间提示、查询入口和快捷操作沿用产品现有逻辑。原型中的切换器、假数据与演示按钮不进入正式应用。

| 工作区 | 变化与验证 |
| --- | --- |
| 共享控件 | 默认数据库选择器 128 × 30，当前 Chromium 使用可定制的 `base-select` 和 `::picker(select)`，保留选项值与事件。较旧浏览器回退至系统弹出列表。设置与连接向导继续使用 Radix。 |
| Redis 与 Memcached | 统一连接状态点、标签、工具栏和标题。默认工具按钮与筛选框均高 30，行操作 24 × 24，默认单行记录高 38。窄面板压缩次要按钮文字，保留读屏名称和提示。 |
| ZSet | 成员图案只用于视觉定位。前三名按实际全局降序名次标记，排序及筛选不重编号。分数条按完整集合最大值计算，部分加载、负数、相同分数、非有限数、时间戳、成员缺失或解码损失时不显示，窄列自动隐藏。 |
| 交互回归 | 在模拟数据中复现并修复共享排序时 Hash 编辑器错误比较 ZSet 对象导致的白屏。[浏览器回归](../tests/e2e/smoke.mjs) 检查切升序后 3、2、1 的全局排名。[分数展示测试](../tests/unit/zsetDisplay.spec.ts) 覆盖正常与反例。 |
| 其他工作区 | 设置和连接弹窗、诊断卡片、CLI、Lua、日志、工具面板等应用统一样式。逐项打开 32 个工具，检查挂载及外层宽度。PHP 图标自带文字，核对该项时使用可访问名称。 |

验证使用本地 web 模拟模式与 Chromium DOM、计算样式。检查 1080 × 660、1280 × 800 和 1440 × 900 窗口，抽测大字号、宽松密度、Hash 和 ZSet 拖列、六种语言下的 ZSet 操作区及 18 套皮肤的主按钮。类型检查、六份词典校验、15 项样式校验、46 项定向单元测试和 28 项浏览器冒烟断言均通过。

以上是抽样覆盖。未对每个页面执行所有语言与皮肤的组合测试，未连接真实服务，未做 Electron 安装包或操作系统原生窗口验收。

## 06　改版前逐文件复核索引

以下列出主应用、工具箱及共享基础件共 128 份 TSX，排除 6 份旧演示入口。数字为直接书写的标签数量。输入栏含 checkbox、range 和 file。“键盘复核”只记录非按钮点击绑定线索。链接按当前提交附近的源文件定位。

### 主应用与业务组件 · 81 份

| 文件 | button | input | textarea | select | 键盘复核 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [App.tsx](../src/App.tsx) | 6 | · | · | · | · |
| [AppTooltip.tsx](../src/components/AppTooltip.tsx) | · | · | · | · | · |
| [BrandMark.tsx](../src/components/BrandMark.tsx) | · | · | · | · | · |
| [BulkOpsPanel.tsx](../src/components/BulkOpsPanel.tsx) | 12 | 4 | · | · | · |
| [CliConsole.tsx](../src/components/CliConsole.tsx) | 9 | 1 | · | · | · |
| [ConfirmDialog.tsx](../src/components/ConfirmDialog.tsx) | · | · | · | · | · |
| [ConnectionActions.tsx](../src/components/ConnectionActions.tsx#L225) | 11 | · | · | · | 2 |
| [ConnectionDialog.tsx](../src/components/ConnectionDialog.tsx) | 4 | 1 | · | · | · |
| [ConnectionEnvBadge.tsx](../src/components/ConnectionEnvBadge.tsx) | · | · | · | · | · |
| [ConnectionSidebar.tsx](../src/components/ConnectionSidebar.tsx#L378) | 12 | · | · | · | 2 |
| [ConnectionTooltip.tsx](../src/components/ConnectionTooltip.tsx) | · | · | · | · | · |
| [ContentSearchPanel.tsx](../src/components/ContentSearchPanel.tsx) | 10 | 2 | · | · | · |
| [CreateKeyDialog.tsx](../src/components/CreateKeyDialog.tsx) | · | · | · | · | · |
| [DialogIcon.tsx](../src/components/DialogIcon.tsx) | · | · | · | · | · |
| [DialogShell.tsx](../src/components/DialogShell.tsx) | · | · | · | · | · |
| [EditHashFieldDialog.tsx](../src/components/EditHashFieldDialog.tsx) | · | · | · | · | · |
| [EditHashFieldTtlDialog.tsx](../src/components/EditHashFieldTtlDialog.tsx) | 2 | · | · | · | · |
| [EditListElementDialog.tsx](../src/components/EditListElementDialog.tsx) | · | · | · | · | · |
| [EditValueDialog.tsx](../src/components/EditValueDialog.tsx) | 1 | · | · | · | · |
| [EditZsetMemberDialog.tsx](../src/components/EditZsetMemberDialog.tsx) | · | · | · | · | · |
| [EngineGlyph.tsx](../src/components/EngineGlyph.tsx) | · | · | · | · | · |
| [EngineTag.tsx](../src/components/EngineTag.tsx) | · | · | · | · | · |
| [ErrorBoundary.tsx](../src/components/ErrorBoundary.tsx) | 2 | · | · | · | · |
| [ExportConnectionsDialog.tsx](../src/components/ExportConnectionsDialog.tsx) | · | · | · | · | · |
| [FavoritesPanel.tsx](../src/components/FavoritesPanel.tsx) | 5 | · | · | · | · |
| [FilterBox.tsx](../src/components/FilterBox.tsx) | 1 | 1 | · | · | · |
| [ImportConnectionsDialog.tsx](../src/components/ImportConnectionsDialog.tsx) | · | · | · | · | · |
| [ImportUriDialog.tsx](../src/components/ImportUriDialog.tsx) | 1 | · | · | · | · |
| [InlineNotice.tsx](../src/components/InlineNotice.tsx) | · | · | · | · | · |
| [JsonTreeView.tsx](../src/components/JsonTreeView.tsx#L64) | 4 | · | · | · | 1 |
| [KeyBrowser.tsx](../src/components/KeyBrowser.tsx#L1137) | 29 | 3 | · | 1 | 1 |
| [KeyTreeNode.tsx](../src/components/KeyTreeNode.tsx#L131) | 3 | 1 | · | · | 1 |
| [KeyspaceCard.tsx](../src/components/KeyspaceCard.tsx) | 8 | 1 | · | · | · |
| [LanguageSwitch.tsx](../src/components/LanguageSwitch.tsx#L74) | 2 | · | · | · | 1 |
| [LiveTtl.tsx](../src/components/LiveTtl.tsx) | · | · | · | · | · |
| [LogPanel.tsx](../src/components/LogPanel.tsx#L278) | 10 | 1 | · | 3 | · |
| [LuaScriptDialog.tsx](../src/components/LuaScriptDialog.tsx#L609) | 10 | 2 | · | · | · |
| [MemcachedBulkOpsPanel.tsx](../src/components/MemcachedBulkOpsPanel.tsx) | 12 | 4 | · | · | · |
| [MemcachedKeyBrowser.tsx](../src/components/MemcachedKeyBrowser.tsx#L1004) | 29 | 1 | · | · | 3 |
| [MemcachedKeyDialog.tsx](../src/components/MemcachedKeyDialog.tsx) | · | · | · | · | · |
| [MemcachedOverview.tsx](../src/components/MemcachedOverview.tsx) | 6 | 1 | · | · | · |
| [MemcachedValueViewer.tsx](../src/components/MemcachedValueViewer.tsx#L805) | 24 | 1 | 1 | · | 2 |
| [MemoryCard.tsx](../src/components/MemoryCard.tsx) | 3 | · | · | · | · |
| [MetricsCard.tsx](../src/components/MetricsCard.tsx) | 4 | · | · | · | · |
| [NoticeDrawer.tsx](../src/components/NoticeDrawer.tsx) | 1 | · | · | · | · |
| [PromptDialog.tsx](../src/components/PromptDialog.tsx) | 1 | · | · | · | · |
| [PubsubCard.tsx](../src/components/PubsubCard.tsx#L195) | 6 | 4 | · | · | · |
| [SearchFilterBox.tsx](../src/components/SearchFilterBox.tsx) | 6 | 1 | · | · | · |
| [ServerOverview.tsx](../src/components/ServerOverview.tsx) | 4 | · | · | · | · |
| [SettingsDialog.tsx](../src/components/SettingsDialog.tsx) | 27 | · | · | · | · |
| [SlowlogCard.tsx](../src/components/SlowlogCard.tsx#L819) | 12 | 1 | · | 2 | · |
| [SortIcon.tsx](../src/components/SortIcon.tsx) | · | · | · | · | · |
| [SplitPane.tsx](../src/components/SplitPane.tsx) | · | · | · | · | · |
| [StreamAddEntryDialog.tsx](../src/components/StreamAddEntryDialog.tsx) | 2 | · | · | · | · |
| [StreamAdminPanel.tsx](../src/components/StreamAdminPanel.tsx#L266) | 7 | · | · | 1 | · |
| [SwitchRow.tsx](../src/components/SwitchRow.tsx) | · | · | · | · | · |
| [TabBar.tsx](../src/components/TabBar.tsx#L600) | 9 | · | · | · | 5 |
| [TabContextMenu.tsx](../src/components/TabContextMenu.tsx#L74) | 1 | · | · | · | 2 |
| [Tag.tsx](../src/components/Tag.tsx) | · | · | · | · | · |
| [ThemeSwitch.tsx](../src/components/ThemeSwitch.tsx#L174) | 4 | · | · | · | 1 |
| [TreeValueDialog.tsx](../src/components/TreeValueDialog.tsx) | 3 | · | · | · | · |
| [UpdateBanner.tsx](../src/components/UpdateBanner.tsx) | 13 | · | · | · | · |
| [UpdatePanel.tsx](../src/components/UpdatePanel.tsx) | 7 | · | · | · | · |
| [ValueActions.tsx](../src/components/ValueActions.tsx#L95) | 7 | · | · | · | 1 |
| [ValueFormatMenu.tsx](../src/components/ValueFormatMenu.tsx#L88) | 4 | · | · | · | 1 |
| [ValueFormatView.tsx](../src/components/ValueFormatView.tsx) | 3 | · | · | · | · |
| [ValueViewer.tsx](../src/components/ValueViewer.tsx#L712) | 93 | 1 | 1 | · | 13 |
| [VersionInfoDialog.tsx](../src/components/VersionInfoDialog.tsx) | · | · | · | · | · |
| [ViewStreamEntryDialog.tsx](../src/components/ViewStreamEntryDialog.tsx) | 2 | · | · | · | · |
| [VirtualRows.tsx](../src/components/VirtualRows.tsx) | · | · | · | · | · |
| [VirtualStringLines.tsx](../src/components/VirtualStringLines.tsx) | · | · | · | · | · |
| [WelcomePanel.tsx](../src/components/WelcomePanel.tsx) | 4 | · | · | · | · |
| [Workspace.tsx](../src/components/Workspace.tsx) | · | · | · | · | · |
| [ZsetQueryPanel.tsx](../src/components/ZsetQueryPanel.tsx#L858) | 10 | 6 | 1 | · | · |
| [favorites/FavoriteContextMenu.tsx](../src/components/favorites/FavoriteContextMenu.tsx#L73) | 8 | · | · | · | 2 |
| [keyBrowser/KeyContextMenu.tsx](../src/components/keyBrowser/KeyContextMenu.tsx#L79) | 11 | · | · | · | 2 |
| [memcachedKeyBrowser/McTreeRow.tsx](../src/components/memcachedKeyBrowser/McTreeRow.tsx#L121) | 3 | 1 | · | · | 1 |
| [valueViewer/TimestampHint.tsx](../src/components/valueViewer/TimestampHint.tsx) | 1 | · | · | · | · |
| [valueViewer/ValueDialogs.tsx](../src/components/valueViewer/ValueDialogs.tsx) | · | · | · | · | · |
| [valueViewer/ValueViewerBits.tsx](../src/components/valueViewer/ValueViewerBits.tsx#L47) | · | 1 | · | · | 1 |
| [main.tsx](../src/main.tsx) | · | · | · | · | · |

### 工具箱 · 36 份

| 文件 | button | input | textarea | select | 键盘复核 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [toolbox/ToolPage.tsx](../src/toolbox/ToolPage.tsx) | 2 | · | · | · | · |
| [toolbox/ToolboxMenu.tsx](../src/toolbox/ToolboxMenu.tsx#L434) | 10 | 1 | · | · | 1 |
| [Base64Tool.tsx](../src/toolbox/tools/Base64Tool.tsx#L235) | 9 | 4 | 2 | 1 | · |
| [CsvJsonTool.tsx](../src/toolbox/tools/CsvJsonTool.tsx#L234) | 8 | 1 | 2 | · | · |
| [EncodingTool.tsx](../src/toolbox/tools/EncodingTool.tsx#L379) | 9 | 2 | 1 | · | · |
| [ImageBase64Tool.tsx](../src/toolbox/tools/ImageBase64Tool.tsx#L392) | 7 | 2 | 2 | · | · |
| [JwtTool.tsx](../src/toolbox/tools/JwtTool.tsx) | 7 | · | 1 | · | · |
| [KeySignTool.tsx](../src/toolbox/tools/KeySignTool.tsx) | 14 | 3 | 3 | · | · |
| [MarkdownTool.tsx](../src/toolbox/tools/MarkdownTool.tsx#L1383) | 21 | 3 | 1 | · | 1 |
| [Md5Tool.tsx](../src/toolbox/tools/Md5Tool.tsx#L426) | 12 | 3 | 1 | · | · |
| [NumExtractTool.tsx](../src/toolbox/tools/NumExtractTool.tsx#L513) | 13 | 4 | · | · | · |
| [PasswordTool.tsx](../src/toolbox/tools/PasswordTool.tsx) | 14 | 3 | · | · | · |
| [PhpJsonTool.tsx](../src/toolbox/tools/PhpJsonTool.tsx#L854) | 15 | 1 | 2 | · | 1 |
| [RadixTool.tsx](../src/toolbox/tools/RadixTool.tsx#L498) | 12 | 4 | 2 | · | · |
| [ReadonlyCompareTool.tsx](../src/toolbox/tools/ReadonlyCompareTool.tsx#L225) | 2 | 2 | · | 1 | · |
| [RegexTool.tsx](../src/toolbox/tools/RegexTool.tsx) | 6 | 2 | 2 | · | · |
| [S2tTool.tsx](../src/toolbox/tools/S2tTool.tsx#L270) | 8 | 2 | 1 | · | · |
| [SqlFormatTool.tsx](../src/toolbox/tools/SqlFormatTool.tsx#L968) | 24 | 4 | 1 | · | · |
| [TimestampTool.tsx](../src/toolbox/tools/TimestampTool.tsx) | 20 | 2 | · | · | · |
| [WebSocketTool.tsx](../src/toolbox/tools/WebSocketTool.tsx) | 28 | 2 | 1 | · | · |
| [XmlTool.tsx](../src/toolbox/tools/XmlTool.tsx) | 28 | 3 | 2 | · | · |
| [common.tsx](../src/toolbox/tools/common.tsx) | 2 | 1 | 1 | · | · |
| [dev/ui.tsx](../src/toolbox/tools/dev/ui.tsx#L157) | 9 | 2 | · | · | · |
| [extra/Batch.tsx](../src/toolbox/tools/extra/Batch.tsx) | 1 | · | 1 | · | · |
| [extra/Capacity.tsx](../src/toolbox/tools/extra/Capacity.tsx) | · | · | · | · | · |
| [extra/Compare.tsx](../src/toolbox/tools/extra/Compare.tsx) | 8 | · | · | · | · |
| [extra/Cron.tsx](../src/toolbox/tools/extra/Cron.tsx#L169) | 1 | 1 | · | 1 | · |
| [extra/Ids.tsx](../src/toolbox/tools/extra/Ids.tsx) | · | · | · | · | · |
| [extra/Keys.tsx](../src/toolbox/tools/extra/Keys.tsx) | 1 | · | 1 | · | · |
| [extra/Mask.tsx](../src/toolbox/tools/extra/Mask.tsx) | · | · | · | · | · |
| [extra/Qr.tsx](../src/toolbox/tools/extra/Qr.tsx) | 1 | 1 | · | · | · |
| [extra/Sets.tsx](../src/toolbox/tools/extra/Sets.tsx) | 1 | · | · | · | · |
| [extra/Ttl.tsx](../src/toolbox/tools/extra/Ttl.tsx#L106) | · | · | · | 1 | · |
| [extra/Yaml.tsx](../src/toolbox/tools/extra/Yaml.tsx) | 2 | · | · | · | · |
| [extra/ui.tsx](../src/toolbox/tools/extra/ui.tsx) | 5 | 2 | 3 | · | · |
| [json/JsonViewerTool.tsx](../src/toolbox/tools/json/JsonViewerTool.tsx) | · | · | · | · | · |

### UI 基础件 · 11 份

| 文件 | button | input | textarea | select | 键盘复核 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [ui/bg-animate-button.tsx](../src/components/ui/bg-animate-button.tsx) | · | · | · | · | · |
| [ui/button.tsx](../src/components/ui/button.tsx) | · | · | · | · | · |
| [ui/date-time-picker.tsx](../src/components/ui/date-time-picker.tsx) | 7 | 1 | · | · | · |
| [ui/dialog.tsx](../src/components/ui/dialog.tsx) | · | · | · | · | · |
| [ui/expandable.tsx](../src/components/ui/expandable.tsx) | · | · | · | · | · |
| [ui/input.tsx](../src/components/ui/input.tsx) | · | 1 | · | · | · |
| [ui/label.tsx](../src/components/ui/label.tsx) | · | · | · | · | · |
| [ui/pixel-heading-character.tsx](../src/components/ui/pixel-heading-character.tsx) | · | · | · | · | · |
| [ui/select.tsx](../src/components/ui/select.tsx) | · | · | · | · | · |
| [ui/switch.tsx](../src/components/ui/switch.tsx) | · | · | · | · | · |
| [ui/textarea.tsx](../src/components/ui/textarea.tsx) | · | · | 1 | · | · |

### 样式源文件

| 文件 | 约行数 | !important | :focus-visible | 减少动态效果 |
| --- | ---: | ---: | ---: | ---: |
| [styles/art-skins.css](../src/styles/art-skins.css) | 1084 | 3 | 1 | 0 |
| [styles/components.css](../src/styles/components.css) | 15525 | 21 | 33 | 11 |
| [styles/connection-dialog.css](../src/styles/connection-dialog.css) | 2305 | 17 | 2 | 1 |
| [styles/geist-pixel.css](../src/styles/geist-pixel.css) | 67 | 0 | 0 | 0 |
| [styles/json-tree.css](../src/styles/json-tree.css) | 403 | 5 | 0 | 0 |
| [styles/main.css](../src/styles/main.css) | 1230 | 14 | 0 | 0 |
| [styles/tailwind-cards.css](../src/styles/tailwind-cards.css) | 1213 | 12 | 7 | 2 |
| [styles/tailwind.css](../src/styles/tailwind.css) | 206 | 1 | 0 | 2 |
| [toolbox/toolbox.css](../src/toolbox/toolbox.css) | 830 | 0 | 2 | 1 |
| [toolbox/tools/dev/dev-tools.css](../src/toolbox/tools/dev/dev-tools.css) | 13347 | 0 | 73 | 0 |
| [toolbox/tools/extra/extra.css](../src/toolbox/tools/extra/extra.css) | 927 | 0 | 1 | 0 |
| [toolbox/tools/json/json-viewer.css](../src/toolbox/tools/json/json-viewer.css) | 2694 | 10 | 1 | 0 |
| [toolbox/tools/readonlyCompare.css](../src/toolbox/tools/readonlyCompare.css) | 1019 | 0 | 3 | 1 |
| [toolbox/tools/tools.css](../src/toolbox/tools/tools.css) | 5621 | 0 | 11 | 2 |
