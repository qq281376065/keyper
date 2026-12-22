# Keyper 未来开发计划

> **第一至第四阶段（R01–R06）功能实现与自动化验证已完成。** R06 的真实用户访谈与原型试用指标仍待执行；后续候选（R07–R12）仍待立项评审。基于 v1.2.6 及其后的本地提交 `4b7bb0f` 整理。近期先解决三个数据准确性问题，再做大集合查询、连接写保护和同引擎只读对比。安装明细已处理，不列入待办。
>
> R01–R12 沿用成长路线分析中的编号。下表用于确定顺序，前四阶段按下方任务逐项勾选。完成功能并通过对应验收后，再记录验证结果和提交号。后续候选只在决定立项时拆分。

## 一、开发清单总览

| 阶段 | 编号 | 优先级 | 用户能完成的事 | 预估人日 |
| --- | --- | --- | --- | ---: |
| 第一阶段 · 数据准确性 | R01 | P0 | 正确查看、复制、编辑和删除带特殊字符的 ZSet 成员 | 3–5 |
| 第一阶段 | R02 | P0 | 查看全局排名，区分本页筛选与全局查询 | 2–4 |
| 第一阶段 | R03 | P0 | 知道复制或导出了多少条，避免把部分数据当成全部 | 2–3 |
| 第二阶段 · 大集合查询 | R04 | P1 | 输入成员直接查分数与排名，按分数或本地时间查范围 | 4–7 |
| 第三阶段 · 连接写保护 | R05 | P1 | 识别当前环境，在受保护的 Redis 和 Memcached 连接上阻止写入 | 6–10 |
| 第四阶段 · 同引擎只读对比 | R06 | P1 | 对比两个环境中同一个键的内容、类型和过期策略 | 6–9 |
| 后续候选 | R07 | P1 | 保存前发现他人已修改数据，保留自己的草稿 | 5–9 |
| 后续候选 | R08 | P1 | 批量修改前识别冲突，结束后核对每一项结果 | 5–8 |
| 后续候选 | R09 | P2 | 找到占用较高、无过期时间或即将集中到期的键前缀 | 5–8 |
| 后续候选 | R10 | P2 | 观察单键变化，导出脱敏排障摘要 | 4–7 |
| 后续候选 | R11 | P2 | 排查 Memcached 逐出增加与 Slab 分布的关系 | 3–5 |
| 后续候选 | R12 | P2 | 区分 Stream 尚未投递和已投递但未确认的消息 | 3–5 |

第一至第三阶段共约 **17–29 人日**，按一名熟悉项目的开发者估算。第一阶段约 7–12 人日，优先处理可能改错成员、排错名次和导出不完整的问题。第二阶段依赖 R01、R02 的数据结构和排序规则。第三阶段覆盖两个引擎，需单独核对全部写入入口。第四阶段 R06 首版约 6–9 人日，功能与自动化验证已完成，用户验证待执行。暂不绑定版本号和发布日期。

## 二、第一阶段 · 让数据和操作结果可信

前三个问题已用本地函数和模拟数据复现。下文区分已观察到的现象与可能造成的后果，尚未对真实实例执行写入验证。

### R01　ZSet 成员原样读写

**现象**　成员 `team::42` 被拆成 `team`，分数也随之解析错误。两端有空格的成员会丢失空格。若同一集合还存在 `team`，编辑或删除可能指向另一个成员。

- [x] **R01.1** 首屏、续页、刷新和模拟接口分别传递原始成员与分数字符串。只有展示或导出时才组装文本。保留 Stream 自己的解析规则。
- [x] **R01.2** 逐一核对复制成员、复制命令、编辑、改名、新增、删除确认和本地列表更新。保留首尾空白、引号、换行与空成员，复制命令正确转义键名和成员。
- [x] **R01.3** 空成员与缺失成员分开展示。遇到无法无损解码的成员时，提供只读提示，禁止用替换后的字符串修改或删除。删除确认中的总量使用集合总数。
- [x] **R01.4** 同一集合放入 `team`、`team::42`、` team `、空字符串、中文、引号和换行成员。通过模拟接口逐一核对操作参数，确保只影响目标。对高精度分数同时核对显示、复制和提交值。

### R02　全局排名与当前筛选分开

**现象**　1,200 个成员的分数从 1 递增到 1,200。当前先读取低分端 500 条再倒排，首行分数成了 500。筛选首屏也找不到分数为 1,179 的成员。

- [x] **R02.1** 默认由服务端从高分端分页。切换分数升降序时清空旧游标，从正确的一端重新取数。续页、手动刷新和自动刷新沿用当前方向。
- [x] **R02.2** 全局排名统一按分数降序，从 1 开始，同分沿用服务端返回次序。切换升序、成员名排序或筛选时保留真实名次。无法确定排名时明确显示未知。
- [x] **R02.3** 本地搜索框显示“筛选已加载的 N 条”。无结果时提示当前范围未命中，并为第二阶段的全局精确查找保留入口。成员名排序同样说明作用范围。
- [x] **R02.4** 用 499、500、501、1,200 条和同分跨页样本验收。降序榜首为 1,200，升序首行分数为 1、降序名次为 1,200。筛选后不得重新编号。并发增删后允许刷新重定位，注明读取时间。

### R03　复制与导出的完整性

**现象**　模拟 20,001 条 ZSet 记录，保存接口仅收到 20,000 条。补读超时时只收到首屏 500 条，随后仍提示成功。

