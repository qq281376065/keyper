/**
 * 跨进程共享的容量与上限。
 *
 * 主进程负责真正钳制，渲染层只用它们做展示与输入提示；
 * 两边引用同一份常量，避免「界面允许输入 300、主进程却按 200 截断」这类错位。
 */
export const FAVORITES_LIMIT = 500
export const CLI_HISTORY_LIMIT = 200
export const LUA_SCRIPTS_LIMIT = 100
export const LUA_SCRIPT_MAX_BYTES = 256 * 1024
export const VALUE_BINARY_MAX_BYTES = 4 * 1024 * 1024
export const VALUE_DECODE_MAX_BYTES = 5 * 1024 * 1024
export const VALUE_DECODE_MAX_BYTES_CAP = 20 * 1024 * 1024
/**
 * 值区集合类（hash / list / set / zset / stream）单次读取的元素数。
 *
 * 渲染层也要用它判断「用户是否手动翻过页」：刷新当前键时只有已加载量
 * 超过一页，才需要沿用更大的 limit 保住后续页；否则必须回到默认一页，
 * 不然小 key 新增一个元素后刷新会只读回旧的那几条（详见 session.refreshSelected）。
 */
export const VALUE_PAGE_SIZE = 500
/** 集合类单次读取累计上限；导出全部超过此值时明确禁用完整导出 */
export const VALUE_PAGE_MAX = 20000
/**
 * string 值首屏字节上限：超过即只读前 N 字节（GETRANGE），
 * 界面显示「值过大，仅加载前 N 字节」并可继续加载更多。
 * 与 VALUE_BINARY_MAX_BYTES 同量级但独立：文本走 UTF-8 解码展示，
 * 二进制走 base64，两条路径的截断口径分开演进。
 */
export const VALUE_STRING_MAX_BYTES = 2 * 1024 * 1024
/** string「加载更多」每页字节数 */
export const VALUE_STRING_PAGE_BYTES = 2 * 1024 * 1024
/**
 * string 整值读取硬上限（复制全部 / 导出全部路径）：
 * 超过即截断并标记 truncated，防止单个大键把主进程与 IPC 撑爆。
 */
export const VALUE_STRING_WHOLE_MAX_BYTES = 32 * 1024 * 1024
export const STREAM_PENDING_PAGE_SIZE = 50
export const STREAM_PENDING_PAGE_MAX = 200
export const LUA_RESULT_MAX_CHARS = 1024 * 1024
/**
 * ZSet 全局精确查找 / 分数范围查询：
 * - 范围查询默认只读最高分 100 条，单页硬上限 200 条，禁止为了查询加载整个集合；
 * - 精确查询按需展开附近成员时默认前后各 5 条，最多前后各 20 条。
 */
export const ZSET_QUERY_PAGE_SIZE = 100
export const ZSET_QUERY_PAGE_MAX = 200
export const ZSET_LOOKUP_NEIGHBORS_RADIUS = 5
export const ZSET_LOOKUP_NEIGHBORS_MAX = 20

/**
 * 同引擎只读对比（R06）：Hash 首版最多加载的字段数。
 * 超过时只读取前 N 个字段并标记不完整，对比结论不能判为相同。
 */
export const COMPARE_HASH_MAX_FIELDS = 2000
