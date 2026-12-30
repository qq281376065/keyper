import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocksKeyChange, confirmDiscard, draftCount, readDraft, reviewConflict, writeDraft } from '@/store/valueDrafts'
import type { ConfirmRequest } from '@/store/session'

vi.mock('@/i18n', () => ({ t: (key: string) => key }))

const target = { id: 'first', db: 0, key: ' key:1 ' }
const draft = { original: '100', initial: '100', text: '150' }
const accept = async () => true

afterEach(async () => {
  await confirmDiscard(accept, {})
})

describe('编辑草稿保护', () => {
  it('未实际修改、撤销到初始内容均无需确认', () => {
    writeDraft(target, { ...draft, text: '100' })
    expect(confirmDiscard(accept, {})).toBeNull()
    writeDraft(target, draft)
    expect(draftCount()).toBe(1)
    writeDraft(target, { ...draft, text: '100' })
    expect(draftCount()).toBe(0)
  })

  it('按连接、库和原始键名隔离，批量关闭只清理确认的范围', async () => {
    const scope = { ids: [target.id], db: 0, keys: [target.key] }
    const items = [target, { ...target, id: 'other' }, { ...target, db: 1 }, { ...target, key: target.key.trim() }]
    for (const item of items) writeDraft(item, draft)
    expect(draftCount()).toBe(4)
    expect(await confirmDiscard(async () => false, scope)).toBe(false)
    expect(readDraft(target)?.text).toBe('150')
    expect(await confirmDiscard(accept, scope)).toBe(true)
    expect(draftCount()).toBe(3)
    expect(readDraft(target)).toBeUndefined()
    const notify = vi.fn()
    expect(blocksKeyChange(notify, target.id, [target.key], 0)).toBe(false)
    expect(blocksKeyChange(notify, target.id, [target.key], 1)).toBe(true)
    expect(notify).toHaveBeenCalledOnce()
  })

  it('弹窗等待期间发生新修改时，不允许旧确认丢弃新草稿', async () => {
    writeDraft(target, draft)
    const result = confirmDiscard(accept, {})
    writeDraft(target, { ...draft, text: '160' })
    expect(await result).toBe(false)
    expect(readDraft(target)?.text).toBe('160')
  })

  it('覆盖确认同时显示未截断的原始值、服务器最新值和我的草稿', async () => {
    const ask = vi.fn(async (_request: ConfirmRequest) => false)
    const current = 'prefix'.repeat(500) + '9007199254740993'
    expect(await reviewConflict(ask, target, draft.original, current, draft.text)).toBe(false)
    const request = ask.mock.calls[0][0]
    expect(request.force).toBe(true)
    expect(request.details?.map((item) => item.value)).toEqual([target.key, '100', current, '150'])
  })
})