- [x] **R03.1** 区分“导出全部”和“仅导出已加载的 N 条”。复制也明确范围。操作前展示已加载数和已知总数，完成后展示实际数量，部分导出的文件名标明范围。
- [x] **R03.2** 统一处理完整、部分、失败和取消四种结果。检查未结束的游标、截断标记、类型变化与已知总数。补读失败不得退回首屏继续保存。切换连接、库或键后不得使用迟到的结果。
- [x] **R03.3** 先修 ZSet，再核查 Hash、List、Set、Stream、分段 String，以及键列表与收藏夹的复制入口。逐项记录核查结论，其他类型尚未逐项复现。
- [x] **R03.4** 验收 501、20,000、20,001 条以及超时、取消、空页但游标未结束、含换行成员的场景。完整导出须能还原全部记录，超限时可明确禁用并保留局部导出。统计依据为记录数，不能只数文本行。

**阶段完成条件**　三组已复现样本均成为自动化回归用例。错误成员操作、局部名次冒充全局名次、部分导出提示完整成功这三类情况均为零。超大集合分段写文件另行评估，首期不放宽现有读取上限。

#### 第一阶段验证记录（2026-12-21，分支 `feat/phase1-data-accuracy`，提交号待提交后补记）

- **自动化用例**
  - `tests/unit/phase1DataAccuracy.spec.ts`（13 条）：R01 结构化成员/空成员/缺失/只读标记/命令转义/valueAsText，模拟接口逐一操作 `team`、`team::42`、` team `、空字符串、中文、引号、换行成员与高精度分数；R02 1,200 条升降序排名、筛选不改名次、成员名排序保留名次、同分跨页；R03 20,000/20,001 上限、字符串字节上限、截断/未结束游标/已知总数/类型变化、超时与取消不退回已加载、空页未结束游标、部分文件名。
  - `tests/unit/phase1ZsetDialog.spec.ts`（2 条）：新增允许空成员、编辑保留首尾空白/引号/换行且 score 原样提交。
  - `tests/unit/phase1ZsetIntegration.spec.ts`（9 条，真实 Redis 7.4.12 隔离实例，Docker `redis:7-alpine`，端口 6390）：特殊成员/分数字符串原样、无法无损解码标记、CRUD 精确目标与空成员、1,200 条分页方向、520 条同分跨页服务端次序、499/500/501 边界、20,001 条单页 20,000 上限与补读、UTF-8 字节长度。
- **验证命令**
  - `npm run typecheck` 通过；`npm run i18n:check` 通过（六语言 3,647 个 key）；`npm run style:check` 通过（15 项）。
  - 全量单测：`KEYPER_TEST_REDIS_PORT=6390 npx vitest run`，41 个文件、438 条用例全部通过。
  - `npm run build` 通过（含主进程/预加载/CSP hash 生成）。
- **R03.3 其他类型核查结论**
  - Hash / List / Set / Stream：复制与导出统一改为 `scope` 入口 → `resolveTransferValue`（读完整值失败/取消不退回首屏）→ `handleTransferAbort` / `transferCopyText` / `transferExportText`，导出文件名按完整/部分范围生成；逐条计数按记录数。Stream 保留自己的 `id :: fields` 解析。
  - 分段 String：主进程 `length` 统一为 `STRLEN` 字节数（同时修复了小字符串误用 UTF-16 `string.length` 的问题），复制/导出的已加载与总数均按 UTF-8 字节计；超过硬上限时禁用完整导出，仅保留已加载范围。
  - 键列表 / 收藏夹：复制键值改走 `copyWholeKeyValue`，先补读完整值并按统一完整性判定，不再只复制首屏 500 条；部分原因与字节/记录数按实际结果提示。
  - 说明：除第一阶段样本与上述纯函数/主进程用例覆盖外，Hash / List / Set / Stream 的其他边界（如超大集合完整导出）尚未逐项建立复现用例；超大集合分段写文件留待后续单独评估，本轮未放宽读取上限。

## 三、第二阶段 · 不翻页也能定位大集合中的成员

### R04　精确查找与分数、时间范围查询

**用户任务**　活动用户反馈已参加抽奖。开发者在 ZSet 内输入用户 ID，确认是否存在、分数是多少、对应本地几点、当前排第几。首屏外的用户也能查到。

- [x] **R04.1** 在 ZSet 工具栏明确区分“筛选已加载”“精确查成员”“按范围查询”。先交付精确查询，结果显示成员原文、原始分数、全局排名和读取时间，按需展开附近少量成员。
- [x] **R04.2** 精确查询使用 `ZSCORE` 和 `ZREVRANK`，分数 0 与不存在分开处理。区分键已过期、成员不存在、权限不足、超时和两次读取之间数据变化。支持重新查询。
- [x] **R04.3** 范围查询支持下限、上限和是否包含边界。使用 `ZCOUNT` 统计匹配数，按服务端能力分段读取，默认先展示最高分的 100 条。禁止为了查询而加载整个集合。
- [x] **R04.4** 时间范围由用户明确选择 Unix 秒或毫秒。普通积分保留数字显示，沿用现有时间戳提示。提供“今天”和自定义范围，展示本地时区与实际数值边界。“今天”取本地零点至次日零点，包含起点、不包含终点。
- [x] **R04.5** 切换连接、库、键或单位时清理旧结果，防止慢请求覆盖新查询。退出查询后恢复原筛选和滚动位置。
- [x] **R04.6** 用 10 万模拟成员定位首屏外目标，核对请求次数和返回条数。覆盖零分、同分、特殊成员、秒与毫秒、跨日、夏令时切换日、超时及权限不足。

**阶段完成条件**　精确查询不遍历全量成员，结果与独立读取的分数及名次一致。试用目标为 5 人中至少 4 人在 30 秒内找到指定成员并解释时间单位。Hash 查字段、Set 判断成员存在性和 Memcached 直接查键可复用这套交互，另行评估投入。

**R04 验证记录**

