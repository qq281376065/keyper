import { describe, expect, it } from 'vitest'
import {
  clearToolDraftsAndHistory,
  resetToolFormatterPrefs,
  type RemovableStorage,
} from '@/services/toolbox-storage'

function memoryStorage(initial: Record<string, string>): RemovableStorage & { dump(): Record<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key)
    },
    dump: () => Object.fromEntries(data),
  }
}

describe('工具箱本地存储清理', () => {
  it('清空草稿与历史只移除工具箱键与 Markdown 草稿，不碰其他键', () => {
    const storage = memoryStorage({
      'keyper.toolbox.v1:draft:md5:input': '"abc"',
      'keyper.toolbox.v1:history:json': '{"items":[]}',
      'keyper.markdown.draft': '# hi',
      'keyper.markdown.outlineWidth': '210',
      'toolbox.sql.prefs.v1': '{}',
      'keyper:theme': 'dark',
    })
    expect(clearToolDraftsAndHistory(storage)).toBe(3)
    expect(storage.dump()).toEqual({
      'keyper.markdown.outlineWidth': '210',
      'toolbox.sql.prefs.v1': '{}',
      'keyper:theme': 'dark',
    })
  })

  it('恢复工具格式默认值只移除偏好键，保留草稿与历史', () => {
    const storage = memoryStorage({
      'keyper.toolbox.v1:draft:md5:input': '"abc"',
      'keyper.markdown.outlineWidth': '210',
      'toolbox.sql.prefs.v1': '{}',
      'toolbox.xml.prefs.v1': '{}',
      'keyper:theme': 'dark',
    })
    expect(resetToolFormatterPrefs(storage)).toBe(3)
    expect(storage.dump()).toEqual({
      'keyper.toolbox.v1:draft:md5:input': '"abc"',
      'keyper:theme': 'dark',
    })
  })

  it('存储抛错时返回 0 而不抛出', () => {
    const broken: RemovableStorage = {
      get length(): number {
        throw new Error('blocked')
      },
      key: () => null,
      removeItem: () => {},
    }
    expect(clearToolDraftsAndHistory(broken)).toBe(0)
    expect(resetToolFormatterPrefs(broken)).toBe(0)
  })
})