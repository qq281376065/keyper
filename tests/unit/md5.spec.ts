import { describe, expect, it } from 'vitest'
import { groupMd5, md5Utf8 } from '../../src/toolbox/tools/dev/md5'

describe('md5Utf8', () => {
  it('匹配标准 MD5 测试向量', () => {
    expect(md5Utf8('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(md5Utf8('abc')).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(md5Utf8('hello world')).toBe('5eb63bbbe01eeed093cb22bb8f5acdc3')
    expect(md5Utf8('你好')).toBe('7eca689f0d3389d9dea66ae112e5cfd7')
    expect(md5Utf8('Keyper 工具箱 · MD5 转换 🚀')).toBe('dcf75de23e7399e62cbb253314ea27e0')
  })

  it('按 4 × 8 分组', () => {
    expect(groupMd5('5eb63bbbe01eeed093cb22bb8f5acdc3')).toEqual([
      '5eb63bbb',
      'e01eeed0',
      '93cb22bb',
      '8f5acdc3',
    ])
  })
})