- **实现范围**
  - 主进程/共享层：`shared/limits.ts`（查询分页 100/上限 200、附近成员半径 5/上限 20）、`shared/types.ts`、`shared/api.ts`、`electron/preload.ts`、`electron/ipc/index.ts`、`electron/services/connection-manager.ts`（`zsetLookup` / `zsetRange`、错误分类、边界参数构造）；`src/api/mock.ts` 同步模拟实现。
  - 渲染层：`src/utils/zsetRange.ts`（内存查询、本地零点/时区边界/Unix 秒毫秒换算）、`src/components/ZsetQueryPanel.tsx`、`src/components/ValueViewer.tsx`（ZSet 工具栏区分筛选已加载与精确/范围查询、退出恢复滚动位置）、`src/components/FilterBox.tsx`（禁用态）、`src/styles/components.css`。
  - 六语言（zh-CN / zh-TW / en / ja / ko / ru）补齐 R04 文案。
- **自动化用例**
  - `tests/unit/phase2ZsetQuery.spec.ts`（11 条）：精确查找零分/不存在/同分逆字典序/特殊成员/附近成员半径上限、范围包含排除与 ±inf/默认 100 上限 200、边界校验、datetime-local 非法输入、Unix 秒向下取整与毫秒、本地“今天”及纽约夏令时 23h/25h 切换日、Mock 接口对齐。
  - `tests/unit/phase2ZsetQueryPanel.spec.ts`（3 条）：成员原文不 trim 提交、零分/排名/附近展开不重复请求、切换连接/库清理旧结果与慢请求失效；时间范围必须显式选秒/毫秒、切换单位清结果与旧响应失效、默认今天本地零点边界、加载更多 offset 拼接；数值非法禁用查询、包含/排除边界透传。
  - `tests/unit/phase1ZsetIntegration.spec.ts` 扩展 R04（真实 Redis 7，端口 6390，隔离库 db14）：10 万成员首屏外目标一次 `TYPE+ZSCORE+ZREVRANK+ZCARD` 并核对附近 11 条与独立读取的分数/名次，命令计数确认无全量读取；范围查询 `TYPE+ZCOUNT+ZREVRANGEBYSCORE` 默认 100 条、续页、单页 200 钳制、空范围与越界 offset；零分/同分/特殊成员；秒与毫秒跨日边界；ACL 无权限用户真实返回 `NOPERM` → `permission`；半径上限钳制；`classifyZsetQueryError` 覆盖 NOPERM、超时（`timed out` / `ETIMEDOUT`）与普通错误分类。
- **验证命令**
  - `npm run typecheck` 通过；`npm run i18n:check` 通过（六份字典键集、占位符与源码引用一致）；`npm run style:check` 通过（15 项）；`npm run build` 通过（含 CSP hash）。
  - 全量单测：`KEYPER_TEST_REDIS_PORT=6390 npx vitest run`，44 个文件、462 条用例全部通过。
  - 说明：真实 Redis 集成用例覆盖权限不足；超时分支通过错误分类单测覆盖（未做 15 秒真实命令超时等待，避免拖慢常规测试）。

## 四、第三阶段 · 识别环境并阻止误写

### R05　Redis 与 Memcached 连接级写保护

**用户任务**　开发者同时打开测试和生产连接。切换标签、打开编辑窗口或使用 CLI 时，能明确知道自己在哪个环境。即使从旧窗口发起修改，受保护的连接也不会派发写命令。

- [x] **R05.1** 为连接增加“环境”和“只读保护”两个独立设置，按连接 ID 本机保存。未标记的已有连接保持原行为。新建连接选择生产环境时默认开启保护。切换环境不自动解除已有保护。
- [x] **R05.2** 在连接列表、连接标签、值编辑区和 CLI 显示环境文字及锁标。受限操作说明原因，不能只靠颜色。首版仅支持从连接设置显式解除保护。
- [x] **R05.3** 主进程按目标连接的当前配置校验请求。核对下表各入口，直接调用 IPC 也必须拦截。CLI 只放行可明确判定的只读命令，不能确认的命令和脚本拒绝执行。
- [x] **R05.4** 打开保护后，批量任务停止派发后续批次。已发出的请求保留结果，区分成功、失败、未执行与结果未知。不得宣称已回滚。
- [x] **R05.5** 重连、切库、重启和旧标签页沿用最新保护状态。克隆连接继承保护，导入覆盖不得静默解除已有保护。导入、导出继续遵守现有凭据处理规则。
- [x] **R05.6** 使用两个引擎的模拟接口，逐项核对开启保护后目标写命令发送次数为零。关闭保护后原有写入仍可用。另开一个未受保护的连接，验证设置不会相互影响。

| 入口 | 开启保护后须拦截 | 仍应正常使用 |
| --- | --- | --- |
| Redis 键与成员 | 新增、编辑、删除、改名、TTL、批量修改 | 查询、分页、筛选、复制、导出 |
| Redis CLI 与 Lua | 写命令、未知命令、可写脚本、终止脚本 | 已确认的只读查询、本地编辑脚本 |
| Redis 管理与消息 | 配置变更、清慢日志、发布消息、消费组变更、认领、确认、裁剪 | 查看配置、慢日志、订阅消息、查询待处理项 |
| Memcached | 新增、覆盖、删除、续期、改名、批量写入、清空 | 查询、浏览键、监控、查看 Slab |

**阶段完成条件**　界面与主进程使用相同保护规则，表中每类入口都有允许和拒绝用例。该功能只防止 Keyper 客户端误写，服务端账号权限仍由数据库管理。

**R05 验证记录**

