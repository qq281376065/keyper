import { describe, expect, it } from 'vitest'
import { addTab, moveTab, removeTab, tabKey, type OpenTab } from '@/store/tabOrder'

const original: OpenTab[] = [
  { kind: 'tool', id: 'json' },
  { kind: 'tool', id: 'timestamp' },
  { kind: 'conn', id: 'local' },
  { kind: 'conn', id: 'staging' },
]

describe('顶部页签顺序', () => {
  it('向右跨类型换位，再向左移回时恢复原顺序', () => {
    const moved = moveTab(original, 'tool:json', 'conn:local')
    expect(moved.map(tabKey)).toEqual(['tool:timestamp', 'conn:local', 'tool:json', 'conn:staging'])
    expect(moveTab(moved, 'tool:json', 'tool:timestamp')).toEqual(original)
    expect(original[0].id).toBe('json')
  })

  it('同类页签也能拖至首尾', () => {
    const moved = moveTab(original, 'conn:local', 'conn:staging')
    expect(moved.map(tabKey).slice(-2)).toEqual(['conn:staging', 'conn:local'])
    expect(moveTab(moved, 'tool:timestamp', 'tool:json')[0].id).toBe('timestamp')
  })

  it('同名连接和工具互不干扰', () => {
    const both = addTab(original, { kind: 'conn', id: 'json' })
    const moved = moveTab(both, 'conn:json', 'tool:json')
    expect(moved.map(tabKey).slice(0, 2)).toEqual(['conn:json', 'tool:json'])
    expect(removeTab(moved, { kind: 'conn', id: 'json' })).toEqual(original)
  })

  it('主页、失效的落点和原地松手都不修改顺序', () => {
    expect(moveTab(original, 'home', 'conn:local')).toBe(original)
    expect(moveTab(original, 'conn:local', 'home')).toBe(original)
    expect(moveTab(original, 'conn:local', 'conn:removed')).toBe(original)
    expect(moveTab(original, 'tool:json', 'tool:json')).toBe(original)
  })

  it('混排后新工具跟随最后一个工具，新连接追加到末尾', () => {
    const moved = moveTab(original, 'conn:staging', 'tool:json')
    const tools = addTab(moved, { kind: 'tool', id: 'regex' })
    const next = addTab(tools, { kind: 'conn', id: 'more' })
    expect(next.map(tabKey)).toEqual([
      'conn:staging', 'tool:json', 'tool:timestamp', 'tool:regex', 'conn:local', 'conn:more',
    ])
  })
})
