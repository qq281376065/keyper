import type { AppSettings } from '@shared/types'

/** 键列表的虚拟占位和数据表的样式必须使用同一行高。 */
export function dataRowHeight(density: AppSettings['density']): number {
  return density === 'cozy' ? 44 : density === 'standard' ? 36 : 30
}