- **实现范围**
  - 共享策略与类型：`shared/types.ts`（环境枚举、只读保护字段、`readonly-protected` 错误码、批量四态结果）、`shared/connection-policy.ts`（`isReadonlyLocked` 只认显式 `true`，未标记旧连接保持原行为；导入覆盖保护只会保持/开启，不会被缺省或显式 `false` 静默解除）、`shared/cli-readonly.ts`（严格只读分类：脚本/函数调用拒绝，容器命令仅放行只读子命令白名单，未知命令拒绝）、`shared/connection-transfer.ts`（导出保留环境与保护元数据、仍按现有规则剥离凭据；预览与覆盖合并）。`src/utils/cliReadonly.ts` 改为复用严格分类器。
  - 主进程：`electron/ipc/readonly-guard.ts`（写通道清单、按最新连接配置校验、统一原因文案与 `readonly-protected` code、`withWriteGuard` 零派发拦截、`assertCliAllowed`）；`electron/ipc/index.ts` 接入守卫、`connectionSave` 替换式保存与缺省保留保护、`redisBulk`/`redisCli` 按目标最新配置校验；`electron/services/connection-manager.ts` 注入保护检查函数，批量任务按批次/键边界检查保护与取消，结果区分 `succeeded` / `failed` / `notExecuted` / `unknown`，命中保护或结果未知后停止后续派发，不宣称回滚。
  - 渲染层：`src/store/session.ts` 两引擎批量任务四态与停止通知；`src/api/mock.ts` 双引擎全部写/变更接口与 CLI/Lua 守卫、批量分片停止、演示连接环境标识、`connection.save` 对齐；`src/components/ConnectionDialog.tsx` 环境与只读保护设置（新建选生产默认开启保护、切换环境不自动解除、旧连接未动开关不覆盖旧值）；`src/store/global.ts` 克隆继承保护与环境。
  - 界面标识与文案：`src/components/ConnectionEnvBadge.tsx`（环境文字 + 锁标 + 自绘 tooltip，旧连接不显示）；连接列表/收起栏、`TabBar`、`ValueViewer`、`MemcachedValueViewer`、`CliConsole`、导入预览接入；`BulkOpsPanel` / `MemcachedBulkOpsPanel` 四态展示与保护停止提示；`src/styles/components.css`、`src/styles/connection-dialog.css`；六语言（zh-CN / zh-TW / en / ja / ko / ru）补齐环境、保护、拦截原因与批量四态文案。
- **自动化用例**
  - `tests/unit/phase3ReadonlyGuard.spec.ts`（9 条）：写通道清单与路线图入口逐项对齐；受保护连接上全部写通道（含 Redis 键/成员/管理/消息/Lua/Memcached/批量）`dispatch` 调用 0 次；错误带 `readonly-protected` 与连接名/命令/原因；未受保护、旧未标记连接写入正常，显式解除后恢复、重新开启立即拦截，同引擎其它连接互不影响；CLI 只读白名单放行，写/容器写/未知/脚本（含 `*_RO`、`FCALL*`）拒绝。
  - `tests/unit/phase3ReadonlyMock.spec.ts`（5 条，jsdom 模拟接口）：逐项调用 Redis 33 个写/变更入口及 Memcached 新增/覆盖/删除/续期/改名/清空，均返回 `readonly-protected` 且键列表、值、Stream 消费组、慢日志、Memcached 数据零变化；保护开启时批量删除整体拒绝；未受保护与旧未标记连接写入正常；显式解除后写入/改名/清空/脚本恢复；Redis 批量 25 键中途开启保护时前 20 键成功、后 5 键未执行且仍在库中，结果含 `stoppedByReadonly`、无回滚字段。
  - `tests/unit/phase3ReadonlyBadge.spec.ts`（4 条）：旧连接无标识；环境文字 + 锁标 + aria 标签；未保护连接不显示锁；`showEnv=false` 仅显示锁标。
  - `tests/unit/connectionTransfer.spec.ts`（扩展至 24 条）：导出保留环境/保护且仍剥离凭据；解析忽略非法环境/非布尔保护、旧文件保持未标记；预览展示环境与保护；覆盖受保护连接在导入缺省或显式 `false` 时保持保护并保留原有环境；新增或覆盖可开启保护。
  - `tests/unit/cliReadonly.spec.ts`（扩展至 5 条）：严格容器子命令白名单、脚本/`*_RO`/函数调用拒绝、未知命令拒绝、空命令与只读查询放行。
- **验证命令**
  - `npm run typecheck` 通过；`npm run i18n:check` 通过（六份字典键集、占位符与源码引用一致）；`npm run style:check` 通过（15 项）；`npm run build` 通过（含主进程/预加载/CSP hash）。
  - 全量单测：`npx vitest run`，47 个文件、436 条通过、50 条跳过（真实 Redis 集成用例因本机 6390 端口实例未启动自动跳过，与本次改动无关）。
- **未覆盖与已知边界**
  - 未新增真实 Electron 窗口的端到端点击验证；批量四态面板与连接弹窗联动通过源码核对及 Mock/守卫/组件单测覆盖，未单独做 DOM 交互用例。
  - “重启后沿用保护状态”依赖 `connection-store` 原样透传新增字段与主进程每次请求读取最新配置，未单独启动第二进程做重启集成测试。
  - 只读保护仅约束 Keyper 客户端入口，不改变 Redis/Memcached 服务端账号权限。

## 五、第四阶段 · 同引擎只读对比

### R06　同引擎只读对比

**用户任务**　同时打开测试与生产环境，确认同一个键的内容、类型和过期策略是否一致。不必分别打开两个键手工抄写，也不担心对比操作改动任一侧数据。

**首版边界**　同引擎只读对比。Redis 支持 String、JSON 文本和 Hash，Memcached 支持文本、JSON 和可读元数据。显示来源、读取时间、TTL 和完整性，未知不能判成相同。不做同步写回。

