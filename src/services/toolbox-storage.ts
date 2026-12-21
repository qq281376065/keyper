/**
 * 工具箱本地存储的批量清理。
 *
 * 工具草稿 / 历史 / 格式化偏好一直存在 localStorage（键名分散在各自的工具文件里），
 * 全局设置只负责“一键清空 / 恢复默认”，不把每个工具的细项搬进 settings.json。
 * 存储对象由调用方注入，便于单测在没有 window 的环境里验证。
 */

export interface RemovableStorage {
  readonly length: number
  key(index: number): string | null
  removeItem(key: string): void
}

/** useToolStorage 的统一前缀：草稿与历史都在它下面 */
const TOOL_STORAGE_PREFIX = 'keyper.toolbox.v1'
/** 不走 useToolStorage、但属于草稿的额外键 */
const EXTRA_DRAFT_KEYS = ['keyper.markdown.draft']
/** 各工具的格式化偏好键：清掉后工具下次打开回到内置默认值 */
const TOOL_PREF_KEYS = [
  'toolbox.sql.prefs.v1',
  'toolbox.xml.prefs.v1',
  'keyper.markdown.outlineWidth',
]

function resolveStorage(storage?: RemovableStorage): RemovableStorage | null {
  if (storage) return storage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function removeMatching(storage: RemovableStorage | null, matches: (key: string) => boolean): number {
  if (!storage) return 0
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && matches(key)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  } catch {
    /* 存储不可用时静默降级 */
  }
  return keys.length
}

/** 清空全部工具的草稿与历史记录，返回移除的键数量 */
export function clearToolDraftsAndHistory(storage?: RemovableStorage): number {
  const target = resolveStorage(storage)
  return removeMatching(
    target,
    (key) => key.startsWith(`${TOOL_STORAGE_PREFIX}:`) || EXTRA_DRAFT_KEYS.includes(key),
  )
}

/** 恢复各工具格式化偏好为默认值（保留草稿与历史），返回移除的键数量 */
export function resetToolFormatterPrefs(storage?: RemovableStorage): number {
  const target = resolveStorage(storage)
  return removeMatching(target, (key) => TOOL_PREF_KEYS.includes(key))
}