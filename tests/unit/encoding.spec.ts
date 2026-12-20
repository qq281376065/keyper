import { describe, expect, it } from 'vitest'
import { runEncoding, utf8ByteLength } from '../../src/toolbox/tools/dev/encoding'

describe('runEncoding', () => {
  it('URL 编解码保持 + 号语义，非法 % 报具体位置', () => {
    expect(runEncoding('url', 'encode', '你好 世界')).toEqual({
      ok: true,
      text: '%E4%BD%A0%E5%A5%BD%20%E4%B8%96%E7%95%8C',
    })
    expect(runEncoding('url', 'decode', '%E4%BD%A0%E5%A5%BD+a')).toEqual({ ok: true, text: '你好+a' })
    const bad = runEncoding('url', 'decode', 'ab%2G')
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.error.kind).toBe('urlInvalidEscape')
      expect(bad.error.index).toBe(3)
    }
  })

  it('URL 解码识别截断的 UTF-8 % 序列', () => {
    const bad = runEncoding('url', 'decode', '%E4%B8')
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.error.kind).toBe('urlInvalidUtf8')
      expect(bad.error.index).toBe(1)
    }
  })

  it('Unicode 编解码支持代理对与 \\u{...}', () => {
    expect(runEncoding('unicode', 'encode', '你好 😀 Hello')).toEqual({
      ok: true,
      text: '\\u4f60\\u597d \\ud83d\\ude00 Hello',
    })
    expect(runEncoding('unicode', 'decode', '\\u4F60\\u597D \\uD83D\\uDE00 \\u{1F600}')).toEqual({
      ok: true,
      text: '你好 😀 😀',
    })
    const bad = runEncoding('unicode', 'decode', 'x\\u12')
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.error.kind).toBe('unicodeInvalidEscape')
      expect(bad.error.index).toBe(2)
    }
  })

  it('JS 转义与去转义往返，错误序列带位置', () => {
    const src = '第一行\n\t"引号" 与 \\ 反斜杠'
    const escaped = runEncoding('escape', 'encode', src)
    expect(escaped.ok).toBe(true)
    if (escaped.ok) {
      expect(escaped.text).toBe('第一行\\n\\t\\"引号\\" 与 \\\\ 反斜杠')
      expect(runEncoding('escape', 'decode', escaped.text)).toEqual({ ok: true, text: src })
    }
    const badU = runEncoding('escape', 'decode', 'a\\u12')
    expect(badU.ok).toBe(false)
    if (!badU.ok) {
      expect(badU.error.kind).toBe('escapeInvalidUnicode')
      expect(badU.error.index).toBe(2)
    }
    const badX = runEncoding('escape', 'decode', 'a\\x1')
    expect(badX.ok).toBe(false)
    if (!badX.ok) {
      expect(badX.error.kind).toBe('escapeInvalidHex')
      expect(badX.error.index).toBe(2)
    }
  })

  it('UTF-8 字节统计', () => {
    expect(utf8ByteLength('你好')).toBe(6)
    expect(utf8ByteLength('😀')).toBe(4)
  })
})