- [x] **R06.1** 新增只读 IPC `compare:read`，一次读取单侧快照；不加入写通道守卫、不新增任何写入或同步路径，受只读保护的连接仍可正常读取。
- [x] **R06.2** 共享纯对比逻辑：顶层 JSON 对象/数组做语义比较（键顺序与空白无关、保留数字词法避免大整数舍入误判，输出路径级差异并限制 200 条）；普通文本精确比较并给出行级差异（单侧超过 300 行不展开，差异输出上限 400 行）；Hash 做字段级差异；TTL 两侧均已知才比较；不完整、不支持类型、缺失、读取失败与 TTL 未知都不得判成相同。
- [x] **R06.3** 主进程按目标连接当前配置读取快照：Redis String 超过 2 MiB 标记部分读取，Hash 首版最多读取 2,000 个字段并在存在后续游标时标记部分读取，List/Set/ZSet/Stream 标记不支持对比；Memcached 读取文本/JSON、flags、字节数与服务端支持的 TTL，旧服务端拿不到 TTL 时标为未知。
- [x] **R06.4** 快照对比作为工具箱工具 `readonlycompare` 提供（原顶栏弹窗入口已移除）：左侧为 316px 配置栏，右侧为结果卡；左侧可选任意连接，右侧只列出同引擎连接；Redis 两侧分别可编辑库号；空键名、缺失连接和非法库号在表单内提示；按左→右顺序读取并防慢请求覆盖；结果展示结论、来源、读取时间、类型、TTL、完整性与元数据，按文本/JSON/Hash 展示差异详情，并常驻只读提示条。
- [x] **R06.5** Mock 双引擎演示数据覆盖 Redis JSON/Hash 与 Memcached 元数据差异；六语言补齐对比文案；样式统一挂载 `.s-readonly-compare` 作用域。

**阶段完成条件**　功能首版已通过自动化用例、类型/语言/样式检查与生产构建。真实用户验证指标（访谈 8 人至少 3 人近两周遇到同类问题；原型试用 5 人中至少 4 人能在 60 秒内找出差异，正确完成耗时中位数比原流程低 30%）尚未执行，待产品验证后另行记录。

**R06 验证记录**

- **实现范围**
  - 共享契约与对比引擎：`shared/types.ts`（`CompareReadTarget` / `CompareSourceInfo` / `CompareSnapshot` / `CompareResult` 等）、`shared/limits.ts`（`COMPARE_HASH_MAX_FIELDS = 2000`）、`shared/api.ts`（`compare.read` 与 `IPC.compareRead`）、`shared/compare.ts`（`isJsonContainerText` / `classifyCompareText` / `compareSnapshots`，使用 `lossless-json` 保留数字原文）。
  - 主进程与模拟接口：`electron/services/compare-service.ts`（`readCompareSnapshot` 只读快照服务，缺失键/截断/不支持类型/读取错误分别落快照）、`electron/ipc/index.ts`、`electron/preload.ts`、`src/api/mock.ts`（`compare.read`、staging JSON/Hash 演示覆盖、Memcached flags 演示差异、只读保护连接可读）。
  - 界面与文案：`src/toolbox/tools/ReadonlyCompareTool.tsx`（工具箱「快照对比」工具）、`src/toolbox/tools/readonlyCompare.css`（`.s-readonly-compare .cmp-*` 与工具箱 `.tk-rc-*` 布局样式）、`src/toolbox/tools.ts`（工具注册）、`src/toolbox/ToolPage.tsx`、`src/components/DialogIcon.tsx`（compare 图标）、`lang/en.ts` / `zh-CN.ts` / `zh-TW.ts` / `ja.ts` / `ko.ts` / `ru.ts` 补齐 `compare.*` / `toolbox.readonlyCompare*` key。
- **自动化用例**
  - `tests/unit/phase4ReadonlyCompare.spec.ts`（18 条）：文本相同/不同与首差偏移、JSON 键序空白无关、大整数不误判、数组顺序与缺失字段/类型变化路径差异、标量与坏 JSON 分类、Hash 字段差异、部分读取不作为相同、Hash 字段上限部分读取、不支持类型、双缺失不算相同、单侧异常、类型差异、TTL 永久/秒数差异与 Memcached 旧服务端 TTL 未知、Memcached flags/bytes 元数据差异、已确认差异与未知项并存、超长行数不展开、valueKind 冲突防御。
  - `tests/unit/phase4CompareService.spec.ts`（10 条）：Redis JSON 快照与来源保护标识、显式库号与非法参数、缺失键、String 截断、Hash 完整/分页截断、不支持类型、Redis 异常转错误快照、Memcached 内容/TTL/flags/字节数、缺失与旧服务端 TTL 未知、Memcached 异常。
  - `tests/unit/phase4CompareMock.spec.ts`（5 条，jsdom 模拟接口）：生产只读连接读取 Redis JSON 环境差异、Hash 字段级差异、Memcached JSON+flags 差异且保护连接不被拦截、不支持类型与缺失键、空键名/未知连接校验与库号覆盖。
  - `tests/unit/phase4ReadonlyCompareTool.spec.ts`（9 条，jsdom 组件）：注册为工具箱工具并挂载工具箱壳层、默认连接与同引擎右侧候选、Memcached 默认配对、空键名与非法库号表单校验、按左→右顺序读取与加载态/结果渲染/改输入清结果、左右互换、不支持类型 unknown 展示、单侧 API 失败错误快照、加载中改输入使旧请求失效。
- **验证命令**
  - `npm run typecheck` 通过；`npm run i18n:check` 通过（六语言 3,847 个 key）；`npm run style:check` 通过（15 项）；`npm run build` 通过（含 CSP hash 生成）。
  - 全量单测：`npx vitest run`，51 个 spec 文件（50 个通过、1 个真实 Redis 集成跳过），477 条用例通过、50 条跳过；`npm run test:e2e` 通过（27 条冒烟断言）。
- **未覆盖与已知边界**
  - 未新增真实 Electron 窗口的端到端点击验证；对比弹窗交互通过 jsdom 组件单测与模拟接口验收覆盖。
  - 真实用户访谈与 5 人原型试用指标尚未执行。
  - 快照对比首版不支持 List/Set/ZSet/Stream 与跨引擎对比；不做同步写回，未知或部分读取不会判成相同。

## 六、后续候选与取舍

