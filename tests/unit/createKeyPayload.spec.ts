import { describe, expect, it } from 'vitest'
import { buildCreateKeyPayload, parseContentLines, PLACEHOLDER_MEMBER } from '@/utils/createKeyPayload'

describe('parseContentLines', () => {
  it('按行切分，只丢空行，保留首尾空白', () => {
    expect(parseContentLines('a\n  b  \n\n\nc\n')).toEqual(['a', '  b  ', 'c'])
  })

  it('全空内容得到空数组', () => {
    expect(parseContentLines('')).toEqual([])
    expect(parseContentLines('\n  \n\t\n')).toEqual(['  ', '\t'])
  })
})

describe('buildCreateKeyPayload', () => {
  it('string 留空不补占位：空串就是合法的空字符串键', () => {
    expect(buildCreateKeyPayload('string', '')).toEqual({ payload: '', placeholder: false })
    expect(buildCreateKeyPayload('string', 'hello')).toEqual({ payload: 'hello', placeholder: false })
  })

  it('容器类型留空 → 写入占位元素并标记', () => {
    expect(buildCreateKeyPayload('hash', '')).toEqual({
      payload: { [PLACEHOLDER_MEMBER]: '' },
      placeholder: true,
    })
    expect(buildCreateKeyPayload('list', '')).toEqual({ payload: [PLACEHOLDER_MEMBER], placeholder: true })
    expect(buildCreateKeyPayload('set', '')).toEqual({ payload: [PLACEHOLDER_MEMBER], placeholder: true })
    expect(buildCreateKeyPayload('zset', '')).toEqual({
      payload: [`${PLACEHOLDER_MEMBER}::0`],
      placeholder: true,
    })
    expect(buildCreateKeyPayload('stream', '')).toEqual({ payload: [PLACEHOLDER_MEMBER], placeholder: true })
  })

  it('空白字符组成的成员保留原样', () => {
    expect(buildCreateKeyPayload('list', '\n   \n\t\n')).toEqual({ payload: ['   ', '\t'], placeholder: false })
  })

  it('有内容时不补占位', () => {
    expect(buildCreateKeyPayload('list', 'a\nb')).toEqual({ payload: ['a', 'b'], placeholder: false })
    expect(buildCreateKeyPayload('set', 'x')).toEqual({ payload: ['x'], placeholder: false })
    expect(buildCreateKeyPayload('zset', 'item:1::98.5')).toEqual({ payload: ['item:1::98.5'], placeholder: false })
    expect(buildCreateKeyPayload('stream', 'name::张伟')).toEqual({ payload: ['name::张伟'], placeholder: false })
  })

  it('hash 按第一个 = 切分，值里可以再含 =', () => {
    expect(buildCreateKeyPayload('hash', 'name=张伟\nurl=a=b')).toEqual({
      payload: { name: '张伟', url: 'a=b' },
      placeholder: false,
    })
  })

  it('hash 写了内容但一行都不合法时不补占位（交由主进程报错）', () => {
    expect(buildCreateKeyPayload('hash', '没有等号\n=值')).toEqual({ payload: {}, placeholder: false })
  })
})