| 编号 | 首版边界 | 何时值得启动 |
| --- | --- | --- |
| R07 | 单值保存前对比初始值、当前值和草稿。缺少条件写入能力时明确提示保障范围 | 用户经常多人编辑同一配置，出现覆盖新值的风险 |
| R08 | 执行前列出重名、已过期、无权限和无变化项，结束后生成逐项结果，不自动重试未知项 | 用户频繁批量改名前缀、删除或改 TTL。与 R07 按实际频率择一先做 |
| R09 | 按前缀汇总内存与过期分布，标明样本范围、失败量和扫描上限，可跳回键列表 | 值班人员需要反复排查集中到期或容量异常 |
| R10 | 记录有限时间内的单键变化，明确断线与轮询遗漏，分享前预览并脱敏，不记录凭据 | 用户经常需要把排查过程交给同事复核 |
| R11 | 展示逐出增量、命中率变化及相关 Slab，服务重启或计数器重置后停止跨期比较 | 至少两个使用 Memcached 的团队确认有定期排查需求 |
| R12 | 展示未投递、待确认、等待时长和消费者空闲情况。缺少指标时显示未知，不自动认领或确认 | 试用团队存在稳定的 Stream 工作负载且经常排查堆积 |

## 七、每阶段交付前核对

- [ ] 产品范围与验收样本已明确。涉及新交互时先确认预览，再进入实现。
- [ ] 接口、主进程、预加载、模拟数据与界面行为一致。涉及通用能力时分别核对 Redis 与 Memcached。
- [ ] 新文案覆盖简中、繁中、英文、日文、韩文和俄文。核对亮暗主题、窄窗口及长文本。
- [ ] 按 [开发规范](conventions.md) 进行类型检查、语言检查、相关单测和 DOM 验证。写入用例仅使用模拟接口或隔离实例。
- [ ] 回填已通过的场景、未覆盖项、已知限制与对应提交。未达到阶段完成条件的条目保持未勾选。

---

## 历史资料 · v1.1.0 优化与升级方向清单

> 以下保留原始评估和章节编号，供其他文档交叉引用。旧版优先级、依赖版本、测试数量与推进顺序仅代表当时的情况。Electron 升级、样式检查和端到端冒烟已有后续实现，近期排期以上方清单为准。

> **基准**：2026-11-04 当前代码（`6e6dafb chore(release): v1.1.0`），所有指标来自代码实测
> 或官方发布页查询，不是泛指的最佳实践。外部版本信息查询于 2026-11-04。
>
> **性质**：方向建议，**不是已批准的需求**。任何一条动工前先按
> `docs/conventions.md` 基线（第 1/2/10 节）执行，大改走「方案（D1…Dn）→ 接口契约 →
> 实现 → 验证 → 等指令提交」；UI 开放题先出多方案预览。全量测试、升版本、打包、提交/推送
> 各自需要当轮明确指令。
>
> **优先级**：P0 = 安全 / 正确性风险；P1 = 工程质量与可维护性；P2 = 体验与功能；
> P3 = 长期演进。每条给出「现状证据 → 建议 → 收益 / 代价 → 主要风险」。

---

## 0. 结论先行：最该先做的三件

1. **升级 Electron 33**（P0）：已 EOL 约 18 个月，缺 Chromium / Node 安全补丁。
2. **把两条样式校验脚本接进 CI**（P1）：`check-lift-shadow.mjs` / `check-tab-lift.mjs`
   实测 `npm=0 / CI=0` 引用，规范会随时间退化。
3. **补最小 e2e 冒烟**（P1）：当前 21 个 spec / 208 用例全是纯函数与 hook，`tests/` 下
   **没有任何 e2e 目录或 Playwright 配置**，UI 回归完全靠人工。

---

## 1. P0 — 安全与运行时正确性

### 1.1 Electron 33.2.1 → 受支持版本
- **证据**：`package.json` → `electron: ^33.2.1`；官方发布计划显示 Electron 33 稳定于
  2024-10-14、**EOL 2025-04-28**；当前稳定线为 45.x（Chromium 156 / Node 24），
  官方只支持最近三个大版本。
- **影响**：约 18 个月无安全补丁；且跨 12 个大版本，`contextBridge` / `safeStorage` /
  CSP / `webPreferences` 行为都可能变化。
- **建议 / 已定案**：用户 2026-11-04 拍板**不走阶梯，一步到位 45.2.2**；固定验证清单一次性跑完：
  ① 旧 `enc2:` 密文仍能解密并真实连上服务器；② preload 的 JSON 参数清洗；
  ③ `CSP_PROD` 响应头与 `dist/index.html` 的 meta 双通道；④ NSIS 打包与安装启动；
  ⑤ 自动更新（atom + `latest.yml`）；⑥ `--rd-debug` 与 DevTools。
- **收益 / 代价**：安全合规 + 新 Chromium 能力；代价是 electron-builder /
  `vite-plugin-electron` / `@types/node` 需同步，且需出包做一次完整真机验证（阶梯方案已否决）。
- **风险**：**高**。必须独立 feature 分支、整体可回滚；出问题时无法二分定位（阶梯已否决）；标签推上去后绝不能再动。

### 1.2 Windows 代码签名与 360 误报（未决项）
- 证据：`electron-builder.yml` 无签名配置；记忆 `project-windows-signing-360` 记录
  `ffmpeg.dll` 等未签名致 360 拦截。
- 建议：OV/EV 证书 + 360 开放平台报备；打包侧排除未使用的 `ssh2/util/pagent.exe`。
- 风险：证书采购与信誉积累是外部依赖，**不要**建议关闭/绕过安全软件。

### 1.3 CSP 双通道改为单一来源
- 证据：`electron/main.ts` 的 `CSP_PROD` 指令表与 `scripts/csp-hash.mjs:34-45`
  **两处手工硬编码**，改一处漏一处即首屏主题脚本被拦（亮暗闪烁）。
- 建议：抽一份共享指令常量（放 `shared/` 或构建脚本单一模块），两处引用同一份；
  `csp:check` 增加「响应头指令 == meta 指令」断言。
- 代价：低；风险：低（但属于构建链，改完必须 `vite build` + `csp:check` + 打包版验证）。
- **2026-11-04 已处理的部分**：确认 Electron 45 起 `file://` 主文档也会触发
  `onHeadersReceived`，故 `applyContentSecurityPolicy()` 已对 `file:` 短路，生产版
  实际只由 meta CSP 约束（详见 `docs/csp-fix-plan.md`）。本条「两处硬编码」债务仍在，
  但响应头指令表对生产 `file://` 已不再生效，优先级从「首屏闪烁风险」降为
  「一致性与开发态维护」；抽单一来源时 `csp:check` 应补「响应头指令 == meta 指令」断言。
  D4 明确本次不抽，避免在修升级回归时叠加重构。

### 1.4 凭据边界收口
- 证据：`connection-store` 仅加密 `password` 与 `ssh.password/passphrase` 白名单，
  `ssh.privateKey` 明文落盘；`saveConnections` 的「undefined 保留磁盘旧密文」语义
  要求新增通道必须原位改磁盘条目。
- 建议：把「哪些字段要加密」做成显式常量 + 一条单测；新增凭据字段时由 `i18n`-like
  校验脚本兜底，避免 `...item` 展开漏加密或双重加密。
- 风险：涉及已落盘数据，改动必须兼容旧格式并保留迁移测试。

### 1.5 自动更新的下载校验常态化
- 证据：`release.yml` 已针对草稿 / 重复 Release 做 Prepare + 下载复核；
  electron-updater 走 `releases.atom` → `releases/download/<tag>/latest.yml`。
- 建议：把「未认证请求能否取到 3 个资产」做成发版后固定检查项，避免再次出现
  「流水线全绿但用户下不到」。

---

## 2. P0 / P1 — 现有代码的结构性债务

| # | 现状证据 | 建议动作 | 收益 / 代价 | 主要风险 |
| --- | --- | --- | --- | --- |
| 2.1 | `ValueViewer.tsx` 2886 行、`KeyBrowser.tsx` 1746 行、`components.css` 13391 行、66 个业务 tsx | 按值类型把六类视图拆成独立 Pane（已有 `hooks/valueEditor/*` 可顺势复用）；先出拆分方案与回归清单 | 可维护性显著提升；代价是改动面大 | 破坏 `<Activity>` 保活、`.s-*` 作用域与右键菜单；**必须**方案确认后动 |
| 2.2 | M5/M6 新增 CSS 段（`.stream-tabs` / `.sa-*` / M6 +926 行）是**无 `.s-*` 前缀的全局选择器** | 补双命中作用域或手工加前缀；产物级检查加一条「新段无前缀」告警 | 避免重演 `.type-badge` 同名覆盖事故 | 低，但需逐段核对视觉 |
| 2.3 | `shared/api.ts` 现有 **129 条** IPC 通道，新增一条要手工联动 5 处 | **不建议**上代码生成（与「显式优于小 DSL」偏好冲突）；改为加一条「契约一致性校验脚本」：检查签名 / 常量 / preload / handler / mock 五处是否成对 | 消除漏 mock、漏 handler 的静默故障 | 低；脚本要进 CI 才有效 |
| 2.4 | `wrapApi` 限深 3 层；`sessionActions` 异步 `await` 后可能打到切换后的标签；`IPC.connectionStatus` 只查 Redis（Memcached 恒 false） | 补三条针对性单测 + 统一用 `memcachedManager.owns(id)` 判归属 | 消除跨连接状态污染 | 低 |
| 2.5 | `ui/dialog.tsx` / `ui/select.tsx` 仍在用 `animate-in` / `zoom-in-95` 等**全库无定义**的死类 | 装 `tw-animate-css` 激活，或直接删掉这些类 | 弹窗/下拉终于有入场动画 | 低；注意不引 Preflight |
| 2.6 | `--color-destructive` 映射到 `var(--accent)` | 改为独立危险色令牌，9 套皮肤各配一份 | 危险态不再与强调色同色 | 低，需全主题目视核对 |
| 2.7 | Slot 双版本：`button.tsx` 用 `radix-ui` 的 `Slot.Root`，`bg-animate-button.tsx` 用 `@radix-ui/react-slot` | 统一到一处依赖 | 减少双事件/双 ref 隐患 | 中，涉及 Cult UI 组件 |
| 2.8 | 9 套皮肤，Tailwind `@custom-variant dark` 只认 dark / ocean / phosphor | 补齐或显式声明「浅色皮肤不走 dark:」并在文档写清 | 避免新组件在 6 套浅色下落到 `bg-white` | 低 |

---

## 3. P1 — 测试与工程化

| # | 现状 | 建议 | 优先级理由 |
| --- | --- | --- | --- |
| 3.1 | `tests/` 只有 `unit/` + `fixtures/`，**无 e2e、无 Playwright 配置** | 补 6 条 CDP/DOM 冒烟：启动、mock 连接、六类值渲染、切标签状态隔离、删除二次确认、主题切换；**不截图**，用 DOM / 计算样式断言 | UI 回归目前零自动化 |
| 3.2 | `check-lift-shadow.mjs` / `check-tab-lift.mjs` 实测 npm / CI 引用均为 0 | 加 `npm run check:styles` 并接进 `ci.yml`，把 hover 阴影规范变成门禁 | 规范清单已定为基线，却无自动守护 |
| 3.3 | `ci.yml` 用 `npx vite build` + 手动 `csp-hash` / `csp:check`（有注释说明） | 保持现状或抽成 `npm run build:ci`；**不要**改成 `npm run build` 就删掉哈希步骤 | 只挂 build 链的后处理不会被 CI 执行 |
| 3.4 | `.gitignore` 忽略整个 `scripts/`，新增要 `git add -f` | 把「需入库的校验脚本」集中到白名单或在 CI 里显式列出 | 新校验脚本容易写了却没进版本库 |
| 3.5 | 双 tsconfig 靠手工 exclude/include electron 侧 spec；jsdom 只对 `searchHistory.spec.ts` 开 | 新 spec 归属做成脚本检查或模板 | 新增测试易踩 `document is not defined` |
| 3.6 | 发版前检查项分散（tag ↔ package 版本、两处 release-notes、package-lock 版本、NSIS warning、下载直链） | 做一个 `scripts/pre-release-check.mjs` 汇总只读检查，不自动发版 | 减少不可逆事故 |
| 3.7 | v1.1.0 已同步 README（21 spec / 208 用例 / `csp:check` / `preview:tooltip`） | 把「README 里的脚本清单 / spec 数」做成 CI 只读比对 | 历史上漂移过两次 |

---

## 4. P1 / P2 — 性能与资源

| # | 现状 | 建议 | 约束 |
| --- | --- | --- | --- |
| 4.1 | 所有连接标签常驻挂载（内联 `display:none`），值区每个键一个 `<Activity>` 常驻 | 评估标签 / 书签上限或 LRU 淘汰，量测内存与隐藏 DOM 数 | 「切回零重建、草稿不丢」是产品硬定案，**必须先出方案确认**，不能直接改 |
| 4.2 | `PixelHeading` 用 `TICK_MS=50` 的 `setInterval` 逐字直写 `className` | 空闲 / 页面隐藏时停表，或改成 CSS 动画 | 已有 `prefers-reduced-motion` 处理，别破坏 |
| 4.3 | `LiveTtl` 单例 1s 时钟已做；大列表订阅面未量测 | 用 React Profiler 量一次键树 / 值区切换的重渲染范围 | React Compiler 已定案，**不要**到处手写 memo |
| 4.4 | 二进制值原始 4MB / 解压 5MB 上限，已有 `VirtualStringLines` | 评估分片加载 / 大值只读预览 | 解码视图禁编辑是定案 |
| 4.5 | Redis 每连接一个 ioredis + 独立 Pub/Sub + keyspace 连接 + 15s 心跳；Memcached 4 连接池 | 多连接场景做资源量测，补「断开必须成对清理」的守护测试 | 新增订阅要自开独立连接 |

---

## 5. P2 — 功能 / 需求方向（按投入产出排序）

1. **Redis 兼容族型号识别**（已有定案、未实施）：`INFO` 解析 `valkey_version` /
   `dragonfly_version` 等，辅以 `COMMAND DOCS` 能力探测与降级；P0 约 1 天、P1 约 2–3 天。
   **不新增 `CacheEngine` 类型**。
2. **Stream 深化剩余**：M5 已做消费组 / 消费者 / PEL / XTRIM / XDEL；可补消费延迟趋势、
   XREADGROUP 实时流视图、消费组批量操作。
3. **Lua 运行器后续**：M6 已做片段持久化 / 批量删除 / 只读 EVAL_RO；可补语法高亮、
   结果表格化、脚本版本历史、常用脚本模板。
4. **CLI**：370 条命令目录已生成；可补命令文档悬浮、执行耗时、结果导出模板。
5. **值格式**：MessagePack / PHP serialize 是手写有限子集（本机 npm 受限），
   补边界用例与明确的能力说明，或评估替换成熟解码库。
6. **监控**：keyspace / 内存 / 慢查询 / Pub-Sub 已有卡片；可补趋势图、阈值提示、导出。
7. **皮肤与组件**：9 套皮肤齐全；Cult UI 官方 154 个组件可按需引入
   （见 `docs/cultui-components.md`），但先过**依赖闸门**（`@base-ui/react` 未装）与
   Keyper 规范对齐（胶囊 / `--lift-shadow` / `tipProps` / 三语言）。
8. **官网与下载页**（`site/` 已上线）：版本归档、更新日志、安装包校验和、多语言切换。

---

## 6. 明确不建议 / 已定案不做

- **哨兵 / 集群**：用户明确「不做了」，不要写进规划或重新提案。
- **新增 `CacheEngine` 类型**：走 Redis 型号识别；Aerospike 是唯一独立新引擎候选，尚未拍板。
- **全量重写**：当前已是 Vue→React 移植式重写后的 React 19 版本。
- **删除 Vue 时代日志 / 坑位记忆**：NSIS、scoped 平铺、凭据解密等根因只记录在那里。
- **为性能到处手写 `memo`**：React Compiler 已定案（用户接受体积增量）。
- **擅自移动 / 删除已推送的标签、本地 `dist:win:publish`**：发版红线。
- **主动重启**：皮肤自适应图标、像素字体加粗、标题前加图标（用户已明确取消）。
- **未经确认跑全量测试 / 升版本 / 打包 / 提交推送**：交付闸门四条。

---

## 7. 建议推进顺序（与 M7 衔接）

| 阶段 | 内容 | 前置 |
| --- | --- | --- |
| 0 | **M7 收口**：v1.1.0 已发版，但「全量回归（M5/M6）、全量测试、打包自检」的执行结果未见记录 → 先补一份回归报告 | 全量测试需用户当轮明确点名 |
| 1 | 低风险 P1：校验脚本进 CI、死动画类、`--color-destructive`、契约一致性脚本、README 自检 | 逐项方案 / 直接小改 |
| 2 | Electron 一步到位 45.2.2（独立 feature 分支，打包版一次性完整验证） | 方案 D1…Dn + 回滚路径 |
| 3 | e2e 冒烟 6 条 + 大组件拆分方案 | 方案先行 |
| 4 | 型号识别 P0 / P1 | 已有定案，等开工指令 |

每条都按 `docs/conventions.md` 第 10 节 17 条检查清单执行；一轮改动一次提交，
验证通过后等明确指令才提交 / 推送。
